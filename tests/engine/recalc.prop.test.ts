/**
 * Property-based tests for the pure recalculation handler `handleMessage`.
 *
 * Shared fixtures and generators live at the top of this file so later
 * handler properties (Properties 6-9) can reuse them.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { handleMessage } from '../../src/engine/recalc';
import { parse } from '../../src/engine/parser';
import { evaluate } from '../../src/engine/evaluate';
import { backtest } from '../../src/engine/backtest';
import { extractCellReferences } from '../../src/engine/graph';
import { buildMarketData } from '../../src/data/loader';
import type { MarketData } from '../../src/data/loader';
import type { CellInput, RecalcRequest } from '../../src/engine/protocol';

// ============================================================================
// Market fixture
// ============================================================================

const FIXTURE_DAYS = 12;
const FIXTURE_STOCKS = 3;

/**
 * Builds a small deterministic MarketData through the real loader.
 * Prices vary per day and stock so cross-sectional and time-series operators
 * produce non-degenerate values; one null entry exercises NaN handling.
 */
function buildFixtureMarket(): MarketData {
  const dates = Array.from({ length: FIXTURE_DAYS }, (_, t) => `2020-01-${String(t + 1).padStart(2, '0')}`);
  const tickers = ['AAA', 'BBB', 'CCC'].slice(0, FIXTURE_STOCKS);
  const sectors = ['Tech', 'Tech', 'Energy'].slice(0, FIXTURE_STOCKS);
  const price = (t: number, i: number): number => 100 + 10 * i + Math.sin(t * (i + 1)) * 5 + t * 0.3 * (i - 1);
  const field = (offset: number): (number | null)[][] =>
    dates.map((_, t) => tickers.map((__, i) => (t === 4 && i === 2 ? null : price(t, i) + offset)));
  const json = {
    dates,
    tickers,
    sectors,
    fields: {
      open: field(-0.5),
      high: field(1),
      low: field(-1),
      close: field(0),
      volume: dates.map((_, t) => tickers.map((__, i) => 1000 + 100 * t + 10 * i)),
    },
  };
  const result = buildMarketData(json);
  if (!result.ok) throw new Error(`Fixture market data is invalid: ${result.error.message}`);
  return result.value;
}

const fixtureMarket: MarketData = buildFixtureMarket();

// ============================================================================
// Generators
// ============================================================================

/** Small pool of upper-case cell addresses so references often hit defined cells. */
const CELL_POOL = ['A1', 'B1', 'C1', 'D1', 'A2', 'B2'] as const;

const arbCellAddress: fc.Arbitrary<string> = fc.constantFrom(...CELL_POOL);

const arbField = fc.constantFrom('open', 'high', 'low', 'close', 'volume', 'vwap', 'returns');
const arbWindow = fc.integer({ min: 1, max: 5 });
const arbNumber = fc.integer({ min: 0, max: 100 }).map(String);

/** Syntactically valid formulas mixing data fields, cell references, operators, and functions. */
const arbValidFormula: fc.Arbitrary<string> = fc.letrec<{ expr: string }>((tie) => ({
  expr: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    arbField,
    arbCellAddress,
    arbNumber,
    fc
      .tuple(tie('expr'), fc.constantFrom('+', '-', '*', '/', '<', '>'), tie('expr'))
      .map(([a, op, b]) => `(${a} ${op} ${b})`),
    tie('expr').map((a) => `-${a}`),
    fc
      .tuple(fc.constantFrom('XRANK', 'XZSCORE', 'XSCALE', 'abs', 'sign'), tie('expr'))
      .map(([f, a]) => `${f}(${a})`),
    fc
      .tuple(fc.constantFrom('LAG', 'CHANGE', 'ROLLMEAN', 'ROLLSUM', 'ROLLSTD', 'ROLLRANK', 'ROLLWMA'), tie('expr'), arbWindow)
      .map(([f, a, d]) => `${f}(${a}, ${d})`),
    fc.tuple(tie('expr'), arbWindow).map(([a, d]) => `ROLLCORR(${a}, returns, ${d})`),
    tie('expr').map((a) => `SECTOR_DEMEAN(${a}, sector)`),
    fc.tuple(tie('expr'), tie('expr'), tie('expr')).map(([c, a, b]) => `IF(${c}, ${a}, ${b})`)
  ),
})).expr;

