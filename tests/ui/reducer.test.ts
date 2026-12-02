import { describe, it, expect } from 'vitest';
import {
  uiReducer,
  createInitialState,
  MENU_PROMPT,
  CLEAR_PROMPT,
  SHEET_CLEARED_MESSAGE,
  SHEET_SAVED_MESSAGE,
  NO_SAVED_SHEET_MESSAGE,
  unknownCommandMessage,
  loadErrorMessage,
  normalizeInsertedText,
  routeKeyDown,
  type KeyDownInput,
  type UiState,
  type UiAction,
  type Effect,
  type ReducerOutput,
} from '../../src/ui/reducer';
import { SAVED_SHEET_MESSAGE, DEFAULT_VIEWPORT, type Sheet } from '../../src/ui/model';
import { displayMode } from '../../src/ui/format';
import type { CellResult, RecalcResponse } from '../../src/engine/protocol';

const SHEET: Sheet = {
  A1: { formula: 'close', note: 'price' },
  B2: { formula: 'XRANK(CHANGE(close, 5))', note: '' },
};

const OK: CellResult = {
  ok: true,
  sharpe: 1.25,
  annualReturn: 0.1,
  turnover: 0.5,
  maxDrawdown: -0.2,
  pnl: [0.01, -0.02],
};

/** Initial state for `sheet`, with the startup recalc answered so it is not in flight. */
function ready(sheet: Sheet = SHEET, overrides: Partial<UiState> = {}): UiState {
  const init = createInitialState({ sheet, message: 'hello', crtEnabled: false });
  const answered = uiReducer(init.state, {
    type: 'responseReceived',
    response: { kind: 'recalcResult', requestId: init.state.latestRequestId, results: {} },
  }).state;
  return { ...answered, ...overrides };
}

function key(k: string): UiAction {
  return { type: 'key', key: k };
}

/** Apply actions in order; returns the final state and all effects emitted. */
function run(state: UiState, actions: UiAction[]): ReducerOutput {
  let s = state;
  const effects: Effect[] = [];
  for (const a of actions) {
    const out = uiReducer(s, a);
    s = out.state;
    effects.push(...out.effects);
  }
  return { state: s, effects };
}

function keys(state: UiState, ks: string[]): ReducerOutput {
  return run(state, ks.map(key));
}

function response(requestId: number, results: Record<string, CellResult>): UiAction {
  const r: RecalcResponse = { kind: 'recalcResult', requestId, results };
  return { type: 'responseReceived', response: r };
}

function onlyRecalc(effects: Effect[]): Extract<Effect, { type: 'recalc' }> {
  expect(effects).toHaveLength(1);
  const e = effects[0];
  if (e.type !== 'recalc') throw new Error(`expected recalc effect, got ${e.type}`);
  return e;
}

describe('createInitialState', () => {
  it('starts READY at A1 with the default viewport and emits recalc id 1', () => {
    const { state, effects } = createInitialState({ sheet: SHEET, message: 'hi', crtEnabled: true });
    expect(state.mode).toBe('READY');
    expect(state.cursor).toBe('A1');
    expect(state.viewport).toEqual(DEFAULT_VIEWPORT);
    expect(state.message).toBe('hi');
    expect(state.crtEnabled).toBe(true);
    expect(state.latestRequestId).toBe(1);
    expect(state.recalcInFlight).toBe(true);
    expect(state.menu).toBeNull();
    expect(state.helpOpen).toBe(false);
    const e = onlyRecalc(effects);
    expect(e.requestId).toBe(1);
    expect(e.cells).toEqual([
      { cell: 'A1', formula: 'close' },
      { cell: 'B2', formula: 'XRANK(CHANGE(close, 5))' },
    ]);
  });
});

