/**
 * The Workbench UI reducer: a pure `(state, action) -> { state, effects }`.
 *
 * The reducer never touches `localStorage`, the worker, or the clock. Side
 * effects are returned as `Effect` values for the runner in `App.tsx`, and
 * their outcomes come back as actions (`responseReceived`, `sheetLoaded`,
 * `saveResult`, `storageError`, ...).
 *
 * Request ids are generated here, deterministically: every `recalc` effect
 * carries `state.latestRequestId + 1`, which becomes the new latest id. Only a
 * response with the latest id is applied; older ones are discarded (4.11).
 *
 * No React imports.
 */

import type { CellResult, CellInput, RecalcResponse } from '../engine/protocol.js';
import { MENU_COMMANDS } from './functions.js';
import type { MenuKey } from './functions.js';
import {
  DEFAULT_VIEWPORT,
  SAVED_SHEET_MESSAGE,
  isEmptyFormula,
  moveCursor,
  nonEmptyCells,
  scrollViewport,
} from './model.js';
import type { Direction, Mode, Sheet, Viewport } from './model.js';

/** Command-menu sub-state: the root command list, or the `/C` Y/N prompt. */
export interface MenuState {
  stage: 'root' | 'confirmClear';
}

export interface UiState {
  sheet: Sheet;
  /** Cell_Address of the cursor, e.g. "A1". */
  cursor: string;
  /** Logical editing mode; never `WAIT` (that is derived for display from `recalcInFlight`). */
  mode: Mode;
  /** A recalc request is outstanding; drives the `WAIT` display (5.8). */
  recalcInFlight: boolean;
  /** Edit_Line contents while in ENTRY. */
  editText: string;
  /** Non-null exactly when `mode === 'MENU'`. */
  menu: MenuState | null;
  helpOpen: boolean;
  results: Record<string, CellResult>;
  /** Most recent Status_Line message. */
  message: string;
  crtEnabled: boolean;
  latestRequestId: number;
  viewport: Viewport;
  /** Trading dates from `loadComplete`; `pnl[k]` is realized on `dates[k + 1]`. */
  dates: string[];
  tickers: string[];
  /** Reason from `loadError`, or null. Once set, recalcs can never be answered. */
  loadFailure: string | null;
}

export type UiAction =
  /** A single key press, as `KeyboardEvent.key` (e.g. `ArrowUp`, `Enter`, `Escape`, `Backspace`, `a`). */
  | { type: 'key'; key: string }
  | { type: 'responseReceived'; response: RecalcResponse }
  | { type: 'loadComplete'; dates: string[]; tickers: string[] }
  | { type: 'loadError'; reason: string }
  /** Result of a `load` effect: the Saved_Sheet, or null when none is stored. */
  | { type: 'sheetLoaded'; sheet: Sheet | null }
  /** Result of a `save` effect; `message` is the error text when `ok` is false. */
  | { type: 'saveResult'; ok: boolean; message: string }
  /** A storage read or write failed (sheet load, CRT preference). */
  | { type: 'storageError'; message: string }
  /** Stored CRT preference read at startup. */
  | { type: 'crtPrefLoaded'; enabled: boolean };

export type Effect =
  | { type: 'recalc'; requestId: number; cells: CellInput[] }
  | { type: 'save'; sheet: Sheet }
  | { type: 'load' }
  | { type: 'persistCrt'; enabled: boolean };

export interface ReducerOutput {
  state: UiState;
  effects: Effect[];
}

/** Command keys in menu order, e.g. `B C S L T ?`. */
export const MENU_KEYS: readonly MenuKey[] = MENU_COMMANDS.map((c) => c.key);
const MENU_KEY_LIST = MENU_KEYS.join(' ');

export const MENU_PROMPT = `Command: ${MENU_KEY_LIST}`;
export const CLEAR_PROMPT = 'Clear sheet? (Y/N)';
export const SHEET_CLEARED_MESSAGE = 'Sheet cleared';
export const SHEET_SAVED_MESSAGE = 'Sheet saved';
export const NO_SAVED_SHEET_MESSAGE = 'No saved sheet found';