/** Hand-picked sources the parser must reject: quotes, unbalanced parens, dangling operators, bad tokens. */
const INVALID_SNIPPETS = [
  '"buy stocks that dropped most this week"',
  '"',
  'XRANK(close',
  'close)',
  '()',
  'close +',
  '* close',
  'close close',
  'XRANK(close,)',
  'CHANGE(close 5)',
  '1 +* 2',
  '@close',
  '#',
  'close $ open',
  ',',
  '((close)',
  'IF(close, open',
];

/**
 * Formulas the parser rejects. Built from hand-picked snippets, valid formulas
 * corrupted by a dangling operator or an unclosed paren, and arbitrary short strings;
 * every candidate is filtered through `parse` so the arbitrary only yields rejected sources.
 */
const arbInvalidFormula: fc.Arbitrary<string> = fc
  .oneof(
    fc.constantFrom(...INVALID_SNIPPETS),
    arbValidFormula.map((f) => `${f} +`),
    arbValidFormula.map((f) => `(${f}`),
    arbValidFormula.map((f) => `"${f}`),
    fc.string({ minLength: 1, maxLength: 12 })
  )
  .filter((src) => src.trim() !== '' && !parse(src).ok);

/** A formula that may or may not parse. Non-empty, matching what the UI sends. */
const arbFormula: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: arbValidFormula },
  { weight: 1, arbitrary: arbInvalidFormula }
);

/** A sheet: distinct cell addresses from the pool, each with a non-empty formula. */
const arbSheet: fc.Arbitrary<CellInput[]> = fc.uniqueArray(
  fc.record({ cell: arbCellAddress, formula: arbFormula }),
  { minLength: 1, maxLength: CELL_POOL.length, selector: (c) => c.cell }
);

/** A sheet guaranteed to contain at least one cell whose formula the parser rejects. */
const arbSheetWithParseError: fc.Arbitrary<CellInput[]> = fc
  .tuple(arbSheet, fc.nat(), arbInvalidFormula)
  .map(([cells, pick, bad]) => {
    const idx = pick % cells.length;
    return cells.map((c, k) => (k === idx ? { cell: c.cell, formula: bad } : c));
  });

const arbRequestId: fc.Arbitrary<number> = fc.integer({ min: 0, max: 1_000_000 });

/** A parseable sheet whose reference structure is known at generation time. */
interface RefSheet {
  cells: CellInput[];
  /** Cell references written into each cell's formula, keyed by cell address. */
  refs: Map<string, string[]>;
}

/**
 * Builds a parseable formula that references exactly `refs` (plus data fields).
 * Each reference is wrapped in a random operator or function so formulas vary
 * while their reference set stays known to the test.
 */
const arbFormulaOver = (refs: string[]): fc.Arbitrary<string> =>
  fc
    .tuple(
      fc.array(fc.constantFrom('x', 'XRANK(x)', 'LAG(x, 1)', '(x * close)', '-x', 'ROLLMEAN(x, 2)'), {
        minLength: refs.length,
        maxLength: refs.length,
      }),
      fc.array(fc.constantFrom('+', '-', '*'), { minLength: refs.length, maxLength: refs.length }),
      arbField
    )
    .map(([wraps, ops, field]) =>
      refs.reduce((acc, ref, k) => `${acc} ${ops[k]} ${wraps[k].replace('x', ref)}`, `XRANK(${field})`)
    );

/**
 * Sheets of parseable formulas biased toward cycles: most references point to
 * cells defined in the same sheet, a few point to pool cells that may be absent.
 */