describe('navigation (5.3, 5.4)', () => {
  it('moves one cell for each arrow key', () => {
    const s = ready(SHEET, { cursor: 'C5' });
    expect(uiReducer(s, key('ArrowUp')).state.cursor).toBe('C4');
    expect(uiReducer(s, key('ArrowDown')).state.cursor).toBe('C6');
    expect(uiReducer(s, key('ArrowLeft')).state.cursor).toBe('B5');
    expect(uiReducer(s, key('ArrowRight')).state.cursor).toBe('D5');
    expect(uiReducer(s, key('ArrowRight')).effects).toEqual([]);
    expect(uiReducer(s, key('ArrowRight')).state.mode).toBe('READY');
  });

  it('clamps at A1 and Z99', () => {
    const a1 = ready();
    expect(uiReducer(a1, key('ArrowUp')).state.cursor).toBe('A1');
    expect(uiReducer(a1, key('ArrowLeft')).state.cursor).toBe('A1');
    const z99 = ready(SHEET, { cursor: 'Z99', viewport: { col0: 18, row0: 79, cols: 8, rows: 20 } });
    expect(uiReducer(z99, key('ArrowDown')).state.cursor).toBe('Z99');
    expect(uiReducer(z99, key('ArrowRight')).state.cursor).toBe('Z99');
  });

  it('scrolls the viewport when the cursor leaves it', () => {
    const right = ready(SHEET, { cursor: 'H1' });
    expect(uiReducer(right, key('ArrowRight')).state.viewport).toEqual({ col0: 1, row0: 0, cols: 8, rows: 20 });
    const down = ready(SHEET, { cursor: 'A20' });
    expect(uiReducer(down, key('ArrowDown')).state.viewport).toEqual({ col0: 0, row0: 1, cols: 8, rows: 20 });
    const back = ready(SHEET, { cursor: 'B2', viewport: { col0: 1, row0: 1, cols: 8, rows: 20 } });
    const s1 = uiReducer(back, key('ArrowLeft')).state;
    expect(s1.viewport.col0).toBe(0);
    expect(uiReducer(s1, key('ArrowUp')).state.viewport.row0).toBe(0);
  });

  it('keeps the viewport when the cursor stays visible', () => {
    const s = ready(SHEET, { cursor: 'C5' });
    expect(uiReducer(s, key('ArrowRight')).state.viewport).toEqual(DEFAULT_VIEWPORT);
  });
});

describe('formula entry (6.1–6.6)', () => {
  it('Enter opens ENTRY with the cursor cell formula', () => {
    const s = uiReducer(ready(), key('Enter')).state;
    expect(s.mode).toBe('ENTRY');
    expect(s.editText).toBe('close');
  });

  it('Enter on an empty cell opens ENTRY with an empty edit line', () => {
    const s = uiReducer(ready(SHEET, { cursor: 'D4' }), key('Enter')).state;
    expect(s.mode).toBe('ENTRY');
    expect(s.editText).toBe('');
  });

  it('a printable key opens ENTRY with that character', () => {
    const { state, effects } = uiReducer(ready(), key('x'));
    expect(state.mode).toBe('ENTRY');
    expect(state.editText).toBe('x');
    expect(effects).toEqual([]);
  });

  it('non-printable keys in READY do nothing', () => {
    const s = ready();
    expect(uiReducer(s, key('Shift')).state).toEqual(s);
    expect(uiReducer(s, key('Backspace')).state).toEqual(s);
  });

  it('typing appends and Backspace removes the last character', () => {
    const { state } = keys(ready(SHEET, { cursor: 'C1' }), ['a', 'b', 'c', 'Backspace']);
    expect(state.mode).toBe('ENTRY');
    expect(state.editText).toBe('ab');
    expect(keys(state, ['Backspace', 'Backspace', 'Backspace']).state.editText).toBe('');
  });

  it('Enter commits the formula, returns to READY, and emits recalc with the next id', () => {
    const s0 = ready(SHEET, { cursor: 'C3' });
    const { state, effects } = keys(s0, ['l', 'o', 'w', 'Enter']);
    expect(state.mode).toBe('READY');
    expect(state.editText).toBe('');
    expect(state.sheet.C3).toEqual({ formula: 'low', note: '' });
    expect(state.latestRequestId).toBe(s0.latestRequestId + 1);
    expect(state.recalcInFlight).toBe(true);
    const e = onlyRecalc(effects);
    expect(e.requestId).toBe(state.latestRequestId);
    expect(e.cells).toEqual([
      { cell: 'A1', formula: 'close' },
      { cell: 'B2', formula: 'XRANK(CHANGE(close, 5))' },
      { cell: 'C3', formula: 'low' },
    ]);
  });

  it('committing over an existing cell keeps its note', () => {
    const { state } = keys(ready(), ['Enter', 'Backspace', 'Backspace', 'Backspace', 'Backspace', 'Backspace', 'o', 'p', 'e', 'n', 'Enter']);
    expect(state.sheet.A1).toEqual({ formula: 'open', note: 'price' });
  });

  it('committing a quoted string stores it verbatim (6.6)', () => {
    const { state, effects } = keys(ready(SHEET, { cursor: 'C1' }), ['"', 'h', 'i', 'Enter']);
    expect(state.sheet.C1.formula).toBe('"hi');
    expect(onlyRecalc(effects).cells).toContainEqual({ cell: 'C1', formula: '"hi' });
  });

  it('committing an empty or whitespace-only line removes the cell (6.5)', () => {
    const cleared = keys(ready(), ['Enter', ...Array<string>(5).fill('Backspace'), 'Enter']);
    expect(cleared.state.sheet.A1).toBeUndefined();
    expect(onlyRecalc(cleared.effects).cells).toEqual([{ cell: 'B2', formula: 'XRANK(CHANGE(close, 5))' }]);

    const spaces = keys(ready(SHEET, { cursor: 'B2' }), ['Enter', ...Array<string>(23).fill('Backspace'), ' ', ' ', 'Enter']);
    expect(spaces.state.sheet.B2).toBeUndefined();
  });

  it('committing drops results for cells no longer in the sheet', () => {
    const s0 = ready(SHEET, { results: { A1: OK, B2: OK } });
    const { state } = keys(s0, ['Enter', ...Array<string>(5).fill('Backspace'), 'Enter']);
    expect(state.results).toEqual({ B2: OK });
  });

  it('Escape discards the edit and leaves the formula unchanged (6.4)', () => {
    const s0 = ready();
    const { state, effects } = keys(s0, ['Enter', 'x', 'Escape']);
    expect(state.mode).toBe('READY');
    expect(state.editText).toBe('');
    expect(state.sheet).toEqual(SHEET);
    expect(state.latestRequestId).toBe(s0.latestRequestId);
    expect(effects).toEqual([]);
  });
});

