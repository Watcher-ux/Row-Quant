/**
 * Property-based tests for the Workbench UI reducer (src/ui/reducer.ts) using fast-check.
 *
 * The generators at the top of this file are shared by every reducer property
 * (Properties 10-18, 22-25): addresses, sheets, keys, actions, and reachable
 * UiStates built from `createInitialState` plus a random action history.
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  createInitialState,
  normalizeInsertedText,
  uiReducer,
  MENU_KEYS,
  CLEAR_PROMPT,
  unknownCommandMessage,
} from '../../src/ui/reducer.js';
import type { Effect, UiAction, UiState } from '../../src/ui/reducer.js';
import { isValidAddress, isVisible, moveCursor, nonEmptyCells, parseAddress, scrollViewport } from '../../src/ui/model.js';
import type { Direction, Sheet } from '../../src/ui/model.js';
import { displayMode } from '../../src/ui/format.js';
import type { CellResult } from '../../src/engine/protocol.js';

/** Spec convention for property tests. */
const NUM_RUNS = 1000;

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const COLUMNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** A valid Cell_Address A1..Z99. */
const addressArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...COLUMNS), fc.integer({ min: 1, max: 99 }))
  .map(([col, row]) => `${col}${row}`);

/** Formula-like text: real expressions, NL prompts, whitespace, and arbitrary strings. */
const formulaArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    'close',
    'returns',
    'XRANK(CHANGE(close, 5))',
    'A1 * B2',
    '-XRANK(returns)',
    '"buy stocks that dropped most this week"',
    'ROLLCORR(D1, returns, 20)',
    '',
    '   ',
  ),
  fc.string({ maxLength: 30 }),
);

/** A sheet as stored by the UI: only non-empty formulas. */
const sheetArb: fc.Arbitrary<Sheet> = fc
  .dictionary(addressArb, fc.record({ formula: formulaArb, note: fc.string({ maxLength: 20 }) }), {
    maxKeys: 15,
  })
  .map((raw) => {
    const sheet: Sheet = {};
    for (const addr of Object.keys(raw)) {
      if (raw[addr].formula.trim() !== '') sheet[addr] = raw[addr];
    }
    return sheet;
  });

const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
type ArrowKey = (typeof ARROW_KEYS)[number];

const ARROW_DIRECTION: Readonly<Record<ArrowKey, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const arrowKeyArb: fc.Arbitrary<ArrowKey> = fc.constantFrom(...ARROW_KEYS);

/** One printable character (ASCII, or a non-ASCII / astral code point). */
const printableCharArb: fc.Arbitrary<string> = fc.oneof(
  fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 1 }).filter((c) => c >= ' ' && c !== '\u007f'),
  fc.constantFrom('é', 'λ', '\u{1F47B}'),
);

/** Menu command keys in either case (`B`, `b`, `?`, ...). */
const menuKeyArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...MENU_KEYS),
  fc.constantFrom(...MENU_KEYS).map((k) => k.toLowerCase()),
);

/** Named non-printable keys the reducer should ignore or treat as unknown. */
const otherKeyArb: fc.Arbitrary<string> = fc.constantFrom('Tab', 'Shift', 'F1', 'Home', 'Delete');

/** Any key the browser can deliver, weighted toward keys that change state. */
const keyArb: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: arrowKeyArb, weight: 6 },
  { arbitrary: fc.constantFrom('Enter', 'Escape', 'Backspace', '/'), weight: 4 },
  { arbitrary: menuKeyArb, weight: 3 },
  { arbitrary: fc.constantFrom('Y', 'y', 'N', 'n'), weight: 1 },
  { arbitrary: printableCharArb, weight: 3 },
  { arbitrary: otherKeyArb, weight: 1 },
);

const keyActionArb: fc.Arbitrary<UiAction> = keyArb.map((key) => ({ type: 'key', key }));

const cellResultArb: fc.Arbitrary<CellResult> = fc.oneof(
  fc.record({
    ok: fc.constant(true as const),
    sharpe: fc.double({ noNaN: true, min: -5, max: 5 }),
    annualReturn: fc.double({ noNaN: true, min: -1, max: 1 }),
    turnover: fc.double({ noNaN: true, min: 0, max: 2 }),
    maxDrawdown: fc.double({ noNaN: true, min: 0, max: 1 }),
    pnl: fc.array(fc.double({ noNaN: true, min: -0.1, max: 0.1 }), { maxLength: 5 }),
  }),
  fc.record({ ok: fc.constant(false as const), error: fc.string({ maxLength: 20 }) }),
);

/** A worker response with a small id (so it sometimes matches the latest id). */
const responseActionArb: fc.Arbitrary<UiAction> = fc
  .tuple(fc.integer({ min: 0, max: 8 }), fc.dictionary(addressArb, cellResultArb, { maxKeys: 4 }))
  .map(([requestId, results]) => ({
    type: 'responseReceived',
    response: { kind: 'recalcResult', requestId, results },
  }));

