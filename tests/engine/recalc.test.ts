/**
 * Unit tests for the pure recalculation handler (src/engine/recalc.ts).
 * Requirements: 4.3–4.10 and 4.12 of the workbench-ui spec.
 */

import { describe, it, expect } from 'vitest';
import { handleMessage } from '../../src/engine/recalc.js';
import type { CellInput, CellResult, RecalcRequest } from '../../src/engine/protocol.js';
import { buildMarketData } from '../../src/data/loader.js';
import type { MarketData } from '../../src/data/loader.js';
import { createMatrix } from '../../src/engine/ast.js';
import { parse } from '../../src/engine/parser.js';
import { evaluate } from '../../src/engine/evaluate.js';
import { backtest } from '../../src/engine/backtest.js';

// ---------------------------------------------------------------------------
// Fixture: 8 days x 4 stocks with distinct, non-constant prices.
// ---------------------------------------------------------------------------

const N_DAYS = 8;
const N_STOCKS = 4;

function grid(f: (t: number, i: number) => number): number[][] {
  const rows: number[][] = [];
  for (let t = 0; t < N_DAYS; t++) {
    const row: number[] = [];
    for (let i = 0; i < N_STOCKS; i++) row.push(f(t, i));
    rows.push(row);
  }
  return rows;
}

function makeMarket(): MarketData {
  const close = (t: number, i: number): number =>
    100 + 10 * i + Math.sin(t * (i + 1)) * 5 + (t % 3) * (i - 1.5);
  const built = buildMarketData({
    dates: Array.from({ length: N_DAYS }, (_, t) => `2020-01-${String(t + 1).padStart(2, '0')}`),
    tickers: ['AAA', 'BBB', 'CCC', 'DDD'],
    sectors: ['Tech', 'Energy', 'Tech', 'Energy'],
    fields: {
      open: grid((t, i) => close(t, i) - 0.5),
      high: grid((t, i) => close(t, i) + 1),
      low: grid((t, i) => close(t, i) - 1),
      close: grid(close),
      volume: grid((t, i) => 1000 + 100 * t + 10 * i),
    },
  });
  if (!built.ok) throw new Error(`Fixture invalid: ${built.error.message}`);
  return built.value;
}

const market = makeMarket();

function request(cells: CellInput[], requestId = 1): RecalcRequest {
  return { kind: 'recalc', requestId, cells };
}

function run(cells: Record<string, string>, m: MarketData = market): Record<string, CellResult> {
  const input = Object.entries(cells).map(([cell, formula]) => ({ cell, formula }));
  return handleMessage(m, request(input)).results;
}

function errorOf(result: CellResult | undefined): string {
  expect(result).toBeDefined();
  if (result === undefined || result.ok) {
    throw new Error(`Expected an error result, got ${JSON.stringify(result)}`);
  }
  return result.error;
}

function okOf(result: CellResult | undefined): Extract<CellResult, { ok: true }> {
  expect(result).toBeDefined();
  if (result === undefined || !result.ok) {
    throw new Error(`Expected an ok result, got ${JSON.stringify(result)}`);
  }
  return result;
}

function cycleMessage(cell: string): string {
  return `Circular dependency: ${cell} is part of a cycle`;
}

// ---------------------------------------------------------------------------

describe('handleMessage: successful cells', () => {
  it('returns metrics and pnl matching a direct backtest(evaluate(...)) call', () => {
    const formula = 'XRANK(CHANGE(close, 2))';
    const results = run({ A1: formula });
    const r = okOf(results.A1);

    const ast = parse(formula);
    if (!ast.ok) throw new Error(ast.error.message);
    const matrix = evaluate(ast.value, { data: market.data, cells: new Map() });
    if (!matrix.ok) throw new Error(matrix.error.message);
    const bt = backtest(matrix.value, market.data.returns);

    expect(r.pnl).toHaveLength(N_DAYS - 1);
    expect(r.pnl).toEqual(Array.from(bt.pnl));
    expect(Array.isArray(r.pnl)).toBe(true);
    expect(r.sharpe).toBe(bt.sharpe);
    expect(r.annualReturn).toBe(bt.annualReturn);
    expect(r.turnover).toBe(bt.turnover);
    expect(r.maxDrawdown).toBe(bt.maxDrawdown);
  });

  it('evaluates cell references in dependency order regardless of request order', () => {
    const results = run({ B1: 'A1 * -1', A1: 'XRANK(close)' });
    const a = okOf(results.A1);
    const b = okOf(results.B1);
    expect(b.pnl).toHaveLength(N_DAYS - 1);
    // Negated alpha produces negated pnl.
    b.pnl.forEach((v, k) => expect(v).toBeCloseTo(-a.pnl[k], 12));
  });
});

describe('handleMessage: parse errors', () => {
  it('passes the parser message through verbatim', () => {
    const formula = 'close +';
    const parsed = parse(formula);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    const results = run({ A1: formula, B1: 'XRANK(close)' });
    expect(errorOf(results.A1)).toBe(parsed.error.message);
    okOf(results.B1);
  });
});

