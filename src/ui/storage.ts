/**
 * Sheet persistence: pure (de)serialization plus thin `localStorage` wrappers.
 *
 * `serializeSheet` / `parseSheet` are pure. `parseSheet` is the trust boundary
 * for stored text: it validates everything and returns a Result, never throws.
 * The save/load wrappers take a Storage-like object (default: the browser's
 * `localStorage`) so tests can pass a fake. Every storage failure (quota,
 * SecurityError, missing `localStorage`) is returned as an error value carrying
 * the caught error's message.
 *
 * No React imports.
 */

import type { Result } from '../engine/evaluate.js';
import { isValidAddress } from './model.js';
import type { Cell, Sheet } from './model.js';

/** The subset of the Web Storage API these functions use. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Fixed `localStorage` key for the Saved_Sheet. */
export const SHEET_KEY = 'row-quant.sheet';
/** Fixed `localStorage` key for the CRT_Effect preference. */
export const CRT_KEY = 'row-quant.crt';

/** Current serialized sheet format version. */
export const SHEET_FORMAT_VERSION = 1;

interface SerializedSheet {
  version: typeof SHEET_FORMAT_VERSION;
  cells: Record<string, Cell>;
}

function ok<T>(value: T): Result<T, string> {
  return { ok: true, value };
}

function fail<T>(error: string): Result<T, string> {
  return { ok: false, error };
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message !== '' ? e.message : e.name;
  return String(e);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Serialize a sheet as versioned JSON: `{ version: 1, cells: { A1: { formula, note } } }`.
 * Only `formula` and `note` are written; cells are emitted in key order.
 */
export function serializeSheet(sheet: Sheet): string {
  const cells: Record<string, Cell> = {};
  for (const addr of Object.keys(sheet)) {
    const cell = sheet[addr];
    cells[addr] = { formula: cell.formula, note: cell.note };
  }
  const payload: SerializedSheet = { version: SHEET_FORMAT_VERSION, cells };
  return JSON.stringify(payload);
}

/**
 * Parse untrusted text into a Sheet. Returns an error for malformed JSON, an
 * unknown version, a bad Cell_Address, or a cell whose formula or note is not a
 * string (Requirement 7.9). Never throws.
 */
export function parseSheet(text: string): Result<Sheet, string> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return fail(`Saved sheet is not valid JSON: ${errorMessage(e)}`);
  }
  if (!isRecord(json)) return fail('Saved sheet: expected a JSON object');
  if (json.version !== SHEET_FORMAT_VERSION) {
    return fail(`Saved sheet: unsupported version ${JSON.stringify(json.version) ?? 'undefined'}`);
  }
  const cells = json.cells;
  if (!isRecord(cells)) return fail('Saved sheet: "cells" must be an object');

  const sheet: Sheet = {};
  for (const addr of Object.keys(cells)) {
    if (!isValidAddress(addr)) return fail(`Saved sheet: invalid cell address "${addr}"`);
    const cell = cells[addr];
    if (!isRecord(cell)) return fail(`Saved sheet: cell ${addr} must be an object`);
    if (typeof cell.formula !== 'string') {
      return fail(`Saved sheet: cell ${addr} formula must be a string`);
    }
    if (typeof cell.note !== 'string') {
      return fail(`Saved sheet: cell ${addr} note must be a string`);
    }
    sheet[addr] = { formula: cell.formula, note: cell.note };
  }
  return ok(sheet);
}

/** Resolve the browser's localStorage; accessing it can itself throw (SecurityError). */
function resolveStorage(storage: StorageLike | undefined): StorageLike {
  if (storage !== undefined) return storage;
  const ls: Storage | undefined = globalThis.localStorage;
  if (ls === undefined || ls === null) throw new Error('localStorage is not available');
  return ls;
}

function writeItem(key: string, value: string, storage: StorageLike | undefined): Result<void, string> {
  try {
    resolveStorage(storage).setItem(key, value);
    return ok(undefined);
  } catch (e) {
    return fail(`Storage write failed: ${errorMessage(e)}`);
  }
}

function readItem(key: string, storage: StorageLike | undefined): Result<string | null, string> {
  try {
    return ok(resolveStorage(storage).getItem(key));
  } catch (e) {
    return fail(`Storage read failed: ${errorMessage(e)}`);
  }
}

/** Write the Saved_Sheet (Requirement 7.6). Storage failures are returned (7.7). */
export function saveSheet(sheet: Sheet, storage?: StorageLike): Result<void, string> {
  return writeItem(SHEET_KEY, serializeSheet(sheet), storage);
}

/**
 * Read the Saved_Sheet. `ok(null)` means none is stored; an error means the
 * read failed or the stored text is not a valid sheet (7.8, 7.9).
 */
export function loadSheet(storage?: StorageLike): Result<Sheet | null, string> {
  const read = readItem(SHEET_KEY, storage);
  if (!read.ok) return read;
  if (read.value === null) return ok(null);
  return parseSheet(read.value);
}

/** Persist the CRT_Effect preference (Requirement 10.2). */
export function saveCrtPref(enabled: boolean, storage?: StorageLike): Result<void, string> {
  return writeItem(CRT_KEY, enabled ? '1' : '0', storage);
}

/**
 * Read the CRT_Effect preference. `ok(null)` means no preference is stored;
 * an unrecognised stored value is an error.
 */
export function loadCrtPref(storage?: StorageLike): Result<boolean | null, string> {
  const read = readItem(CRT_KEY, storage);
  if (!read.ok) return read;
  switch (read.value) {
    case null:
      return ok(null);
    case '1':
      return ok(true);
    case '0':
      return ok(false);
    default:
      return fail(`Stored CRT preference is invalid: ${JSON.stringify(read.value)}`);
  }
}
