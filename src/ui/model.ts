/**
 * Pure UI data model: sheet types, Cell_Address math, cursor movement,
 * viewport scrolling, and conversion of the sheet to worker CellInputs.
 *
 * No React imports. The only engine import is the types-only protocol module.
 */

import type { CellInput } from '../engine/protocol.js';
import { DEMO_SHEET } from './demo.js';

/** Logical editing mode of the UI. `WAIT` is derived for display in format.ts. */
export type Mode = 'READY' | 'ENTRY' | 'MENU' | 'WAIT';

/** One sheet cell. An empty (or whitespace-only) formula means the cell is empty. */
export interface Cell {
  formula: string;
  note: string;
}

/** Sheet keyed by Cell_Address (e.g. "B12"). Only non-empty cells are stored. */
export type Sheet = Record<string, Cell>;

/** Arrow-key direction. */
export type Direction = 'up' | 'down' | 'left' | 'right';

/**
 * Visible window of the grid. `col0` and `row0` are zero-based indices of the
 * top-left visible cell (col 0 = A, row 0 = 1); `cols` and `rows` are its size.
 */
export interface Viewport {
  col0: number;
  row0: number;
  cols: number;
  rows: number;
}

/** Zero-based column and row of a Cell_Address. */
export interface CellPosition {
  col: number;
  row: number;
}

export const COLUMN_COUNT = 26; // A..Z
export const ROW_COUNT = 99; // 1..99

/** Initial viewport: columns A–H, rows 1–20 (Requirement 5.2). */
export const DEFAULT_VIEWPORT: Viewport = { col0: 0, row0: 0, cols: 8, rows: 20 };

const ADDRESS_RE = /^([A-Z])([1-9][0-9]?)$/;

/** Column letter for a zero-based column index 0..25. */
export function columnLetter(col: number): string {
  if (!Number.isInteger(col) || col < 0 || col >= COLUMN_COUNT) {
    throw new RangeError(`Column index out of range: ${col}`);
  }
  return String.fromCharCode(65 + col);
}

/** Parse a Cell_Address (`A1`..`Z99`, uppercase, no leading zeros); null if invalid. */
export function parseAddress(address: string): CellPosition | null {
  const m = ADDRESS_RE.exec(address);
  if (m === null) return null;
  return { col: m[1].charCodeAt(0) - 65, row: Number(m[2]) - 1 };
}

/** True when `address` is a valid Cell_Address in A1..Z99. */
export function isValidAddress(address: string): boolean {
  return parseAddress(address) !== null;
}

/** Format a zero-based position as a Cell_Address. Throws if out of range. */
export function formatAddress(pos: CellPosition): string {
  if (!Number.isInteger(pos.row) || pos.row < 0 || pos.row >= ROW_COUNT) {
    throw new RangeError(`Row index out of range: ${pos.row}`);
  }
  return `${columnLetter(pos.col)}${pos.row + 1}`;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/**
 * Move the cursor one cell in `direction`, clamped to A1..Z99 (Requirement 5.4).
 * Throws on an invalid address, which indicates a programming error.
 */
export function moveCursor(address: string, direction: Direction): string {
  const pos = parseAddress(address);
  if (pos === null) throw new RangeError(`Invalid cell address: ${address}`);
  let { col, row } = pos;
  switch (direction) {
    case 'up':
      row -= 1;
      break;
    case 'down':
      row += 1;
      break;
    case 'left':
      col -= 1;
      break;
    case 'right':
      col += 1;
      break;
  }
  return formatAddress({
    col: clamp(col, 0, COLUMN_COUNT - 1),
    row: clamp(row, 0, ROW_COUNT - 1),
  });
}

/**
 * Return a viewport that contains `cursor`, scrolling the minimum amount from
 * `viewport` (Requirement 5.3). The size is kept and the window stays inside
 * the sheet bounds.
 */
export function scrollViewport(viewport: Viewport, cursor: string): Viewport {
  const pos = parseAddress(cursor);
  if (pos === null) throw new RangeError(`Invalid cell address: ${cursor}`);
  const cols = clamp(viewport.cols, 1, COLUMN_COUNT);
  const rows = clamp(viewport.rows, 1, ROW_COUNT);

  let col0 = clamp(viewport.col0, 0, COLUMN_COUNT - cols);
  if (pos.col < col0) col0 = pos.col;
  else if (pos.col >= col0 + cols) col0 = pos.col - cols + 1;

  let row0 = clamp(viewport.row0, 0, ROW_COUNT - rows);
  if (pos.row < row0) row0 = pos.row;
  else if (pos.row >= row0 + rows) row0 = pos.row - rows + 1;

  return { col0, row0, cols, rows };
}

/** True when `cursor` lies inside `viewport`. */
export function isVisible(viewport: Viewport, cursor: string): boolean {
  const pos = parseAddress(cursor);
  if (pos === null) return false;
  return (
    pos.col >= viewport.col0 &&
    pos.col < viewport.col0 + viewport.cols &&
    pos.row >= viewport.row0 &&
    pos.row < viewport.row0 + viewport.rows
  );
}

/** True when a formula counts as empty (empty or whitespace only, Requirement 6.5). */
export function isEmptyFormula(formula: string): boolean {
  return formula.trim() === '';
}

/** Order addresses column-major (A1, A2, ..., B1, ...); invalid addresses last. */
function compareAddresses(a: string, b: string): number {
  const pa = parseAddress(a);
  const pb = parseAddress(b);
  if (pa === null || pb === null) {
    if (pa === pb) return a < b ? -1 : a > b ? 1 : 0;
    return pa === null ? 1 : -1;
  }
  return pa.col - pb.col || pa.row - pb.row;
}

/**
 * The sheet's non-empty cells as protocol CellInputs (Requirement 6.3).
 * Notes are excluded; formulas are passed verbatim; whitespace-only formulas
 * are skipped. Output is sorted by address for determinism.
 */
export function nonEmptyCells(sheet: Sheet): CellInput[] {
  return Object.keys(sheet)
    .filter((addr) => !isEmptyFormula(sheet[addr].formula))
    .sort(compareAddresses)
    .map((addr) => ({ cell: addr, formula: sheet[addr].formula }));
}

export const SAVED_SHEET_MESSAGE = 'Loaded saved sheet';
export const DEMO_SHEET_MESSAGE = 'Demo sheet loaded. Type / for commands, /? for help';

/** Copy a sheet cell by cell so callers never share Cell objects with the source. */
function copySheet(sheet: Readonly<Sheet>): Sheet {
  const out: Sheet = {};
  for (const addr of Object.keys(sheet)) {
    out[addr] = { formula: sheet[addr].formula, note: sheet[addr].note };
  }
  return out;
}

/**
 * Startup sheet (Requirements 11.1, 11.2): the Saved_Sheet when present
 * (already validated by `storage.parseSheet`), else a fresh copy of the
 * Demo_Sheet, plus the Status_Line message to show.
 */
export function initialSheet(saved: Sheet | null): { sheet: Sheet; message: string } {
  if (saved !== null) {
    return { sheet: saved, message: SAVED_SHEET_MESSAGE };
  }
  return { sheet: copySheet(DEMO_SHEET), message: DEMO_SHEET_MESSAGE };
}