describe('handleMessage: cycles', () => {
  it('marks every cell of two disjoint cycles and a self-reference', () => {
    const results = run({
      A1: 'B1',
      B1: 'A1',
      C1: 'D1 + 1',
      D1: 'C1',
      E1: 'E1',
      F1: 'XRANK(close)',
    });
    expect(errorOf(results.A1)).toBe(`${cycleMessage('A1')} (A1 -> B1 -> A1)`);
    expect(errorOf(results.B1)).toBe(`${cycleMessage('B1')} (B1 -> A1 -> B1)`);
    expect(errorOf(results.C1)).toContain(cycleMessage('C1'));
    expect(errorOf(results.D1)).toContain(cycleMessage('D1'));
    expect(errorOf(results.E1)).toBe(`${cycleMessage('E1')} (E1 -> E1)`);
    okOf(results.F1);
  });

  it('marks all cells of two cycles sharing a cell while an unrelated cell evaluates', () => {
    const results = run({
      A1: 'B1 + C1',
      B1: 'A1',
      C1: 'A1',
      D1: 'XRANK(volume)',
    });
    expect(errorOf(results.A1)).toContain(cycleMessage('A1'));
    expect(errorOf(results.B1)).toBe(`${cycleMessage('B1')} (B1 -> A1 -> B1)`);
    expect(errorOf(results.C1)).toBe(`${cycleMessage('C1')} (C1 -> A1 -> C1)`);
    okOf(results.D1);
  });

  it('reports a cell downstream of a cycle as depending on a failed cell', () => {
    const results = run({ A1: 'B1', B1: 'A1', C1: 'A1 + 1' });
    expect(errorOf(results.C1)).toBe('Depends on A1, which has an error');
  });
});

describe('handleMessage: reference errors', () => {
  it('names an empty (absent) referenced cell', () => {
    const results = run({ A1: 'B1 + 1' });
    expect(errorOf(results.A1)).toBe('Cell B1 is empty');
    expect(Object.keys(results)).toEqual(['A1']);
  });

  it('names a failed referenced cell', () => {
    const results = run({ A1: 'C1 * 2', C1: 'close +' });
    expect(errorOf(results.A1)).toBe('Depends on C1, which has an error');
  });

  it('propagates failure transitively through a chain', () => {
    const results = run({ A1: 'foo', B1: 'A1', C1: 'B1' });
    expect(errorOf(results.B1)).toBe('Depends on A1, which has an error');
    expect(errorOf(results.C1)).toBe('Depends on B1, which has an error');
  });
});

describe('handleMessage: evaluation and backtest errors', () => {
  function directEvalError(formula: string): string {
    const ast = parse(formula);
    if (!ast.ok) throw new Error(ast.error.message);
    const r = evaluate(ast.value, { data: market.data, cells: new Map() });
    if (r.ok) throw new Error(`Expected evaluation of ${formula} to fail`);
    return r.error.message;
  }

  it('surfaces an unknown data field as a cell error', () => {
    const results = run({ A1: 'foo', B1: 'XRANK(close)' });
    const msg = errorOf(results.A1);
    expect(msg).toBe(directEvalError('foo'));
    expect(msg).toContain('foo');
    okOf(results.B1);
  });

  it('surfaces a non-literal window as the evaluator error', () => {
    const formula = 'ROLLMEAN(close, 2 + 1)';
    const results = run({ A1: formula });
    const msg = errorOf(results.A1);
    expect(msg).toBe(directEvalError(formula));
    expect(msg).toContain('literal');
  });

  it('surfaces an invalid literal window as the evaluator error', () => {
    const formula = 'ROLLMEAN(close, 0)';
    const results = run({ A1: formula });
    expect(errorOf(results.A1)).toBe(directEvalError(formula));
  });

  it('catches a backtest dimension mismatch and still returns results for other cells', () => {
    const mismatched: MarketData = {
      ...market,
      data: { ...market.data, returns: createMatrix(N_DAYS - 2, N_STOCKS) },
    };
    const results = run({ A1: 'XRANK(close)', B1: 'close +', C1: 'A1' }, mismatched);
    expect(errorOf(results.A1)).toBe('Weights and returns matrices must have same dimensions');
    const parsed = parse('close +');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(errorOf(results.B1)).toBe(parsed.error.message);
    expect(errorOf(results.C1)).toBe('Depends on A1, which has an error');
  });
});

describe('handleMessage: response shape', () => {
  it('echoes each requestId unchanged, older and newer alike', () => {
    const cells: CellInput[] = [{ cell: 'A1', formula: 'XRANK(close)' }];
    for (const id of [7, 3, 42, 0]) {
      const response = handleMessage(market, request(cells, id));
      expect(response.kind).toBe('recalcResult');
      expect(response.requestId).toBe(id);
    }
  });

  it('returns exactly one result per input cell', () => {
    const cells: CellInput[] = [
      { cell: 'A1', formula: 'XRANK(close)' },
      { cell: 'B1', formula: 'close +' },
      { cell: 'C1', formula: 'D1' },
      { cell: 'D1', formula: 'C1' },
      { cell: 'E1', formula: 'Z9' },
      { cell: 'F1', formula: 'foo' },
      { cell: 'G1', formula: 'A1 + 1' },
    ];
    const response = handleMessage(market, request(cells, 5));
    expect(Object.keys(response.results).sort()).toEqual(cells.map((c) => c.cell).sort());
  });
});
