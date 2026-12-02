/**
 * Pure text formatting for the Workbench: grid cell summaries, the
 * Status_Line, Backtest_Panel metrics, and the spooky error prefix.
 *
 * No React imports and no dependency on `reducer.ts`: callers pass plain
 * values so this module stays trivially testable.
 */

import type { CellResult } from '../engine/protocol.js';
import type { Mode } from './model.js';

/** Prefix shown before every engine error in the Status_Line and Backtest_Panel. */
export const SPOOKY_PREFIX = '👻 The spirits reject this formula: ';

/**
 * Grid Cell_Summary (Requirement 5.5).
 *
 * - `ok: true`  -> `sharpe.toFixed(2)`. Non-finite Sharpe values are not
 *   special-cased: `toFixed` yields `NaN`, `Infinity`, or `-Infinity`, so a
 *   degenerate result stays visible instead of masquerading as a number.
 *   (The engine's `computeSharpe` returns 0 for empty or constant PnL, so these
 *   only appear if a NaN reaches the PnL.)
 * - `ok: false` -> `ERR`.
 * - no result (empty cell, or not yet computed) -> `''`.
 */
export function cellSummary(result: CellResult | undefined): string {
  if (result === undefined) return '';
  if (!result.ok) return 'ERR';
  return result.sharpe.toFixed(2);
}

/** Engine error text with the spooky prefix; the message is passed through unchanged (8.3, 9.1). */
export function errorText(message: string): string {
  return SPOOKY_PREFIX + message;
}

/** The mode shown in the Status_Line: `WAIT` while a recalc is in flight, else the logical mode (5.8). */
export function displayMode(mode: Mode, recalcInFlight: boolean): Mode {
  return recalcInFlight ? 'WAIT' : mode;
}

/** Plain inputs for `statusText`, so this module does not depend on the reducer's state shape. */
export interface StatusInput {
  cursor: string;
  formula: string;
  note: string;
  /** Already-derived display mode (pass `displayMode(mode, recalcInFlight)`). */
  mode: Mode;
  message: string;
  result: CellResult | undefined;
}

/** Separator between Status_Line segments. */
const STATUS_SEPARATOR = ' | ';

/**
 * Status_Line text (5.7, 5.8, 9.1): `<cursor> (<mode>) <formula>`, then the
 * Note, the latest message, and the spooky error for an `ok: false` cursor
 * result. Empty segments are omitted.
 */
export function statusText(input: StatusInput): string {
  const head = `${input.cursor} (${input.mode})${input.formula === '' ? '' : ' ' + input.formula}`;
  const segments: string[] = [head];
  if (input.note !== '') segments.push(input.note);
  if (input.message !== '') segments.push(input.message);
  if (input.result !== undefined && !input.result.ok) segments.push(errorText(input.result.error));
  return segments.join(STATUS_SEPARATOR);
}

/**
 * Non-finite metric values render as `toFixed` would (`NaN`, `Infinity`,
 * `-Infinity`) without a unit suffix, matching `cellSummary`.
 */
function formatPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return fraction.toFixed(2);
  return `${(fraction * 100).toFixed(2)}%`;
}

/** Annualized Sharpe, 2 decimals (same text as the grid summary). */
export function formatSharpe(sharpe: number): string {
  return sharpe.toFixed(2);
}

/** Annual return (`mean daily pnl * 252`, a fraction) as a percentage with 2 decimals, e.g. `12.34%`. */
export function formatAnnualReturn(annualReturn: number): string {
  return formatPercent(annualReturn);
}

/** Average daily turnover (`sum|w[t] - w[t-1]|`, a fraction of gross book) as a percentage, e.g. `35.00%`. */
export function formatTurnover(turnover: number): string {
  return formatPercent(turnover);
}

/** Max drawdown on cumulative pnl (>= 0, in return units) as a percentage, e.g. `8.50%`. */
export function formatMaxDrawdown(maxDrawdown: number): string {
  return formatPercent(maxDrawdown);
}

/** One labelled Backtest_Panel metric. */
export interface MetricLine {
  label: string;
  value: string;
}

/** The four Backtest_Panel metrics for an `ok: true` result, in display order (8.1). */
export function metricLines(result: Extract<CellResult, { ok: true }>): MetricLine[] {
  return [
    { label: 'Sharpe', value: formatSharpe(result.sharpe) },
    { label: 'Annual return', value: formatAnnualReturn(result.annualReturn) },
    { label: 'Turnover', value: formatTurnover(result.turnover) },
    { label: 'Max drawdown', value: formatMaxDrawdown(result.maxDrawdown) },
  ];
}
