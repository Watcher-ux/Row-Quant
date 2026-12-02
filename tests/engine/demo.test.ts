/**
 * Demo sheet integration test (Requirements 11.3, 11.4, 11.5, 11.6).
 *
 * Loads the bundled dataset from disk, sends every DEMO_SHEET cell through
 * handleMessage, and checks each cell backtests successfully with finite
 * metrics. Also checks the sheet's static properties: every formula parses,
 * every cell has a Note, cells beyond A1-D1 reference other demo cells, and
 * every function used is listed in FUNCTION_REFERENCE.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { buildMarketData } from '../../src/data/loader';
import type { MarketData } from '../../src/data/loader';
import { parse } from '../../src/engine/parser';
import type { ASTNode } from '../../src/engine/ast';
import { extractCellReferences } from '../../src/engine/graph';
import { handleMessage } from '../../src/engine/recalc';
import type { RecalcRequest } from '../../src/engine/protocol';
import { DEMO_SHEET } from '../../src/ui/demo';
import { nonEmptyCells } from '../../src/ui/model';
import { FUNCTION_REFERENCE } from '../../src/ui/functions';

const DEMO_CELLS = ['A1', 'B1', 'C1', 'D1', 'E1', 'F1'];
const FULL_DATASET_TIMEOUT_MS = 120_000;

const here = dirname(fileURLToPath(import.meta.url));
const MARKET_PATH = resolve(here, '../../public/data/market.json');

function loadMarket(): MarketData {
  const json: unknown = JSON.parse(readFileSync(MARKET_PATH, 'utf8'));
  const result = buildMarketData(json);
  if (!result.ok) throw new Error(`market.json is invalid: ${result.error.message}`);
  return result.value;
}

function parseOrThrow(cell: string, formula: string): ASTNode {
  const result = parse(formula);
  if (!result.ok) throw new Error(`${cell} "${formula}" does not parse: ${result.error.message}`);
  return result.value;
}

/** Names of every function-call-form node: FunctionCall names plus BinaryOp max/min. */
function functionNames(node: ASTNode, out: Set<string> = new Set()): Set<string> {
  switch (node.type) {
    case 'Literal':
    case 'DataField':
    case 'CellRef':
      break;
    case 'UnaryOp':
      functionNames(node.operand, out);
      break;
    case 'BinaryOp':
      if (node.op === 'max' || node.op === 'min') out.add(node.op);
      functionNames(node.left, out);
      functionNames(node.right, out);
      break;
    case 'FunctionCall':
      out.add(node.name);
      for (const arg of node.args) functionNames(arg, out);
      break;
  }
  return out;
}

describe('DEMO_SHEET static properties', () => {
  it('contains exactly A1..F1', () => {
    expect(Object.keys(DEMO_SHEET).sort()).toEqual(DEMO_CELLS);
  });

  it('every formula parses', () => {
    for (const cell of DEMO_CELLS) {
      const result = parse(DEMO_SHEET[cell].formula);
      expect(result.ok, `${cell}: ${DEMO_SHEET[cell].formula}`).toBe(true);
    }
  });

  it('every cell has a non-empty note', () => {
    for (const cell of DEMO_CELLS) {
      expect(DEMO_SHEET[cell].note.trim().length, cell).toBeGreaterThan(0);
    }
  });

  it('at least one cell beyond A1-D1 references another demo cell', () => {
    const beyond = DEMO_CELLS.filter((c) => !['A1', 'B1', 'C1', 'D1'].includes(c));
    const referencing = beyond.filter((cell) =>
      extractCellReferences(parseOrThrow(cell, DEMO_SHEET[cell].formula)).some((ref) =>
        DEMO_CELLS.includes(ref.toUpperCase()),
      ),
    );
    expect(referencing.length).toBeGreaterThan(0);
  });

  it('every function used appears in FUNCTION_REFERENCE', () => {
    const known = new Set<string>(FUNCTION_REFERENCE.map((e) => e.name));
    for (const cell of DEMO_CELLS) {
      for (const name of functionNames(parseOrThrow(cell, DEMO_SHEET[cell].formula))) {
        expect(known.has(name), `${cell} uses ${name}`).toBe(true);
      }
    }
  });
});

describe('DEMO_SHEET against the bundled dataset', () => {
  it(
    'every demo cell backtests ok with finite metrics',
    () => {
      const market = loadMarket();
      const nDays = market.dates.length;
      const request: RecalcRequest = { kind: 'recalc', requestId: 1, cells: nonEmptyCells(DEMO_SHEET) };
      expect(request.cells.map((c) => c.cell)).toEqual(DEMO_CELLS);

      const response = handleMessage(market, request);
      expect(response.kind).toBe('recalcResult');
      expect(response.requestId).toBe(1);

      for (const cell of DEMO_CELLS) {
        const result = response.results[cell];
        expect(result, `${cell} missing from results`).toBeDefined();
        if (!result.ok) {
          throw new Error(`${cell} "${DEMO_SHEET[cell].formula}" failed: ${result.error}`);
        }
        console.info(
          `[demo] ${cell} ${DEMO_SHEET[cell].formula}: sharpe=${result.sharpe.toFixed(3)} ` +
            `annualReturn=${result.annualReturn.toFixed(4)} turnover=${result.turnover.toFixed(4)} ` +
            `maxDrawdown=${result.maxDrawdown.toFixed(4)}`,
        );
        expect(Number.isFinite(result.sharpe), `${cell} sharpe`).toBe(true);
        expect(Number.isFinite(result.annualReturn), `${cell} annualReturn`).toBe(true);
        expect(Number.isFinite(result.turnover), `${cell} turnover`).toBe(true);
        expect(Number.isFinite(result.maxDrawdown), `${cell} maxDrawdown`).toBe(true);
        expect(result.pnl.length, `${cell} pnl length`).toBe(nDays - 1);
        expect(result.pnl.every((v) => Number.isFinite(v)), `${cell} pnl finite`).toBe(true);
      }
    },
    FULL_DATASET_TIMEOUT_MS,
  );
});