const arbRefSheet: fc.Arbitrary<RefSheet> = fc
  .uniqueArray(arbCellAddress, { minLength: 1, maxLength: CELL_POOL.length })
  .chain((addresses) => {
    const arbRef = fc.oneof(
      { weight: 5, arbitrary: fc.constantFrom(...addresses) },
      { weight: 1, arbitrary: arbCellAddress }
    );
    return fc.tuple(
      ...addresses.map((cell) =>
        fc
          .array(arbRef, { minLength: 0, maxLength: 3 })
          .chain((refs) => arbFormulaOver(refs).map((formula) => ({ cell, formula, refs })))
      )
    );
  })
  .map((entries) => ({
    cells: entries.map(({ cell, formula }) => ({ cell, formula })),
    refs: new Map(entries.map(({ cell, refs }) => [cell, refs])),
  }));

/**
 * Independent reference model: a cell is cyclic iff it can reach itself through
 * one or more references among cells defined in the sheet.
 */
function expectedCyclicCells(refs: ReadonlyMap<string, readonly string[]>): Set<string> {
  const cyclic = new Set<string>();
  for (const start of refs.keys()) {
    const seen = new Set<string>();
    const stack = [...(refs.get(start) ?? [])];
    while (stack.length > 0) {
      const v = stack.pop();
      if (v === undefined || !refs.has(v) || seen.has(v)) continue;
      if (v === start) {
        cyclic.add(start);
        break;
      }
      seen.add(v);
      stack.push(...(refs.get(v) ?? []));
    }
  }
  return cyclic;
}

/** Valid formulas that reference only data fields and literals (no cell references). */
const arbDataOnlyFormula: fc.Arbitrary<string> = arbValidFormula.filter((src) => {
  const parsed = parse(src);
  return parsed.ok && extractCellReferences(parsed.value).length === 0;
});

/** A sheet of distinct cells whose formulas reference no other cell. */
const arbDataOnlySheet: fc.Arbitrary<CellInput[]> = fc.uniqueArray(
  fc.record({ cell: arbCellAddress, formula: arbDataOnlyFormula }),
  { minLength: 1, maxLength: CELL_POOL.length, selector: (c) => c.cell }
);

function makeRequest(requestId: number, cells: CellInput[]): RecalcRequest {
  return { kind: 'recalc', requestId, cells };
}

// ============================================================================
// Properties
// ============================================================================