describe('command menu (7.1–7.11, 10.2)', () => {
  it('/ opens MENU listing B C S L T ?', () => {
    const { state, effects } = uiReducer(ready(), key('/'));
    expect(state.mode).toBe('MENU');
    expect(state.menu).toEqual({ stage: 'root' });
    expect(state.message).toBe(MENU_PROMPT);
    expect(MENU_PROMPT).toContain('B C S L T ?');
    expect(effects).toEqual([]);
  });

  it('Escape leaves the menu with the sheet unchanged (7.2)', () => {
    const { state, effects } = keys(ready(), ['/', 'Escape']);
    expect(state.mode).toBe('READY');
    expect(state.menu).toBeNull();
    expect(state.sheet).toEqual(SHEET);
    expect(effects).toEqual([]);
  });

  it('/B blanks the cursor cell (formula and note) and emits recalc (7.3)', () => {
    const s0 = ready();
    const { state, effects } = keys(s0, ['/', 'B']);
    expect(state.mode).toBe('READY');
    expect(state.sheet.A1).toBeUndefined();
    expect(state.sheet.B2).toEqual(SHEET.B2);
    const e = onlyRecalc(effects);
    expect(e.requestId).toBe(s0.latestRequestId + 1);
    expect(state.latestRequestId).toBe(e.requestId);
    expect(e.cells).toEqual([{ cell: 'B2', formula: 'XRANK(CHANGE(close, 5))' }]);
  });

  it('menu keys are case-insensitive', () => {
    expect(keys(ready(), ['/', 'b']).state.sheet.A1).toBeUndefined();
  });

  it('/C prompts for Y/N (7.4)', () => {
    const { state, effects } = keys(ready(), ['/', 'C']);
    expect(state.mode).toBe('MENU');
    expect(state.menu).toEqual({ stage: 'confirmClear' });
    expect(state.message).toBe(CLEAR_PROMPT);
    expect(effects).toEqual([]);
  });

  it('/C then Y clears every cell and emits recalc (7.5)', () => {
    const s0 = ready();
    const { state, effects } = keys(s0, ['/', 'C', 'Y']);
    expect(state.mode).toBe('READY');
    expect(state.menu).toBeNull();
    expect(state.sheet).toEqual({});
    expect(state.message).toBe(SHEET_CLEARED_MESSAGE);
    const e = onlyRecalc(effects);
    expect(e.requestId).toBe(s0.latestRequestId + 1);
    expect(e.cells).toEqual([]);
  });

  it('/C then N or Escape leaves the sheet unchanged (7.5)', () => {
    for (const answer of ['N', 'Escape']) {
      const { state, effects } = keys(ready(), ['/', 'C', answer]);
      expect(state.mode).toBe('READY');
      expect(state.menu).toBeNull();
      expect(state.sheet).toEqual(SHEET);
      expect(effects).toEqual([]);
    }
  });

  it('/S emits save with the current sheet and returns to READY (7.6)', () => {
    const { state, effects } = keys(ready(), ['/', 'S']);
    expect(state.mode).toBe('READY');
    expect(effects).toEqual([{ type: 'save', sheet: SHEET }]);
  });

  it('saveResult shows a confirmation or the storage error, sheet unchanged (7.6, 7.7)', () => {
    const s0 = ready();
    const okState = uiReducer(s0, { type: 'saveResult', ok: true, message: '' }).state;
    expect(okState.message).toBe(SHEET_SAVED_MESSAGE);
    const fail = uiReducer(s0, { type: 'saveResult', ok: false, message: 'QuotaExceededError' });
    expect(fail.state.message).toBe('QuotaExceededError');
    expect(fail.state.sheet).toEqual(SHEET);
    expect(fail.effects).toEqual([]);
  });

  it('/L emits load and returns to READY (7.8)', () => {
    const { state, effects } = keys(ready(), ['/', 'L']);
    expect(state.mode).toBe('READY');
    expect(effects).toEqual([{ type: 'load' }]);
  });

  it('sheetLoaded(sheet) replaces the sheet and emits recalc (7.8)', () => {
    const saved: Sheet = { C7: { formula: 'volume', note: 'v' } };
    const s0 = ready();
    const { state, effects } = uiReducer(s0, { type: 'sheetLoaded', sheet: saved });
    expect(state.sheet).toEqual(saved);
    expect(state.message).toBe(SAVED_SHEET_MESSAGE);
    expect(state.recalcInFlight).toBe(true);
    const e = onlyRecalc(effects);
    expect(e.requestId).toBe(s0.latestRequestId + 1);
    expect(e.cells).toEqual([{ cell: 'C7', formula: 'volume' }]);
  });

  it('sheetLoaded(null) shows "no saved sheet" and keeps the sheet (7.9)', () => {
    const { state, effects } = uiReducer(ready(), { type: 'sheetLoaded', sheet: null });
    expect(state.message).toBe(NO_SAVED_SHEET_MESSAGE);
    expect(state.sheet).toEqual(SHEET);
    expect(effects).toEqual([]);
  });

  it('storageError shows the message and keeps the sheet', () => {
    const { state, effects } = uiReducer(ready(), { type: 'storageError', message: 'SecurityError: denied' });
    expect(state.message).toBe('SecurityError: denied');
    expect(state.sheet).toEqual(SHEET);
    expect(effects).toEqual([]);
  });

  it('/? opens help, other keys are ignored, Escape closes it (7.10)', () => {
    const opened = keys(ready(), ['/', '?']).state;
    expect(opened.helpOpen).toBe(true);
    expect(opened.mode).toBe('READY');
    const ignored = keys(opened, ['ArrowDown', 'x', 'Enter']);
    expect(ignored.state).toEqual(opened);
    expect(ignored.effects).toEqual([]);
    const closed = uiReducer(opened, key('Escape')).state;
    expect(closed.helpOpen).toBe(false);
    expect(closed.mode).toBe('READY');
  });

  it('/T toggles CRT and emits persistCrt (10.2)', () => {
    const on = keys(ready(), ['/', 'T']);
    expect(on.state.crtEnabled).toBe(true);
    expect(on.state.mode).toBe('READY');
    expect(on.effects).toEqual([{ type: 'persistCrt', enabled: true }]);
    const off = keys(on.state, ['/', 'T']);
    expect(off.state.crtEnabled).toBe(false);
    expect(off.effects).toEqual([{ type: 'persistCrt', enabled: false }]);
  });

  it('crtPrefLoaded sets crtEnabled without effects', () => {
    const { state, effects } = uiReducer(ready(), { type: 'crtPrefLoaded', enabled: true });
    expect(state.crtEnabled).toBe(true);
    expect(effects).toEqual([]);
  });

  it('an unknown key stays in MENU and re-lists the valid keys (7.11)', () => {
    const { state, effects } = keys(ready(), ['/', 'Q']);
    expect(state.mode).toBe('MENU');
    expect(state.menu).toEqual({ stage: 'root' });
    expect(state.message).toBe(unknownCommandMessage('Q'));
    expect(state.message).toContain('B C S L T ?');
    expect(state.sheet).toEqual(SHEET);
    expect(effects).toEqual([]);
    // Still in the menu: a valid key now works.
    expect(uiReducer(state, key('B')).state.sheet.A1).toBeUndefined();
  });
});

