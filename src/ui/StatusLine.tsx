/**
 * Status_Line: the top line of the Workbench (Requirements 4.2, 5.7, 5.8, 9.1).
 *
 * Thin presentational component. All text comes from `statusText` and
 * `displayMode` in `format.ts`; this file only splits that text into the
 * static cell part and the live message part so screen readers announce
 * messages and errors without re-reading the cell address on every move.
 *
 * CSS classes:
 * - `status-line`          the whole line
 * - `status-line--wait`    added while a recalc is in flight (mode shows `WAIT`)
 * - `status-line--error`   added when the cursor cell has an `ok: false` result
 * - `status-line-cell`     cursor address, `(mode)`, formula, and Note
 * - `status-line-message`  reducer message and spooky error (`aria-live="polite"`)
 */

import type { CellResult } from '../engine/protocol.js';
import { displayMode, statusText } from './format.js';
import type { Mode } from './model.js';

export interface StatusLineProps {
  /** Cursor Cell_Address, e.g. "A1". */
  cursor: string;
  /** Cursor cell's formula, `''` for an empty cell. */
  formula: string;
  /** Cursor cell's Note, `''` when none. */
  note: string;
  /** Logical mode from the reducer. */
  mode: Mode;
  /** A recalc request is outstanding; shows `WAIT` (5.8). */
  recalcInFlight: boolean;
  /** Latest reducer message, `''` when none. */
  message: string;
  /** Cursor cell's result, or undefined for an empty / not yet computed cell. */
  result: CellResult | undefined;
}

export function StatusLine(props: StatusLineProps) {
  const mode = displayMode(props.mode, props.recalcInFlight);
  const base = { cursor: props.cursor, formula: props.formula, note: props.note, mode };
  const full = statusText({ ...base, message: props.message, result: props.result });
  // `statusText` appends segments in order, so the cell-only text is a prefix of
  // the full text; the remainder is the message and error segments.
  const cellPart = statusText({ ...base, message: '', result: undefined });
  const messagePart = full.slice(cellPart.length);

  const isError = props.result !== undefined && !props.result.ok;
  const className =
    'status-line' +
    (mode === 'WAIT' ? ' status-line--wait' : '') +
    (isError ? ' status-line--error' : '');

  return (
    <div className={className} data-mode={mode}>
      <span className="status-line-cell">{cellPart}</span>
      <span className="status-line-message" aria-live="polite">
        {messagePart}
      </span>
    </div>
  );
}
