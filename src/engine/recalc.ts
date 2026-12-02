/**
 * Pure recalculation handler for the engine worker.
 *
 * `handleMessage` maps a MarketData value and a RecalcRequest to a
 * RecalcResponse: parse every cell, flag every cell on a dependency cycle,
 * evaluate the rest in dependency order, and backtest each resulting matrix.
 * It touches no worker globals and uses only the public engine API.
 */
import type { ASTNode, Matrix } from './ast.js';
import { parse } from './parser.js';
import { DependencyGraph, extractCellReferences } from './graph.js';
import { evaluate } from './evaluate.js';
import { backtest } from './backtest.js';
import type { CellResult, RecalcRequest, RecalcResponse } from './protocol.js';
import type { MarketData } from '../data/loader.js';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Tarjan's strongly-connected-components algorithm over `refs`.
 * Edges to cells absent from `refs` are ignored.
 * Returns every cell in a component of size > 1 or with a self-reference.
 */
export function findCyclicCells(refs: ReadonlyMap<string, readonly string[]>): Set<string> {
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cyclic = new Set<string>();
  let counter = 0;

  const strongConnect = (v: string): void => {
    index.set(v, counter);
    lowlink.set(v, counter);
    counter++;
    stack.push(v);
    onStack.add(v);

    for (const w of refs.get(v) ?? []) {
      if (!refs.has(w)) continue;
      if (!index.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v) ?? 0, lowlink.get(w) ?? 0));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v) ?? 0, index.get(w) ?? 0));
      }
    }

    if (lowlink.get(v) === index.get(v)) {
      const component: string[] = [];
      let w: string | undefined;
      do {
        w = stack.pop();
        if (w === undefined) break;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      const selfLoop = component.length === 1 && (refs.get(v) ?? []).includes(v);
      if (component.length > 1 || selfLoop) {
        for (const c of component) cyclic.add(c);
      }
    }
  };

  for (const v of refs.keys()) {
    if (!index.has(v)) strongConnect(v);
  }
  return cyclic;
}

/**
 * Shortest cycle through `start` using only cells in `within`,
 * returned as a path whose last element equals the first (e.g. A1 -> B1 -> A1).
 */
function cycleThrough(
  start: string,
  refs: ReadonlyMap<string, readonly string[]>,
  within: ReadonlySet<string>
): string[] {
  const parent = new Map<string, string>();
  const queue: string[] = [start];
  const seen = new Set<string>([start]);
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (const w of refs.get(v) ?? []) {
      if (!within.has(w)) continue;
      if (w === start) {
        const path: string[] = [start];
        let cur: string | undefined = v;
        while (cur !== undefined && cur !== start) {
          path.push(cur);
          cur = parent.get(cur);
        }
        // path is start, v, ..., (back toward start); reverse the middle part
        const middle = path.slice(1).reverse();
        return [start, ...middle, start];
      }
      if (!seen.has(w)) {
        seen.add(w);
        parent.set(w, v);
        queue.push(w);
      }
    }
  }
  return [start, start]; // unreachable for a cyclic cell; keeps the message well-formed
}

function backtestResult(matrix: Matrix, returns: Matrix): CellResult {
  try {
    const bt = backtest(matrix, returns);
    return {
      ok: true,
      sharpe: bt.sharpe,
      annualReturn: bt.annualReturn,
      turnover: bt.turnover,
      maxDrawdown: bt.maxDrawdown,
      pnl: Array.from(bt.pnl),
    };
  } catch (err: unknown) {
    return { ok: false, error: errorMessage(err) };
  }
}

export function handleMessage(market: MarketData, request: RecalcRequest): RecalcResponse {
  // Internal results keyed by normalized (upper-case) address.
  const results = new Map<string, CellResult>();
  const asts = new Map<string, ASTNode>();
  const refs = new Map<string, string[]>();
  const nonEmpty = new Set<string>();

  // 1. Parse.
  for (const { cell, formula } of request.cells) {
    const key = cell.toUpperCase();
    if (formula.trim() !== '') nonEmpty.add(key);
    const parsed = parse(formula);
    if (parsed.ok) {
      asts.set(key, parsed.value);
      results.delete(key);
    } else {
      asts.delete(key);
      results.set(key, { ok: false, error: parsed.error.message });
    }
  }

  // 2. Build graph.
  const graph = new DependencyGraph();
  for (const [cell, ast] of asts) {
    graph.addCell({ cell, ast });
    refs.set(cell, extractCellReferences(ast));
  }

  // 3. Flag every cyclic cell.
  let order = graph.getEvaluationOrder();
  if (!order.ok) {
    const cyclic = findCyclicCells(refs);
    for (const cell of cyclic) {
      const path = cycleThrough(cell, refs, cyclic);
      results.set(cell, {
        ok: false,
        error: `Circular dependency: ${cell} is part of a cycle (${path.join(' -> ')})`,
      });
      graph.removeCell(cell);
      asts.delete(cell);
    }
    order = graph.getEvaluationOrder();
    if (!order.ok) {
      // Not expected after removing every SCC; report rather than drop it.
      const message = order.error.message;
      for (const cell of asts.keys()) results.set(cell, { ok: false, error: message });
      asts.clear();
    }
  }

  // 4–5. Evaluate in dependency order and backtest.
  const cells = new Map<string, Matrix>();
  const evaluationOrder = order.ok ? order.value : [];
  for (const cell of evaluationOrder) {
    const ast = asts.get(cell);
    if (ast === undefined) continue; // referenced-but-undefined, parse-failed, or cyclic

    let refError: string | null = null;
    for (const ref of refs.get(cell) ?? []) {
      if (!nonEmpty.has(ref)) {
        refError = `Cell ${ref} is empty`;
        break;
      }
      const refResult = results.get(ref);
      if (refResult !== undefined && !refResult.ok) {
        refError = `Depends on ${ref}, which has an error`;
        break;
      }
    }
    if (refError !== null) {
      results.set(cell, { ok: false, error: refError });
      continue;
    }

    const evaluated = evaluate(ast, { data: market.data, cells });
    if (!evaluated.ok) {
      results.set(cell, { ok: false, error: evaluated.error.message });
      continue;
    }
    const result = backtestResult(evaluated.value, market.data.returns);
    results.set(cell, result);
    if (result.ok) cells.set(cell, evaluated.value);
  }

  // 6. Assemble: exactly one entry per requested cell.
  const out: Record<string, CellResult> = {};
  for (const { cell } of request.cells) {
    out[cell] = results.get(cell.toUpperCase()) ?? {
      ok: false,
      error: `Cell ${cell} was not evaluated`,
    };
  }
  return { kind: 'recalcResult', requestId: request.requestId, results: out };
}