describe('worker messages (4.2, 4.11, 5.8)', () => {
  it('applies a matching response and clears recalcInFlight', () => {
    const init = createInitialState({ sheet: SHEET, message: '', crtEnabled: false }).state;
    const s = uiReducer(init, response(1, { A1: OK })).state;
    expect(s.results).toEqual({ A1: OK });
    expect(s.recalcInFlight).toBe(false);
  });

  it('discards a stale response', () => {
    const s0 = ready(SHEET, { cursor: 'C1' });
    const first = keys(s0, ['x', 'Enter']);
    const second = keys(first.state, ['ArrowDown', 'y', 'Enter']);
    const idOld = onlyRecalc(first.effects).requestId;
    const idNew = second.state.latestRequestId;
    expect(idNew).toBe(idOld + 1);

    const stale = uiReducer(second.state, response(idOld, { C1: OK }));
    expect(stale.state).toEqual(second.state);
    expect(stale.state.recalcInFlight).toBe(true);

    const fresh = uiReducer(stale.state, response(idNew, { C2: OK }));
    expect(fresh.state.results).toEqual({ C2: OK });
    expect(fresh.state.recalcInFlight).toBe(false);
  });

  it('every recalc effect carries the new latestRequestId', () => {
    let s = ready(SHEET, { cursor: 'C1' });
    const seen: number[] = [];
    for (const action of [key('x'), key('Enter'), key('/'), key('B'), key('/'), key('C'), key('Y')]) {
      const out = uiReducer(s, action);
      for (const e of out.effects) {
        if (e.type === 'recalc') {
          expect(e.requestId).toBe(s.latestRequestId + 1);
          expect(out.state.latestRequestId).toBe(e.requestId);
          seen.push(e.requestId);
        }
      }
      s = out.state;
    }
    expect(seen).toEqual([2, 3, 4]);
  });

  it('loadComplete stores dates and tickers', () => {
    const { state, effects } = uiReducer(ready(), {
      type: 'loadComplete',
      dates: ['2020-01-02', '2020-01-03'],
      tickers: ['AAPL', 'MSFT'],
    });
    expect(state.dates).toEqual(['2020-01-02', '2020-01-03']);
    expect(state.tickers).toEqual(['AAPL', 'MSFT']);
    expect(effects).toEqual([]);
  });

  it('loadError shows the reason and ends WAIT (4.2)', () => {
    const init = createInitialState({ sheet: SHEET, message: '', crtEnabled: false }).state;
    expect(displayMode(init.mode, init.recalcInFlight)).toBe('WAIT');
    const s = uiReducer(init, { type: 'loadError', reason: 'HTTP 404' }).state;
    expect(s.recalcInFlight).toBe(false);
    expect(s.message).toBe(loadErrorMessage('HTTP 404'));
    expect(s.message).toContain('HTTP 404');
    expect(s.loadFailure).toBe('HTTP 404');
    expect(displayMode(s.mode, s.recalcInFlight)).toBe('READY');
  });

  it('after a load failure, later recalcs do not re-enter WAIT', () => {
    const failed = uiReducer(ready(SHEET, { cursor: 'C1' }), { type: 'loadError', reason: 'bad json' }).state;
    const { state, effects } = keys(failed, ['x', 'Enter']);
    expect(onlyRecalc(effects).requestId).toBe(failed.latestRequestId + 1);
    expect(state.recalcInFlight).toBe(false);
    expect(displayMode(state.mode, state.recalcInFlight)).toBe('READY');
  });

  it('arrow navigation still works while a recalc is in flight (5.8)', () => {
    const waiting = keys(ready(SHEET, { cursor: 'C1' }), ['x', 'Enter']).state;
    expect(displayMode(waiting.mode, waiting.recalcInFlight)).toBe('WAIT');
    const { state, effects } = keys(waiting, ['ArrowDown', 'ArrowRight']);
    expect(state.cursor).toBe('D2');
    expect(state.recalcInFlight).toBe(true);
    expect(displayMode(state.mode, state.recalcInFlight)).toBe('WAIT');
    expect(effects).toEqual([]);
  });
});