/** Non-key actions: worker and storage outcomes. */
const externalActionArb: fc.Arbitrary<UiAction> = fc.oneof(
  responseActionArb,
  fc.constant<UiAction>({ type: 'loadComplete', dates: ['2020-01-02', '2020-01-03'], tickers: ['AAA', 'BBB'] }),
  fc.string({ maxLength: 20 }).map((reason): UiAction => ({ type: 'loadError', reason })),
  fc.option(sheetArb, { nil: null }).map((sheet): UiAction => ({ type: 'sheetLoaded', sheet })),
  fc.tuple(fc.boolean(), fc.string({ maxLength: 20 })).map(([ok, message]): UiAction => ({ type: 'saveResult', ok, message })),
  fc.string({ maxLength: 20 }).map((message): UiAction => ({ type: 'storageError', message })),
  fc.boolean().map((enabled): UiAction => ({ type: 'crtPrefLoaded', enabled })),
);

/** A click on a Grid cell: usually a valid address, sometimes an invalid string. */
const selectActionArb: fc.Arbitrary<UiAction> = fc
  .oneof(
    { arbitrary: addressArb, weight: 4 },
    { arbitrary: fc.oneof(fc.constantFrom('a1', 'AA1', 'A100', 'A0', ''), fc.string({ maxLength: 4 })), weight: 1 },
  )
  .map((address): UiAction => ({ type: 'select', address }));

/** Any action, mostly keys. */
const actionArb: fc.Arbitrary<UiAction> = fc.oneof(
  { arbitrary: keyActionArb, weight: 8 },
  { arbitrary: externalActionArb, weight: 2 },
  { arbitrary: selectActionArb, weight: 1 },
);

/** Apply actions in order, collecting every emitted effect. */
function runActions(start: UiState, actions: readonly UiAction[]): { state: UiState; effects: Effect[] } {
  let state = start;
  const effects: Effect[] = [];
  for (const action of actions) {
    const out = uiReducer(state, action);
    state = out.state;
    effects.push(...out.effects);
  }
  return { state, effects };
}

/** Startup state from `createInitialState` with a random sheet, message, and CRT flag. */
const initialStateArb: fc.Arbitrary<UiState> = fc
  .record({ sheet: sheetArb, message: fc.string({ maxLength: 20 }), crtEnabled: fc.boolean() })
  .map((input) => createInitialState(input).state);

/**
 * Any reachable UiState: the initial state after a random action history.
 * Long arrow walks are mixed in so the cursor and viewport reach the far edges.
 */
const reachableStateArb: fc.Arbitrary<UiState> = fc
  .tuple(
    initialStateArb,
    fc.array(
      fc.oneof(
        { arbitrary: actionArb.map((a) => [a]), weight: 3 },
        {
          arbitrary: fc
            .tuple(arrowKeyArb, fc.integer({ min: 1, max: 99 }))
            .map(([key, n]) => Array.from({ length: n }, (): UiAction => ({ type: 'key', key }))),
          weight: 1,
        },
      ),
      { maxLength: 25 },
    ),
  )
  .map(([start, chunks]) => runActions(start, chunks.flat()).state);

/**
 * Any reachable READY state with no help view: a reachable state followed by
 * two Escapes (the first closes help, an entry, or the menu; the second closes
 * whatever is left).
 */