describe('handleMessage properties', () => {
  /**
   * Property 5: Parse errors pass through
   *
   * For any set of cell formulas, each cell whose formula `parse` rejects
   * receives `ok: false` with `error` equal to the parser's message.
   *
   * **Validates: Requirements 4.4**
   */
  it('Property 5: parse errors pass through verbatim', () => {
    fc.assert(
      fc.property(arbSheetWithParseError, arbRequestId, (cells, requestId) => {
        const response = handleMessage(fixtureMarket, makeRequest(requestId, cells));
        let rejected = 0;
        for (const { cell, formula } of cells) {
          const parsed = parse(formula);
          if (parsed.ok) continue;
          rejected++;
          const result = response.results[cell];
          expect(result).toEqual({ ok: false, error: parsed.error.message });
        }
        expect(rejected).toBeGreaterThan(0);
      }),
      { numRuns: 1000 }
    );
  });

  /**
   * Property 6: One result per request, with the request id
   *
   * For any Recalc_Request, the Recalc_Response has kind 'recalcResult', the
   * same `requestId`, and `results` keys equal exactly the set of requested
   * cell addresses (one result per cell, nothing extra).
   *
   * **Validates: Requirements 4.3, 4.10**
   */
  it('Property 6: one result per requested cell, echoing the request id', () => {
    fc.assert(
      fc.property(arbSheet, arbRequestId, (cells, requestId) => {
        const response = handleMessage(fixtureMarket, makeRequest(requestId, cells));
        expect(response.kind).toBe('recalcResult');
        expect(response.requestId).toBe(requestId);
        const expectedKeys = cells.map((c) => c.cell).sort();
        const actualKeys = Object.keys(response.results).sort();
        expect(actualKeys).toEqual(expectedKeys);
        for (const { cell } of cells) {
          const result = response.results[cell];
          expect(result).toBeDefined();
          expect(typeof result.ok).toBe('boolean');
        }
      }),
      { numRuns: 1000 }
    );
  });

  /**
   * Property 7: Every cyclic cell is flagged and the rest are evaluated
   *
   * For any set of cell formulas, a cell receives a cycle error if and only if
   * that cell lies on at least one dependency cycle; every cell not on any
   * cycle receives a non-cycle result.
   *
   * **Validates: Requirements 4.5**
   */
  it('Property 7: every cyclic cell is flagged and no other cell is', () => {
    const NUM_RUNS = 1000;
    let runsWithCycle = 0;
    fc.assert(
      fc.property(arbRefSheet, arbRequestId, ({ cells, refs }, requestId) => {
        for (const { formula } of cells) expect(parse(formula).ok).toBe(true);
        const expected = expectedCyclicCells(refs);
        if (expected.size > 0) runsWithCycle++;

        const response = handleMessage(fixtureMarket, makeRequest(requestId, cells));
        for (const { cell } of cells) {
          const result = response.results[cell];
          expect(result).toBeDefined();
          const isCycleError = !result.ok && result.error.startsWith('Circular dependency');
          if (expected.has(cell)) {
            expect(result.ok).toBe(false);
            expect(isCycleError, `${cell} should be flagged as cyclic`).toBe(true);
          } else {
            expect(isCycleError, `${cell} is not on a cycle`).toBe(false);
          }
        }
      }),
      { numRuns: NUM_RUNS }
    );
    expect(runsWithCycle / NUM_RUNS).toBeGreaterThan(0.2);
  });

  /**
   * Property 8: Successful results match the backtest
   *
   * For any sheet of cells whose formulas reference only data fields, a cell
   * whose formula parses, evaluates, and backtests without error receives an
   * `ok: true` result carrying exactly the `sharpe`, `annualReturn`,
   * `turnover`, `maxDrawdown`, and `pnl` of `backtest(evaluate(formula), returns)`.
   *
   * **Validates: Requirements 4.9**
   */
  it('Property 8: successful results match a direct backtest', () => {
    const NUM_RUNS = 1000;
    const returns = fixtureMarket.data.returns;
    let okResults = 0;
    let totalCells = 0;
    fc.assert(
      fc.property(arbDataOnlySheet, arbRequestId, (cells, requestId) => {
        const response = handleMessage(fixtureMarket, makeRequest(requestId, cells));
        for (const { cell, formula } of cells) {
          totalCells++;
          const parsed = parse(formula);
          expect(parsed.ok).toBe(true);
          if (!parsed.ok) continue;
          const evaluated = evaluate(parsed.value, { data: fixtureMarket.data, cells: new Map() });
          const result = response.results[cell];
          expect(result).toBeDefined();
          if (!evaluated.ok) {
            expect(result).toEqual({ ok: false, error: evaluated.error.message });
            continue;
          }
          const bt = backtest(evaluated.value, returns);
          expect(result.ok, `${cell} = ${formula} should succeed`).toBe(true);
          if (!result.ok) continue;
          okResults++;
          expect(Object.is(result.sharpe, bt.sharpe), `sharpe ${result.sharpe} vs ${bt.sharpe}`).toBe(true);
          expect(Object.is(result.annualReturn, bt.annualReturn), 'annualReturn').toBe(true);
          expect(Object.is(result.turnover, bt.turnover), 'turnover').toBe(true);
          expect(Object.is(result.maxDrawdown, bt.maxDrawdown), 'maxDrawdown').toBe(true);
          expect(result.pnl).toHaveLength(returns.nDays - 1);
          const expectedPnl = Array.from(bt.pnl);
          expect(result.pnl.length).toBe(expectedPnl.length);
          result.pnl.forEach((v, k) => {
            expect(Object.is(v, expectedPnl[k]), `pnl[${k}] ${v} vs ${expectedPnl[k]}`).toBe(true);
          });
        }
      }),
      { numRuns: NUM_RUNS }
    );
    expect(okResults).toBeGreaterThan(NUM_RUNS / 2);
    expect(okResults / totalCells).toBeGreaterThan(0.5);
  });

  /**
   * Property 9: Reference-error propagation
   *
   * For any acyclic set of cell formulas, a non-cyclic cell's result is
   * `ok: true` only if every cell it references is present, non-empty, and
   * itself `ok: true`. When a referenced cell is absent the error is
   * "Cell <ref> is empty"; when a referenced cell is `ok: false` (including
   * cyclic cells) the error is "Depends on <ref>, which has an error".
   * The handler checks references in `extractCellReferences` order and reports
   * the first offending one, so the expected message is pinned to that ref.
   *
   * **Validates: Requirements 4.6, 4.7**
   */
  it('Property 9: reference errors propagate with the design wording', () => {
    const NUM_RUNS = 1000;
    const counts = { emptyRef: 0, failedDep: 0, cyclicDep: 0, allRefsOk: 0 };
    fc.assert(
      fc.property(arbRefSheet, arbRequestId, ({ cells, refs }, requestId) => {
        const response = handleMessage(fixtureMarket, makeRequest(requestId, cells));
        const defined = new Set(cells.map((c) => c.cell));
        const cyclic = expectedCyclicCells(refs);
        let sawEmpty = false;
        let sawFailed = false;
        let sawCyclic = false;
        let sawAllOk = false;

        for (const { cell, formula } of cells) {
          if (cyclic.has(cell)) continue;
          const parsed = parse(formula);
          expect(parsed.ok).toBe(true);
          if (!parsed.ok) continue;
          // Order the handler checks references in.
          const handlerRefs = extractCellReferences(parsed.value);
          expect(new Set(handlerRefs)).toEqual(new Set(refs.get(cell) ?? []));

          const result = response.results[cell];
          expect(result).toBeDefined();

          const offending: string[] = [];
          let firstMessage: string | null = null;
          for (const ref of handlerRefs) {
            if (!defined.has(ref)) {
              offending.push(ref);
              firstMessage ??= `Cell ${ref} is empty`;
              sawEmpty = true;
              continue;
            }
            const refResult = response.results[ref];
            expect(refResult, `${ref} should have a result`).toBeDefined();
            if (!refResult.ok) {
              offending.push(ref);
              firstMessage ??= `Depends on ${ref}, which has an error`;
              sawFailed = true;
              if (cyclic.has(ref)) sawCyclic = true;
            }
          }

          if (firstMessage !== null) {
            expect(result.ok, `${cell} = ${formula} must fail (offending: ${offending.join(', ')})`).toBe(false);
            if (result.ok) continue;
            expect(result.error).toBe(firstMessage);
            const named = offending.some(
              (ref) =>
                result.error === `Cell ${ref} is empty` ||
                result.error === `Depends on ${ref}, which has an error`
            );
            expect(named, `error "${result.error}" names an offending ref`).toBe(true);
          } else {
            sawAllOk = true;
            // With every reference healthy, any failure must come from the cell's own formula.
            if (!result.ok) {
              expect(result.error.startsWith('Cell ') && result.error.endsWith(' is empty')).toBe(false);
              expect(result.error.startsWith('Depends on ')).toBe(false);
            }
          }
        }

        // No cell succeeds while depending on an absent, failed, or cyclic cell.
        for (const { cell } of cells) {
          const result = response.results[cell];
          if (!result.ok) continue;
          expect(cyclic.has(cell)).toBe(false);
          for (const ref of refs.get(cell) ?? []) {
            expect(defined.has(ref), `${cell} ok but references absent ${ref}`).toBe(true);
            expect(response.results[ref].ok, `${cell} ok but ${ref} failed`).toBe(true);
          }
        }

        if (sawEmpty) counts.emptyRef++;
        if (sawFailed) counts.failedDep++;
        if (sawCyclic) counts.cyclicDep++;
        if (sawAllOk) counts.allRefsOk++;
      }),
      { numRuns: NUM_RUNS }
    );
    console.info('Property 9 path coverage', counts);
    expect(counts.emptyRef, 'runs with an empty-reference cell').toBeGreaterThan(NUM_RUNS * 0.05);
    expect(counts.failedDep, 'runs with a failed-dependency cell').toBeGreaterThan(NUM_RUNS * 0.05);
    expect(counts.cyclicDep, 'runs with a cell depending on a cyclic cell').toBeGreaterThan(0);
    expect(counts.allRefsOk, 'runs with a cell whose references are all ok').toBeGreaterThan(NUM_RUNS * 0.05);
  });
});