describe('click to select (5.9–5.11)', () => {
  function select(address: string): UiAction {
    return { type: 'select', address };
  }

  it('READY: moves the cursor to the clicked cell, scrolls, and emits nothing', () => {
    const s = ready();
    const { state, effects } = uiReducer(s, select('M30'));
    expect(state.cursor).toBe('M30');
    expect(state.viewport).toEqual({ col0: 5, row0: 10, cols: 8, rows: 20 });
    expect(effects).toEqual([]);
    expect(state.mode).toBe('READY');
    expect({ ...state, cursor: s.cursor, viewport: s.viewport }).toEqual(s);
  });

  it('READY: a visible cell keeps the viewport', () => {
    const { state } = uiReducer(ready(), select('C5'));
    expect(state.cursor).toBe('C5');
    expect(state.viewport).toEqual(DEFAULT_VIEWPORT);
  });

  it('READY with a recalc in flight (WAIT) also moves, keeping the request outstanding', () => {
    const s = createInitialState({ sheet: SHEET, message: '', crtEnabled: false }).state;
    expect(displayMode(s.mode, s.recalcInFlight)).toBe('WAIT');
    const { state, effects } = uiReducer(s, select('B2'));
    expect(state.cursor).toBe('B2');
    expect(state.recalcInFlight).toBe(true);
    expect(state.latestRequestId).toBe(s.latestRequestId);
    expect(effects).toEqual([]);
  });

  it.each(['a1', 'AA1', 'A100', 'A0', 'A01', ''])('invalid address %j is a no-op', (addr) => {
    const s = ready(SHEET, { cursor: 'C3' });
    const out = uiReducer(s, select(addr));
    expect(out.state).toBe(s);
    expect(out.effects).toEqual([]);
  });

  it('ENTRY: unchanged, so the typed text is kept', () => {
    const s = keys(ready(), ['x', 'y']).state;
    expect(s.mode).toBe('ENTRY');
    const out = uiReducer(s, select('D4'));
    expect(out.state).toBe(s);
    expect(out.state.editText).toBe('xy');
    expect(out.effects).toEqual([]);
  });

  it('MENU root: unchanged', () => {
    const s = keys(ready(), ['/']).state;
    expect(s.menu).toEqual({ stage: 'root' });
    const out = uiReducer(s, select('D4'));
    expect(out.state).toBe(s);
    expect(out.effects).toEqual([]);
  });

  it('MENU confirmClear: unchanged', () => {
    const s = keys(ready(), ['/', 'C']).state;
    expect(s.menu).toEqual({ stage: 'confirmClear' });
    const out = uiReducer(s, select('D4'));
    expect(out.state).toBe(s);
    expect(out.effects).toEqual([]);
  });

  it('help open: unchanged', () => {
    const s = keys(ready(), ['/', '?']).state;
    expect(s.helpOpen).toBe(true);
    const out = uiReducer(s, select('D4'));
    expect(out.state).toBe(s);
    expect(out.effects).toEqual([]);
  });
});