const readyStateArb: fc.Arbitrary<UiState> = reachableStateArb.map(
  (state) =>
    runActions(state, [
      { type: 'key', key: 'Escape' },
      { type: 'key', key: 'Escape' },
    ]).state,
);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('uiReducer properties', () => {
  it('readyStateArb only yields READY states without help', () => {
    fc.assert(
      fc.property(readyStateArb, (state) => {
        expect(state.mode).toBe('READY');
        expect(state.menu).toBeNull();
        expect(state.helpOpen).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: workbench-ui, Property 10: Navigation stays in bounds and visible
  // **Validates: Requirements 5.3, 5.4**
  it('Property 10: arrow keys keep the cursor in A1..Z99, step like moveCursor, stay visible, and never recalc', () => {
    fc.assert(
      fc.property(readyStateArb, fc.array(arrowKeyArb, { minLength: 1, maxLength: 150 }), (start, keys) => {
        const { cols, rows } = start.viewport;
        let state = start;
        for (const key of keys) {
          const prev = state;
          const out = uiReducer(prev, { type: 'key', key });
          state = out.state;

          expect(isValidAddress(state.cursor)).toBe(true);
          expect(state.cursor).toBe(moveCursor(prev.cursor, ARROW_DIRECTION[key]));
          const a = parseAddress(prev.cursor);
          const b = parseAddress(state.cursor);
          expect(a).not.toBeNull();
          expect(b).not.toBeNull();
          if (a !== null && b !== null) {
            expect(Math.abs(a.col - b.col)).toBeLessThanOrEqual(1);
            expect(Math.abs(a.row - b.row)).toBeLessThanOrEqual(1);
          }
          expect(isVisible(state.viewport, state.cursor)).toBe(true);
          expect(state.viewport.cols).toBe(cols);
          expect(state.viewport.rows).toBe(rows);

          expect(out.effects.filter((e) => e.type === 'recalc')).toEqual([]);
          expect(state.latestRequestId).toBe(prev.latestRequestId);
          expect(state.recalcInFlight).toBe(prev.recalcInFlight);
          expect(state.mode).toBe('READY');
          expect(state.sheet).toBe(prev.sheet);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: workbench-ui, Property 11: Formula commit stores verbatim and requests the non-empty cells
  // **Validates: Requirements 6.3, 6.5, 6.6**
  it('Property 11: Enter + typed text + Enter stores the text verbatim (or empties the cell) and recalcs the non-empty cells', () => {
    /** Text typeable one key at a time: every code point is a printable character. */
    const isTypeable = (text: string): boolean =>
      Array.from(text).every((c) => {
        const code = c.codePointAt(0);
        return code !== undefined && code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0);
      });
    const typedTextArb: fc.Arbitrary<string> = fc.oneof(
      formulaArb.filter(isTypeable),
      fc.array(printableCharArb, { maxLength: 12 }).map((cs) => cs.join('')),
      fc.string({ maxLength: 20 }).filter(isTypeable).map((s) => `"${s}`),
      fc.constantFrom('', ' ', '    ', ' close '),
    );
    /** Optionally put a cell (with a note) under the cursor first, via a reachable `sheetLoaded`. */
    const cursorCellArb = fc.option(
      fc.record({ formula: formulaArb.filter((f) => f.trim() !== ''), note: fc.string({ maxLength: 20 }) }),
      { nil: null },
    );

    fc.assert(
      fc.property(
        readyStateArb,
        cursorCellArb,
        typedTextArb,
        fc.integer({ min: 0, max: 3 }),
        (ready, cursorCell, text, extraBackspaces) => {
          const start =
            cursorCell === null
              ? ready
              : uiReducer(ready, {
                  type: 'sheetLoaded',
                  sheet: { ...ready.sheet, [ready.cursor]: cursorCell },
                }).state;
          expect(start.mode).toBe('READY');

          const before = start.sheet[start.cursor];
          const existingLength = Array.from(before?.formula ?? '').length;
          const keys: string[] = [
            'Enter',
            ...Array.from({ length: existingLength + extraBackspaces }, () => 'Backspace'),
            ...Array.from(text),
          ];
          const typed = runActions(
            start,
            keys.map((key): UiAction => ({ type: 'key', key })),
          );
          expect(typed.state.mode).toBe('ENTRY');
          expect(typed.state.editText).toBe(text);
          expect(typed.effects).toEqual([]);

          const { state, effects } = uiReducer(typed.state, { type: 'key', key: 'Enter' });

          // Expected sheet, computed independently of the reducer.
          const expected: Sheet = { ...start.sheet };
          if (text.trim() === '') {
            delete expected[start.cursor];
          } else {
            expected[start.cursor] = { formula: text, note: before?.note ?? '' };
          }
          expect(state.sheet).toEqual(expected);
          if (text.trim() === '') {
            expect(state.sheet[start.cursor]).toBeUndefined();
          } else {
            expect(state.sheet[start.cursor]?.formula).toBe(text);
          }

          expect(state.mode).toBe('READY');
          expect(state.menu).toBeNull();
          expect(state.editText).toBe('');
          expect(state.cursor).toBe(start.cursor);

          const recalcs = effects.filter((e) => e.type === 'recalc');
          expect(recalcs).toHaveLength(1);
          expect(effects).toHaveLength(1);
          const recalc = recalcs[0];
          if (recalc.type === 'recalc') {
            expect(recalc.requestId).toBe(start.latestRequestId + 1);
            expect(recalc.cells).toEqual(nonEmptyCells(state.sheet));
            expect(recalc.cells).toEqual(nonEmptyCells(expected));
          }
          expect(state.latestRequestId).toBe(start.latestRequestId + 1);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 12: Entry escape is a no-op on the sheet
  // **Validates: Requirements 6.4**
  it('Property 12: opening ENTRY, typing any keys, then Escape returns to READY with sheet, cursor, results and request id unchanged', () => {
    /** Keys that open ENTRY from READY: Enter, or any printable character except `/` (which opens MENU). */
    const openKeyArb: fc.Arbitrary<string> = fc.oneof(
      fc.constant('Enter'),
      printableCharArb.filter((c) => c !== '/'),
    );
    /** Keys typed inside ENTRY; Enter and Escape are excluded since they leave ENTRY. */
    const entryKeyArb: fc.Arbitrary<string> = keyArb.filter((k) => k !== 'Enter' && k !== 'Escape');

    fc.assert(
      fc.property(
        readyStateArb,
        openKeyArb,
        fc.array(entryKeyArb, { maxLength: 30 }),
        (start, openKey, typedKeys) => {
          expect(start.mode).toBe('READY');

          const opened = uiReducer(start, { type: 'key', key: openKey });
          expect(opened.state.mode).toBe('ENTRY');
          expect(opened.effects).toEqual([]);

          const typed = runActions(
            opened.state,
            typedKeys.map((key): UiAction => ({ type: 'key', key })),
          );
          expect(typed.state.mode).toBe('ENTRY');
          expect(typed.effects).toEqual([]);

          const { state, effects } = uiReducer(typed.state, { type: 'key', key: 'Escape' });

          expect(state.mode).toBe('READY');
          expect(state.menu).toBeNull();
          expect(state.helpOpen).toBe(false);
          expect(state.sheet).toEqual(start.sheet);
          expect(state.cursor).toBe(start.cursor);
          expect(state.results).toEqual(start.results);
          expect(state.latestRequestId).toBe(start.latestRequestId);
          expect(effects).toEqual([]);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 13: Printable characters open entry with that character
  // **Validates: Requirements 6.2**
  it('Property 13: a printable key other than `/` in READY opens ENTRY with exactly that character; `/` opens MENU', () => {
    /** Printable keys, with `/` drawn often enough to exercise the MENU branch. */
    const pressedKeyArb: fc.Arbitrary<string> = fc.oneof(
      { arbitrary: printableCharArb.filter((c) => c !== '/'), weight: 9 },
      { arbitrary: fc.constant('/'), weight: 1 },
    );

    fc.assert(
      fc.property(readyStateArb, pressedKeyArb, (start, key) => {
        expect(start.mode).toBe('READY');

        const { state, effects } = uiReducer(start, { type: 'key', key });

        expect(effects).toEqual([]);
        expect(state.sheet).toBe(start.sheet);
        expect(state.cursor).toBe(start.cursor);
        expect(state.helpOpen).toBe(false);

        if (key === '/') {
          expect(state.mode).toBe('MENU');
          expect(state.menu).toEqual({ stage: 'root' });
        } else {
          expect(state.mode).toBe('ENTRY');
          expect(state.menu).toBeNull();
          expect(state.editText).toBe(key);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 14: Blank clears only the cursor cell
  // **Validates: Requirements 7.3**
  it('Property 14: `/` then `B` (either case) removes only the cursor cell, returns to READY, and emits one recalc', () => {
    /** Optionally put a cell under the cursor via a reachable `sheetLoaded`; null leaves the cursor cell as generated (often empty). */
    const cursorCellArb = fc.option(
      fc.record({ formula: formulaArb.filter((f) => f.trim() !== ''), note: fc.string({ maxLength: 20 }) }),
      { nil: null },
    );
    /** Either force the cursor cell empty, fill it, or leave it as generated. */
    const cursorSetupArb = fc.oneof(
      fc.constant<'empty'>('empty'),
      cursorCellArb.map((cell) => ({ cell })),
    );

    fc.assert(
      fc.property(readyStateArb, cursorSetupArb, fc.constantFrom('B', 'b'), (ready, setup, bKey) => {
        let start = ready;
        if (setup === 'empty') {
          const sheet: Sheet = { ...ready.sheet };
          delete sheet[ready.cursor];
          start = uiReducer(ready, { type: 'sheetLoaded', sheet }).state;
        } else if (setup.cell !== null) {
          start = uiReducer(ready, {
            type: 'sheetLoaded',
            sheet: { ...ready.sheet, [ready.cursor]: setup.cell },
          }).state;
        }
        expect(start.mode).toBe('READY');
        expect(start.menu).toBeNull();

        const opened = uiReducer(start, { type: 'key', key: '/' });
        expect(opened.state.mode).toBe('MENU');
        expect(opened.effects).toEqual([]);

        const { state, effects } = uiReducer(opened.state, { type: 'key', key: bKey });

        // Expected sheet, computed independently of the reducer.
        const expected: Sheet = { ...start.sheet };
        delete expected[start.cursor];
        expect(state.sheet).toEqual(expected);
        expect(state.sheet[start.cursor]).toBeUndefined();
        for (const addr of Object.keys(start.sheet)) {
          if (addr !== start.cursor) expect(state.sheet[addr]).toEqual(start.sheet[addr]);
        }

        expect(state.mode).toBe('READY');
        expect(state.menu).toBeNull();
        expect(state.cursor).toBe(start.cursor);

        expect(effects).toHaveLength(1);
        const recalc = effects[0];
        expect(recalc.type).toBe('recalc');
        if (recalc.type === 'recalc') {
          expect(recalc.requestId).toBe(start.latestRequestId + 1);
          expect(recalc.cells).toEqual(nonEmptyCells(state.sheet));
          expect(recalc.cells).toEqual(nonEmptyCells(expected));
        }
        expect(state.latestRequestId).toBe(start.latestRequestId + 1);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 15: Clear confirmation
  // **Validates: Requirements 7.5**
  it('Property 15: `/` `C` asks to confirm; Y (either case) empties the sheet with one recalc, any other key cancels with no effects', () => {
    /** The answer to the prompt: Y/y confirms; N, n, Escape, and any other key cancel. */
    const answerArb: fc.Arbitrary<string> = fc.oneof(
      { arbitrary: fc.constantFrom('Y', 'y'), weight: 2 },
      { arbitrary: fc.constantFrom('N', 'n', 'Escape'), weight: 2 },
      { arbitrary: keyArb.filter((k) => k !== 'Y' && k !== 'y'), weight: 1 },
    );

    fc.assert(
      fc.property(readyStateArb, fc.constantFrom('C', 'c'), answerArb, (start, cKey, answer) => {
        expect(start.mode).toBe('READY');
        expect(start.menu).toBeNull();

        const opened = uiReducer(start, { type: 'key', key: '/' });
        expect(opened.state.mode).toBe('MENU');
        expect(opened.effects).toEqual([]);

        const asked = uiReducer(opened.state, { type: 'key', key: cKey });
        expect(asked.state.mode).toBe('MENU');
        expect(asked.state.menu).toEqual({ stage: 'confirmClear' });
        expect(asked.state.message).toBe(CLEAR_PROMPT);
        expect(asked.state.sheet).toEqual(start.sheet);
        expect(asked.effects).toEqual([]);

        const { state, effects } = uiReducer(asked.state, { type: 'key', key: answer });

        expect(state.mode).toBe('READY');
        expect(state.menu).toBeNull();
        expect(state.helpOpen).toBe(false);
        expect(state.cursor).toBe(start.cursor);

        if (answer === 'Y' || answer === 'y') {
          expect(state.sheet).toEqual({});
          expect(effects).toHaveLength(1);
          const recalc = effects[0];
          expect(recalc.type).toBe('recalc');
          if (recalc.type === 'recalc') {
            expect(recalc.requestId).toBe(start.latestRequestId + 1);
            expect(recalc.cells).toEqual([]);
          }
          expect(state.latestRequestId).toBe(start.latestRequestId + 1);
        } else {
          expect(state.sheet).toEqual(start.sheet);
          expect(effects).toEqual([]);
          expect(state.latestRequestId).toBe(start.latestRequestId);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 16: Unknown menu key keeps the menu open
  // **Validates: Requirements 7.11**
  it('Property 16: at the root menu, any key that is not a command (either case) or Escape stays in MENU, changes nothing, and lists the valid keys', () => {
    const commandKeys = new Set<string>([...MENU_KEYS, ...MENU_KEYS.map((k) => k.toLowerCase())]);
    const isUnknown = (k: string): boolean => k !== 'Escape' && !commandKeys.has(k);
    /** Any key except command keys and Escape, including Unicode whose case mapping is unusual. */
    const unknownKeyArb: fc.Arbitrary<string> = fc
      .oneof(
        { arbitrary: keyArb, weight: 4 },
        { arbitrary: printableCharArb, weight: 3 },
        { arbitrary: otherKeyArb, weight: 1 },
        { arbitrary: fc.constantFrom('ß', 'ſ', 'ı', 'İ', 'ǅ', 'K'), weight: 1 },
      )
      .filter(isUnknown);

    fc.assert(
      fc.property(readyStateArb, unknownKeyArb, (start, key) => {
        const opened = uiReducer(start, { type: 'key', key: '/' });
        expect(opened.state.mode).toBe('MENU');
        expect(opened.state.menu).toEqual({ stage: 'root' });

        const { state, effects } = uiReducer(opened.state, { type: 'key', key });

        expect(state.mode).toBe('MENU');
        expect(state.menu).toEqual({ stage: 'root' });
        expect(state.helpOpen).toBe(false);
        expect(state.sheet).toBe(start.sheet);
        expect(state.cursor).toBe(start.cursor);
        expect(state.crtEnabled).toBe(start.crtEnabled);
        expect(state.latestRequestId).toBe(start.latestRequestId);
        expect(effects).toEqual([]);
        expect(state.message).toBe(unknownCommandMessage(key));
        for (const k of MENU_KEYS) expect(state.message).toContain(k);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 18: Stale responses are discarded
  // **Validates: Requirements 4.11**
  // (The recalcInFlight check on the matching branch also covers the WAIT flag of Requirement 5.8.)
  it('Property 18: across interleaved commits and responses, only a response with the latest request id is applied; any other id changes nothing', () => {
    /**
     * How a response picks its id, resolved against the state at delivery time:
     * the latest id, an offset from it (older or future), or an arbitrary small id.
     */
    type IdChoice = { kind: 'latest' } | { kind: 'offset'; delta: number } | { kind: 'any'; id: number };
    const idChoiceArb: fc.Arbitrary<IdChoice> = fc.oneof(
      fc.constant<IdChoice>({ kind: 'latest' }),
      fc
        .integer({ min: -5, max: 5 })
        .filter((d) => d !== 0)
        .map((delta): IdChoice => ({ kind: 'offset', delta })),
      fc.integer({ min: 0, max: 20 }).map((id): IdChoice => ({ kind: 'any', id })),
    );

    type Step =
      | { kind: 'commit'; text: string }
      | { kind: 'response'; id: IdChoice; results: Record<string, CellResult> };
    const responseStepArb: fc.Arbitrary<Step> = fc
      .tuple(idChoiceArb, fc.dictionary(addressArb, cellResultArb, { maxKeys: 4 }))
      .map(([id, results]): Step => ({ kind: 'response', id, results }));
    const commitStepArb: fc.Arbitrary<Step> = fc
      .constantFrom('close', 'XRANK(returns)', 'A1 * B2', '-returns')
      .map((text): Step => ({ kind: 'commit', text }));
    /** Interleavings that always end with a response, so every run checks at least one. */
    const stepsArb: fc.Arbitrary<Step[]> = fc
      .tuple(fc.array(fc.oneof(commitStepArb, responseStepArb), { maxLength: 10 }), responseStepArb)
      .map(([steps, last]) => [...steps, last]);

    const resolveId = (choice: IdChoice, latest: number): number => {
      switch (choice.kind) {
        case 'latest':
          return latest;
        case 'offset':
          return latest + choice.delta;
        case 'any':
          return choice.id;
      }
    };

    let matched = 0;
    let stale = 0;

    fc.assert(
      fc.property(reachableStateArb, stepsArb, (start, steps) => {
        let state = start;
        for (const step of steps) {
          if (step.kind === 'commit') {
            // Escape twice reaches READY from any mode; Enter, type, Enter commits and emits one recalc.
            const keys = ['Escape', 'Escape', 'Enter', ...Array.from(step.text), 'Enter'];
            const out = runActions(
              state,
              keys.map((key): UiAction => ({ type: 'key', key })),
            );
            expect(out.effects).toHaveLength(1);
            const recalc = out.effects[0];
            expect(recalc.type).toBe('recalc');
            if (recalc.type === 'recalc') expect(recalc.requestId).toBe(state.latestRequestId + 1);
            expect(out.state.latestRequestId).toBe(state.latestRequestId + 1);
            state = out.state;
            continue;
          }

          const before = state;
          const requestId = resolveId(step.id, before.latestRequestId);
          const { state: after, effects } = uiReducer(before, {
            type: 'responseReceived',
            response: { kind: 'recalcResult', requestId, results: step.results },
          });
          expect(effects).toEqual([]);
          expect(after.latestRequestId).toBe(before.latestRequestId);

          if (requestId !== before.latestRequestId) {
            stale++;
            expect(after).toEqual(before);
            expect(after.results).toEqual(before.results);
            expect(after.recalcInFlight).toBe(before.recalcInFlight);
            expect(after.mode).toBe(before.mode);
            expect(after.message).toBe(before.message);
          } else {
            matched++;
            expect(after.results).toEqual(step.results);
            if (before.loadFailure === null) expect(after.recalcInFlight).toBe(false);
            expect(after.sheet).toEqual(before.sheet);
            expect(after.cursor).toBe(before.cursor);
            expect(after.mode).toBe(before.mode);
            expect(after.message).toBe(before.message);
          }
          state = after;
        }
      }),
      { numRuns: NUM_RUNS },
    );

    // Both branches must be exercised often, not just occasionally.
    const total = matched + stale;
    expect(total).toBeGreaterThanOrEqual(NUM_RUNS);
    expect(matched / total).toBeGreaterThan(0.2);
    expect(stale / total).toBeGreaterThan(0.2);
  }, 30_000);

  // Feature: workbench-ui, Property 22: WAIT preserves navigation
  // **Validates: Requirements 5.8**
  it('Property 22: while a recalc is in flight (displayed WAIT), arrow keys move the cursor exactly as in READY, keep the request outstanding, emit nothing, and the matching response still applies', () => {
    /** Ways to start a recalc from READY: commit a formula, `/B`, `/C` then `Y`, or load a sheet. */
    type Trigger = { kind: 'commit'; text: string } | { kind: 'blank' } | { kind: 'clear' } | { kind: 'load'; sheet: Sheet };
    const triggerArb: fc.Arbitrary<Trigger> = fc.oneof(
      fc
        .constantFrom('close', 'XRANK(CHANGE(close, 5))', 'A1 * B2', '   ', '"buy losers"')
        .map((text): Trigger => ({ kind: 'commit', text })),
      fc.constant<Trigger>({ kind: 'blank' }),
      fc.constant<Trigger>({ kind: 'clear' }),
      sheetArb.map((sheet): Trigger => ({ kind: 'load', sheet })),
    );
    const triggerActions = (t: Trigger): UiAction[] => {
      const keys = (ks: string[]): UiAction[] => ks.map((key): UiAction => ({ type: 'key', key }));
      switch (t.kind) {
        case 'commit':
          // Enter opens ENTRY with the current formula; Backspaces clear it, then type and commit.
          return keys(['Enter', ...Array.from({ length: 40 }, () => 'Backspace'), ...Array.from(t.text), 'Enter']);
        case 'blank':
          return keys(['/', 'B']);
        case 'clear':
          return keys(['/', 'C', 'Y']);
        case 'load':
          return [{ type: 'sheetLoaded', sheet: t.sheet }];
      }
    };

    /** READY states with a recalc outstanding, i.e. the Status_Line shows WAIT. */
    const waitStateArb: fc.Arbitrary<UiState> = fc
      .tuple(readyStateArb, triggerArb)
      .map(([ready, trigger]) => runActions(ready, triggerActions(trigger)).state)
      .filter((s) => s.recalcInFlight);

    fc.assert(
      fc.property(
        waitStateArb,
        fc.array(arrowKeyArb, { minLength: 1, maxLength: 150 }),
        fc.dictionary(addressArb, cellResultArb, { maxKeys: 4 }),
        (start, keys, results) => {
          expect(start.mode).toBe('READY');
          expect(start.helpOpen).toBe(false);
          expect(displayMode(start.mode, start.recalcInFlight)).toBe('WAIT');

          // The same state with no recalc outstanding: the READY reference.
          let ready: UiState = { ...start, recalcInFlight: false };
          let state = start;
          for (const key of keys) {
            const prev = state;
            const out = uiReducer(prev, { type: 'key', key });
            state = out.state;
            ready = uiReducer(ready, { type: 'key', key }).state;

            expect(state.cursor).toBe(moveCursor(prev.cursor, ARROW_DIRECTION[key]));
            expect(state.cursor).toBe(ready.cursor);
            expect(state.viewport).toEqual(ready.viewport);
            expect(isVisible(state.viewport, state.cursor)).toBe(true);
            expect(out.effects).toEqual([]);
            expect(state.recalcInFlight).toBe(true);
            expect(state.latestRequestId).toBe(start.latestRequestId);
            expect(state.mode).toBe('READY');
            expect(displayMode(state.mode, state.recalcInFlight)).toBe('WAIT');
            expect(state.sheet).toBe(start.sheet);
          }

          const { state: after, effects } = uiReducer(state, {
            type: 'responseReceived',
            response: { kind: 'recalcResult', requestId: start.latestRequestId, results },
          });
          expect(effects).toEqual([]);
          expect(after.results).toEqual(results);
          expect(after.recalcInFlight).toBe(false);
          expect(displayMode(after.mode, after.recalcInFlight)).toBe('READY');
          expect(after.cursor).toBe(state.cursor);
          expect(after.viewport).toEqual(state.viewport);
          expect(after.latestRequestId).toBe(start.latestRequestId);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: workbench-ui, Property 23: CRT toggle is involutive and persisted
  // **Validates: Requirements 10.2**
  it('Property 23: `/` then `T` (either case) flips crtEnabled, returns to READY, emits one persistCrt with the new value; twice restores the original', () => {
    /** Run `/` then the given T key from READY; check one toggle step against `prev`. */
    const toggle = (prev: UiState, tKey: string): UiState => {
      const opened = uiReducer(prev, { type: 'key', key: '/' });
      expect(opened.state.mode).toBe('MENU');
      expect(opened.state.menu).toEqual({ stage: 'root' });
      expect(opened.effects).toEqual([]);

      const { state, effects } = uiReducer(opened.state, { type: 'key', key: tKey });

      expect(state.crtEnabled).toBe(!prev.crtEnabled);
      expect(state.mode).toBe('READY');
      expect(state.menu).toBeNull();
      expect(state.helpOpen).toBe(false);
      expect(state.sheet).toBe(prev.sheet);
      expect(state.cursor).toBe(prev.cursor);
      expect(state.latestRequestId).toBe(prev.latestRequestId);
      expect(effects).toEqual([{ type: 'persistCrt', enabled: !prev.crtEnabled }]);
      return state;
    };

    fc.assert(
      fc.property(readyStateArb, fc.constantFrom('T', 't'), fc.constantFrom('T', 't'), (start, firstKey, secondKey) => {
        expect(start.mode).toBe('READY');
        expect(start.menu).toBeNull();

        const once = toggle(start, firstKey);
        const twice = toggle(once, secondKey);

        expect(twice.crtEnabled).toBe(start.crtEnabled);
        expect(twice.sheet).toBe(start.sheet);
        expect(twice.cursor).toBe(start.cursor);
        expect(twice.latestRequestId).toBe(start.latestRequestId);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: workbench-ui, Property 24: Click selects only in READY
  // **Validates: Requirements 5.9, 5.10**
  it('Property 24: select moves the cursor (and only the cursor and viewport) in READY with help closed, in flight or not; otherwise the state is unchanged; never any effects', () => {
    let selected = 0;
    let selectedInFlight = 0;
    let ignored = 0;

    fc.assert(
      fc.property(reachableStateArb, addressArb, (before, address) => {
        const { state, effects } = uiReducer(before, { type: 'select', address });
        expect(effects).toEqual([]);

        if (before.mode === 'READY' && !before.helpOpen) {
          selected++;
          if (before.recalcInFlight) selectedInFlight++;
          expect(state.cursor).toBe(address);
          expect(state.viewport).toEqual(scrollViewport(before.viewport, address));
          expect(isVisible(state.viewport, state.cursor)).toBe(true);
          expect({ ...state, cursor: before.cursor, viewport: before.viewport }).toEqual(before);
        } else {
          ignored++;
          expect(state).toBe(before);
        }
      }),
      { numRuns: NUM_RUNS },
    );

    // Both branches, and the WAIT case of the READY branch, must be exercised.
    expect(selected).toBeGreaterThan(NUM_RUNS / 10);
    expect(selectedInFlight).toBeGreaterThan(0);
    expect(ignored).toBeGreaterThan(NUM_RUNS / 10);
  }, 30_000);

  // Feature: workbench-ui, Property 25: Inserted text equals typing its normalised characters
  // **Validates: Requirements 6.10, 6.11**
  it('Property 25: in ENTRY, insertText(t) gives the same state and effects as typing each code point of normalizeInsertedText(t); empty normalised text changes nothing', () => {
    /** ENTRY states: a READY state, then Enter (cursor formula) or a printable key, then a few more keys. */
    const entryStateArb: fc.Arbitrary<UiState> = fc
      .tuple(
        readyStateArb,
        fc.oneof(fc.constant('Enter'), printableCharArb.filter((c) => c !== '/')),
        fc.array(fc.oneof(printableCharArb, fc.constant('Backspace')), { maxLength: 5 }),
      )
      .map(([ready, opener, typed]) =>
        runActions(ready, [opener, ...typed].map((key): UiAction => ({ type: 'key', key }))).state,
      );

    /** Text mixing printable characters, line breaks, tabs, and other control characters. */
    const pieceArb: fc.Arbitrary<string> = fc.oneof(
      { arbitrary: printableCharArb, weight: 5 },
      { arbitrary: fc.constantFrom('\r\n', '\n', '\r', '\t'), weight: 2 },
      {
        arbitrary: fc.oneof(fc.integer({ min: 0, max: 0x1f }), fc.integer({ min: 0x7f, max: 0x9f })).map((c) => String.fromCodePoint(c)),
        weight: 2,
      },
      { arbitrary: fc.string({ maxLength: 4 }), weight: 1 },
    );
    const textArb: fc.Arbitrary<string> = fc.array(pieceArb, { maxLength: 20 }).map((parts) => parts.join(''));

    let emptyCases = 0;

    fc.assert(
      fc.property(entryStateArb, textArb, (before, text) => {
        expect(before.mode).toBe('ENTRY');
        const normalized = normalizeInsertedText(text);
        const inserted = uiReducer(before, { type: 'insertText', text });
        const typed = runActions(
          before,
          Array.from(normalized).map((key): UiAction => ({ type: 'key', key })),
        );

        expect(inserted.effects).toEqual(typed.effects);
        expect(inserted.effects).toEqual([]);
        expect(inserted.state).toEqual(typed.state);
        expect(inserted.state.editText).toBe(before.editText + normalized);
        if (normalized === '') {
          emptyCases++;
          expect(inserted.state).toBe(before);
        }
      }),
      { numRuns: NUM_RUNS },
    );

    expect(emptyCases).toBeGreaterThan(0);
  }, 30_000);
});