export function unknownCommandMessage(key: string): string {
  return `Unknown command ${JSON.stringify(key)}. Valid keys: ${MENU_KEY_LIST}`;
}

export function loadErrorMessage(reason: string): string {
  return `Data load failed: ${reason}`;
}

const ARROW_DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/** A single printable character (one code point, not a control character). */
export function isPrintable(key: string): boolean {
  const chars = Array.from(key);
  if (chars.length !== 1) return false;
  const code = chars[0].codePointAt(0);
  return code !== undefined && code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0);
}

/**
 * Exact keys accepted as menu commands: each MENU_KEY and its lowercase form,
 * mapped to the command. Exact lookup avoids Unicode case mapping (e.g.
 * "ſ".toUpperCase() === "S").
 */
const MENU_KEY_LOOKUP: ReadonlyMap<string, MenuKey> = new Map(
  MENU_KEYS.flatMap((k): [string, MenuKey][] => [
    [k, k],
    [k.toLowerCase(), k],
  ]),
);

export interface InitialStateInput {
  sheet: Sheet;
  message: string;
  crtEnabled: boolean;
}

/**
 * Startup state plus the initial `recalc` effect (11.1, 11.2). The worker
 * keeps a request that arrives before loading finishes, so the runner can post
 * it immediately.
 */
export function createInitialState(input: InitialStateInput): ReducerOutput {
  const base: UiState = {
    sheet: input.sheet,
    cursor: 'A1',
    mode: 'READY',
    recalcInFlight: false,
    editText: '',
    menu: null,
    helpOpen: false,
    results: {},
    message: input.message,
    crtEnabled: input.crtEnabled,
    latestRequestId: 0,
    viewport: { ...DEFAULT_VIEWPORT },
    dates: [],
    tickers: [],
    loadFailure: null,
  };
  return withRecalc(base, []);
}

/**
 * Append a `recalc` effect for every non-empty cell, stamped with the next
 * request id. Results for cells that are no longer in the sheet are dropped so
 * an emptied cell shows nothing. After a load failure no response can arrive,
 * so `recalcInFlight` stays false and the failure stays visible.
 */
function withRecalc(state: UiState, effects: Effect[]): ReducerOutput {
  const requestId = state.latestRequestId + 1;
  const cells = nonEmptyCells(state.sheet);
  const live = new Set(cells.map((c) => c.cell));
  const results: Record<string, CellResult> = {};
  for (const addr of Object.keys(state.results)) {
    if (live.has(addr)) results[addr] = state.results[addr];
  }
  return {
    state: {
      ...state,
      results,
      latestRequestId: requestId,
      recalcInFlight: state.loadFailure === null,
    },
    effects: [...effects, { type: 'recalc', requestId, cells }],
  };
}

function none(state: UiState): ReducerOutput {
  return { state, effects: [] };
}

function toReady(state: UiState): UiState {
  return { ...state, mode: 'READY', menu: null, editText: '' };
}

/** Copy of `sheet` with `address` removed. */
function withoutCell(sheet: Sheet, address: string): Sheet {
  const out: Sheet = { ...sheet };
  delete out[address];
  return out;
}

function reduceReady(state: UiState, key: string): ReducerOutput {
  const direction = ARROW_DIRECTIONS[key];
  if (direction !== undefined) {
    const cursor = moveCursor(state.cursor, direction);
    return none({ ...state, cursor, viewport: scrollViewport(state.viewport, cursor) });
  }
  if (key === 'Enter') {
    const formula = state.sheet[state.cursor]?.formula ?? '';
    return none({ ...state, mode: 'ENTRY', editText: formula });
  }
  if (key === '/') {
    return none({ ...state, mode: 'MENU', menu: { stage: 'root' }, message: MENU_PROMPT });
  }
  if (isPrintable(key)) {
    return none({ ...state, mode: 'ENTRY', editText: key });
  }
  return none(state);
}