describe('normalizeInsertedText (6.9–6.11)', () => {
  it.each([
    ['a\r\nb', 'a b'],
    ['a\nb', 'a b'],
    ['a\rb', 'a b'],
    ['a\tb', 'a b'],
    ['a\u0007b', 'ab'],
    ['a\u007fb\u0085c\u009fd', 'abcd'],
    ['\n', ' '],
    ['\r\n\r\n', '  '],
    ['a  b', 'a  b'],
    ['\u0000', ''],
    ['', ''],
    ['é\u{1F47B}', 'é\u{1F47B}'],
  ])('%j -> %j', (input, expected) => {
    expect(normalizeInsertedText(input)).toBe(expected);
  });
});

describe('insertText (6.9–6.11)', () => {
  function insert(text: string): UiAction {
    return { type: 'insertText', text };
  }

  it('READY: opens ENTRY with the normalised text, replacing the cursor formula', () => {
    const s = ready();
    expect(s.sheet[s.cursor]?.formula).toBe('close');
    const { state, effects } = uiReducer(s, insert('XRANK(\r\nclose)'));
    expect(state.mode).toBe('ENTRY');
    expect(state.editText).toBe('XRANK( close)');
    expect(state.sheet).toBe(s.sheet);
    expect(effects).toEqual([]);
  });

  it("READY: '/B' opens ENTRY, not the menu", () => {
    const { state, effects } = uiReducer(ready(), insert('/B'));
    expect(state.mode).toBe('ENTRY');
    expect(state.menu).toBeNull();
    expect(state.editText).toBe('/B');
    expect(effects).toEqual([]);
  });

  it('READY with a recalc in flight (WAIT) also opens ENTRY', () => {
    const s = createInitialState({ sheet: SHEET, message: '', crtEnabled: false }).state;
    expect(s.recalcInFlight).toBe(true);
    const { state } = uiReducer(s, insert('abc'));
    expect(state.mode).toBe('ENTRY');
    expect(state.editText).toBe('abc');
  });

  it('ENTRY: appends the normalised text', () => {
    const s = keys(ready(), ['x']).state;
    const { state, effects } = uiReducer(s, insert('\tyz'));
    expect(state.mode).toBe('ENTRY');
    expect(state.editText).toBe('x yz');
    expect(effects).toEqual([]);
  });

  it.each(['\u0000', '', '\u0007\u001b'])('empty normalised text %j leaves the state unchanged', (text) => {
    for (const s of [ready(), keys(ready(), ['x']).state]) {
      const out = uiReducer(s, insert(text));
      expect(out.state).toBe(s);
      expect(out.effects).toEqual([]);
    }
  });

  it('MENU root and confirmClear: unchanged', () => {
    for (const s of [keys(ready(), ['/']).state, keys(ready(), ['/', 'C']).state]) {
      const out = uiReducer(s, insert('abc'));
      expect(out.state).toBe(s);
      expect(out.effects).toEqual([]);
    }
  });

  it('help open: unchanged', () => {
    const s = keys(ready(), ['/', '?']).state;
    expect(s.helpOpen).toBe(true);
    const out = uiReducer(s, insert('abc'));
    expect(out.state).toBe(s);
    expect(out.effects).toEqual([]);
  });
});

