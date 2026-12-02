/**
 * Property-based tests for the pure formatting helpers in `src/ui/format.ts`.
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { cellSummary, errorText, statusText, SPOOKY_PREFIX } from '../../src/ui/format.js';
import type { CellResult } from '../../src/engine/protocol.js';
import type { Mode } from '../../src/ui/model.js';

type OkResult = Extract<CellResult, { ok: true }>;
type ErrResult = Extract<CellResult, { ok: false }>;

const finiteDouble = fc.double({ noNaN: true, noDefaultInfinity: true });

/** Any metric value the engine could put in a result (including non-finite ones). */
const anyDouble = fc.double();

/** `ok: true` results with a finite Sharpe; other fields are arbitrary. */
function okResult(sharpe: fc.Arbitrary<number>): fc.Arbitrary<OkResult> {
  return fc.record({
    ok: fc.constant(true as const),
    sharpe,
    annualReturn: anyDouble,
    turnover: anyDouble,
    maxDrawdown: anyDouble,
    pnl: fc.array(anyDouble, { maxLength: 20 }),
  });
}

const errResult: fc.Arbitrary<ErrResult> = fc.record({
  ok: fc.constant(false as const),
  error: fc.string(),
});

describe('cellSummary properties', () => {
  /**
   * Feature: workbench-ui, Property 19: Cell summary formatting
   *
   * For any Cell_Result, the Grid summary is the Sharpe formatted to exactly
   * two decimal places when `ok: true`, `ERR` when `ok: false`, and the empty
   * string for a cell with no result.
   *
   * **Validates: Requirements 5.5**
   */
  it('Property 19: ok results show sharpe.toFixed(2)', () => {
    fc.assert(
      fc.property(okResult(finiteDouble), (result) => {
        expect(cellSummary(result)).toBe(result.sharpe.toFixed(2));
      }),
      { numRuns: 1000 },
    );
  });

  it('Property 19: ok results show exactly two decimal places for realistic Sharpe values', () => {
    // toFixed switches to exponent notation at |x| >= 1e21, so the textual
    // shape check is bounded to the range where fixed notation applies.
    const bounded = fc.double({ min: -1e20, max: 1e20, noNaN: true });
    fc.assert(
      fc.property(okResult(bounded), (result) => {
        expect(cellSummary(result)).toMatch(/^-?\d+\.\d{2}$/);
      }),
      { numRuns: 1000 },
    );
  });

  it('Property 19: error results show ERR', () => {
    fc.assert(
      fc.property(errResult, (result) => {
        expect(cellSummary(result)).toBe('ERR');
      }),
      { numRuns: 1000 },
    );
  });

  it('Property 19: no result shows the empty string', () => {
    expect(cellSummary(undefined)).toBe('');
  });

  /**
   * Feature: workbench-ui, Property 20: Error text carries the spooky prefix
   *
   * For any `ok: false` cursor result, the Status_Line and Backtest_Panel
   * error text equals `SPOOKY_PREFIX` immediately followed by the engine's
   * error message.
   *
   * **Validates: Requirements 8.3, 9.1**
   */
  it('Property 20: errorText is SPOOKY_PREFIX followed by the verbatim message', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (message) => {
        const text = errorText(message);
        expect(text).toBe(SPOOKY_PREFIX + message);
        expect(text.startsWith(SPOOKY_PREFIX)).toBe(true);
        expect(text.slice(SPOOKY_PREFIX.length)).toBe(message);
      }),
      { numRuns: 1000 },
    );
  });

  it('Property 20: statusText for an ok: false result contains errorText(message)', () => {
    const mode: fc.Arbitrary<Mode> = fc.constantFrom('READY', 'ENTRY', 'MENU', 'WAIT');
    fc.assert(
      fc.property(
        fc.record({
          cursor: fc.string(),
          formula: fc.string(),
          note: fc.string(),
          mode,
          message: fc.string(),
          result: errResult,
        }),
        (input) => {
          expect(statusText(input)).toContain(errorText(input.result.error));
        },
      ),
      { numRuns: 1000 },
    );
  });
});