function reduceEntry(state: UiState, key: string): ReducerOutput {
  switch (key) {
    case 'Enter': {
      const text = state.editText;
      const existing = state.sheet[state.cursor];
      const sheet = isEmptyFormula(text)
        ? withoutCell(state.sheet, state.cursor)
        : { ...state.sheet, [state.cursor]: { formula: text, note: existing?.note ?? '' } };
      return withRecalc({ ...toReady(state), sheet }, []);
    }
    case 'Escape':
      return none(toReady(state));
    case 'Backspace':
      return none({ ...state, editText: Array.from(state.editText).slice(0, -1).join('') });
    default:
      if (isPrintable(key)) return none({ ...state, editText: state.editText + key });
      return none(state);
  }
}

function reduceMenuRoot(state: UiState, key: string): ReducerOutput {
  if (key === 'Escape') return none({ ...toReady(state), message: '' });
  const command = MENU_KEY_LOOKUP.get(key);
  if (command === undefined) {
    return none({ ...state, message: unknownCommandMessage(key) });
  }
  const ready = { ...toReady(state), message: '' };
  switch (command) {
    case 'B':
      return withRecalc({ ...ready, sheet: withoutCell(state.sheet, state.cursor) }, []);
    case 'C':
      return none({ ...state, menu: { stage: 'confirmClear' }, message: CLEAR_PROMPT });
    case 'S':
      return { state: ready, effects: [{ type: 'save', sheet: state.sheet }] };
    case 'L':
      return { state: ready, effects: [{ type: 'load' }] };
    case 'T': {
      const enabled = !state.crtEnabled;
      return { state: { ...ready, crtEnabled: enabled }, effects: [{ type: 'persistCrt', enabled }] };
    }
    case '?':
      return none({ ...ready, helpOpen: true });
  }
}

function reduceConfirmClear(state: UiState, key: string): ReducerOutput {
  if (key === 'Y' || key === 'y') {
    return withRecalc({ ...toReady(state), sheet: {}, message: SHEET_CLEARED_MESSAGE }, []);
  }
  // N, Escape, or any other key cancels with the sheet unchanged (7.5).
  return none({ ...toReady(state), message: '' });
}

function reduceKey(state: UiState, key: string): ReducerOutput {
  if (state.helpOpen) {
    // The help view is modal: only Escape (close) is handled (7.10).
    return key === 'Escape' ? none({ ...state, helpOpen: false }) : none(state);
  }
  switch (state.mode) {
    case 'READY':
    case 'WAIT': // never stored, but treat it as READY if it ever is
      return reduceReady(state, key);
    case 'ENTRY':
      return reduceEntry(state, key);
    case 'MENU':
      return state.menu?.stage === 'confirmClear'
        ? reduceConfirmClear(state, key)
        : reduceMenuRoot(state, key);
  }
}

export function uiReducer(state: UiState, action: UiAction): ReducerOutput {
  switch (action.type) {
    case 'key':
      return reduceKey(state, action.key);
    case 'responseReceived':
      if (action.response.requestId !== state.latestRequestId) return none(state);
      return none({ ...state, results: action.response.results, recalcInFlight: false });
    case 'loadComplete':
      return none({ ...state, dates: action.dates, tickers: action.tickers });
    case 'loadError':
      return none({
        ...state,
        loadFailure: action.reason,
        recalcInFlight: false,
        message: loadErrorMessage(action.reason),
      });
    case 'sheetLoaded':
      if (action.sheet === null) return none({ ...state, message: NO_SAVED_SHEET_MESSAGE });
      return withRecalc({ ...state, sheet: action.sheet, message: SAVED_SHEET_MESSAGE }, []);
    case 'saveResult':
      return none({ ...state, message: action.ok ? SHEET_SAVED_MESSAGE : action.message });
    case 'storageError':
      return none({ ...state, message: action.message });
    case 'crtPrefLoaded':
      return none({ ...state, crtEnabled: action.enabled });
  }
}