describe('routeKeyDown (6.8, 6.12, 6.13)', () => {
  function down(k: string, mods: Partial<Omit<KeyDownInput, 'key'>> = {}): KeyDownInput {
    return { key: k, ctrlKey: false, metaKey: false, altKey: false, altGraph: false, isComposing: false, ...mods };
  }

  it('Ctrl+V and Meta+V are ignored (the browser then fires paste)', () => {
    expect(routeKeyDown(down('v', { ctrlKey: true }))).toEqual({ kind: 'ignore' });
    expect(routeKeyDown(down('V', { ctrlKey: true }))).toEqual({ kind: 'ignore' });
    expect(routeKeyDown(down('v', { metaKey: true }))).toEqual({ kind: 'ignore' });
  });

  it('Alt and Ctrl combos without AltGraph are ignored, including named keys', () => {
    expect(routeKeyDown(down('a', { altKey: true }))).toEqual({ kind: 'ignore' });
    expect(routeKeyDown(down('Enter', { ctrlKey: true }))).toEqual({ kind: 'ignore' });
    expect(routeKeyDown(down('ArrowUp', { altKey: true }))).toEqual({ kind: 'ignore' });
  });

  it('an AltGraph character (reported as Ctrl+Alt) is a key; Meta still wins', () => {
    expect(routeKeyDown(down('@', { ctrlKey: true, altKey: true, altGraph: true }))).toEqual({ kind: 'key', key: '@' });
    expect(routeKeyDown(down('€', { altGraph: true }))).toEqual({ kind: 'key', key: '€' });
    expect(routeKeyDown(down('@', { metaKey: true, altGraph: true }))).toEqual({ kind: 'ignore' });
  });

  it.each(['Process', 'Unidentified', 'Dead'])('%s is ignored', (k) => {
    expect(routeKeyDown(down(k))).toEqual({ kind: 'ignore' });
  });

  it('keys during composition are ignored', () => {
    expect(routeKeyDown(down('a', { isComposing: true }))).toEqual({ kind: 'ignore' });
    expect(routeKeyDown(down('Enter', { isComposing: true }))).toEqual({ kind: 'ignore' });
  });

  it("single code points ('é', astral) are keys", () => {
    expect(routeKeyDown(down('é'))).toEqual({ kind: 'key', key: 'é' });
    expect(routeKeyDown(down('\u{1F47B}'))).toEqual({ kind: 'key', key: '\u{1F47B}' });
    expect(routeKeyDown(down('a'))).toEqual({ kind: 'key', key: 'a' });
  });

  it("a multi-code-point non-ASCII key ('e\\u0301') is text", () => {
    expect(routeKeyDown(down('e\u0301'))).toEqual({ kind: 'text', text: 'e\u0301' });
    expect(routeKeyDown(down('日本'))).toEqual({ kind: 'text', text: '日本' });
  });

  it.each(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape', 'Backspace'])('%s is a key', (k) => {
    expect(routeKeyDown(down(k))).toEqual({ kind: 'key', key: k });
  });

  it.each(['Shift', 'Tab', 'F5', 'Home', 'Control', 'constructor'])('%s is ignored', (k) => {
    expect(routeKeyDown(down(k))).toEqual({ kind: 'ignore' });
  });
});

describe('firstResultReceived and the Loading_Message (8.6, 8.7)', () => {
  /** The `loading` prop App passes to BacktestPanel. */
  const loading = (s: UiState): boolean => !s.firstResultReceived && s.loadFailure === null;
  const init = (): UiState => createInitialState({ sheet: SHEET, message: '', crtEnabled: false }).state;

  it('is false initially and after loadComplete, so the Loading_Message shows', () => {
    const s0 = init();
    expect(s0.firstResultReceived).toBe(false);
    expect(loading(s0)).toBe(true);
    const s1 = uiReducer(s0, { type: 'loadComplete', dates: ['2020-01-02'], tickers: ['AAPL'] }).state;
    expect(s1.firstResultReceived).toBe(false);
    expect(loading(s1)).toBe(true);
  });

  it('a stale response keeps it false; the matching one sets it true', () => {
    // Commit a formula before the startup recalc (id 1) is answered: id 2 is now latest.
    const { state: s } = keys(init(), ['x', 'Enter']);
    expect(s.latestRequestId).toBe(2);

    const stale = uiReducer(s, response(1, { A1: OK })).state;
    expect(stale.firstResultReceived).toBe(false);
    expect(loading(stale)).toBe(true);

    const fresh = uiReducer(stale, response(2, {})).state;
    expect(fresh.firstResultReceived).toBe(true);
    expect(loading(fresh)).toBe(false);
  });

  it('a later recalc keeps it true, so the Loading_Message never returns', () => {
    const answered = uiReducer(init(), response(1, {})).state;
    expect(answered.firstResultReceived).toBe(true);
    const { state } = keys({ ...answered, cursor: 'C1' }, ['x', 'Enter']);
    expect(state.recalcInFlight).toBe(true);
    expect(state.firstResultReceived).toBe(true);
    expect(loading(state)).toBe(false);
    // A stale answer to the earlier request does not reset it either.
    expect(uiReducer(state, response(1, {})).state.firstResultReceived).toBe(true);
  });

  it('loadError ends loading without setting the flag', () => {
    const s = uiReducer(init(), { type: 'loadError', reason: 'HTTP 404' }).state;
    expect(s.firstResultReceived).toBe(false);
    expect(loading(s)).toBe(false);
  });
});
