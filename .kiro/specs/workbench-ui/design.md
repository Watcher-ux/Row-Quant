# Design Document

## Overview

The workbench-ui feature wraps the existing Row-Quant engine (`src/engine/`) in a VisiCalc-style React application. The design is organized around three hard boundaries drawn from the steering files:

1. **The engine is fixed.** `parse`, `evaluate`, `DependencyGraph`, and `backtest` keep their current signatures and behaviour. This feature adds thin layers around them; it does not change them. The only engine-directory edits are the three build fixes in Requirement 1 and the two new files `src/engine/recalc.ts` and `src/engine/protocol.ts`, neither of which alters existing behaviour.
2. **Engine code never imports from `src/ui/`.** The worker message contract lives in `src/engine/protocol.ts`, a types-only module that both sides import. The UI talks to the engine only by posting and receiving these messages.
3. **Pure core, thin shells.** The data loader, the worker message handler, the UI reducer, the chart geometry, and the sheet serializer are all pure functions with their own unit and property tests. The React components and the worker global scope are thin wiring around them, kept deliberately small because they are the parts hardest to test without a DOM.

Language: TypeScript (strict), React 19 function components, Vite. No new dependencies. No `any` and no silent catch in new code.

### Orchestrator decisions recorded for this design

These resolve the flags at the end of `requirements.md`:

1. **Notes have no edit command** (YAGNI). Notes come only from the Demo_Sheet and a Saved_Sheet. The data model carries a `note` field per cell so a later `/N` command can fill it without a schema change.
2. **CRT toggle is `/T`.** The command menu gains `T`; `/T` flips the CRT_Effect and persists the choice in `localStorage`. `/?` help lists `/T`.
3. **Later visits auto-load** the Saved_Sheet when present, else the Demo_Sheet (Requirement 11.2).
4. **Cycle detection runs in the handler.** `getEvaluationOrder` reports only one cycle, and removing just that cycle can hide others that share its cells (for `A1 -> B1 -> A1` plus `A1 -> C1 -> A1`, removing A1 and B1 leaves C1 unflagged). The handler therefore computes the strongly connected components of the reference map itself (from `extractCellReferences`), flags every cell in a component of size > 1 or with a self-reference, and uses `DependencyGraph` only to order the remaining cells. `graph.ts` is not modified.
5. **Reference-error messages are produced by the handler**, not the engine: `Cell B1 is empty` and `Depends on C1, which has an error` (Requirements 4.6, 4.7).
6. **`vwap` is the typical price** `(high + low + close) / 3`, documented as an approximation in the README formula reference (flag 6).
7. **Steering amendments:** `product.md` moves natural-language mode to out of scope; `tech.md` marks `/api/translate` deferred and the deployment static-only; `structure.md` drops the `api/translate.ts` line and notes that `tests/data` and `tests/ui` mirror `src/data` and `src/ui`.
8. **Pre-existing engine `any` is left untouched** (flag 8, Requirement 2.6 covers only new code).
9. **Response size:** each `ok: true` Cell_Result carries its `pnl` as `number[]` (length 2512). `dates` are sent once in the worker's load-complete message, not per cell. Transferable buffers are not used; the payload is small enough (~20 KB per cell), and the UI discards every response older than its latest request id.
10. **Lowercase cell references are left as-is**; the UI upper-cases nothing silently, so `a1` reaches the parser verbatim and fails as `Unknown data field: a1`.

## Architecture

```
                 main thread                              worker thread
  ┌───────────────────────────────────┐        ┌──────────────────────────────┐
  │ React tree (App)                   │        │ src/engine/worker.ts          │
  │  ├─ Grid        ◄── uiState        │        │  (global wiring only)         │
  │  ├─ StatusLine                     │        │   fetch /data/market.json     │
  │  ├─ EditLine / CommandMenu / Help  │        │   buildMarketData(json)       │
  │  └─ BacktestPanel                  │        │   onmessage ─► handleMessage  │
  │                                    │        │                               │
  │ useReducer(uiReducer, initial)     │        │ src/engine/recalc.ts (pure)   │
  │   action ─► {state, effects}       │        │   handleMessage(market, req)  │
  │                                    │        │     parse ▸ graph ▸ cycles ▸   │
  │ effect runner:                     │        │     evaluate ▸ backtest       │
  │   recalc  ──post RecalcRequest──►  │══════►  │   ─► RecalcResponse           │
  │   save/load localStorage           │  ◄═════ │                               │
  │   persist CRT pref                 │ messages│ protocol.ts (shared types)    │
  └───────────────────────────────────┘        └──────────────────────────────┘
```

Data flow for a recalc:

1. A UI action (formula commit, `/B`, `/C` Y, `/L`) produces a new sheet and a `recalc` effect in the reducer's output.
2. The effect runner assigns the next monotonically increasing `requestId`, stores it as `latestRequestId`, and posts a `RecalcRequest` containing the non-empty cells.
3. The worker's `onmessage` calls the pure `handleMessage(market, request)` and posts the `RecalcResponse` back.
4. The effect runner dispatches a `responseReceived` action. The reducer keeps the response only if `response.requestId === latestRequestId`; older responses are discarded (Requirement 4.11).

### Module layout (per `structure.md`)

```
src/
  data/
    loader.ts        buildMarketData(json): Result<MarketData, LoadError>  (pure)
                     loadMarketData(fetchFn): Promise<Result<MarketData, LoadError>>  (fetch wrapper)
  engine/
    protocol.ts      shared message + Cell_Result types (types only, no engine/ui imports)
    recalc.ts        handleMessage(market, request): RecalcResponse  (pure)
    worker.ts        global scope: fetch, buildMarketData, onmessage ─► handleMessage
    (parser.ts, evaluate.ts, graph.ts, backtest.ts, operators.ts, ast.ts — build-fix edits only)
  ui/
    reducer.ts       uiReducer(state, action): { state: UiState; effects: Effect[] }  (pure)
    model.ts         Sheet, Cell, Cursor, Mode helpers; cell-address math; viewport math (pure)
    storage.ts       serializeSheet / parseSheet; save / load / crt-pref wrappers
    chart.ts         chartGeometry(pnl, width, height): ChartGeometry  (pure)
    demo.ts          DEMO_SHEET constant
    functions.ts     FUNCTION_REFERENCE: the 13 entries with one-line examples
    format.ts        cellSummary, statusText, metric formatting, SPOOKY_PREFIX  (pure)
    App.tsx          useReducer + worker wiring + effect runner + ErrorBoundary
    Grid.tsx, StatusLine.tsx, EditLine.tsx, CommandMenu.tsx, HelpView.tsx,
    BacktestPanel.tsx, ErrorBoundary.tsx
    crt.css, workbench.css
tests/
  data/loader.test.ts, loader.prop.test.ts
  engine/recalc.test.ts, recalc.prop.test.ts, demo.test.ts, boundary.test.ts
  ui/reducer.test.ts, reducer.prop.test.ts, model.test.ts, functions.test.ts,
     chart.test.ts, chart.prop.test.ts, storage.prop.test.ts, format.prop.test.ts
```

## Components and Interfaces

### Shared protocol (`src/engine/protocol.ts`)

Types only, so both the worker and the UI can import it and the "engine imports nothing from ui" rule still holds.

```typescript
export interface CellInput { cell: string; formula: string } // non-empty cells only

export interface RecalcRequest {
  kind: 'recalc';
  requestId: number;
  cells: CellInput[];
}

export type CellResult =
  | { ok: true; sharpe: number; annualReturn: number; turnover: number;
      maxDrawdown: number; pnl: number[] }
  | { ok: false; error: string };

export interface RecalcResponse {
  kind: 'recalcResult';
  requestId: number;
  results: Record<string, CellResult>; // one entry per requested cell
}

export interface LoadComplete { kind: 'loadComplete'; dates: string[]; tickers: string[] }
export interface LoadError    { kind: 'loadError'; reason: string }

export type WorkerOutbound = RecalcResponse | LoadComplete | LoadError;
export type WorkerInbound  = RecalcRequest;
```

`dates` and `tickers` travel once in `LoadComplete` (flag 9). The Backtest_Panel maps `pnl[k]` to `dates[k + 1]` when it labels the x-axis (the engine guarantees `pnl` has length `nDays − 1` and `pnl[k]` is realized on `dates[k+1]`).

### Data loader (`src/data/loader.ts`)

```typescript
export interface MarketData {
  dates: string[];
  tickers: string[];
  sectorNames: string[];               // distinct sector names, ascending lexicographic
  data: EvaluationContext['data'];      // the 8 Matrix fields the engine needs
}
export interface LoadError { message: string }

export function buildMarketData(json: unknown): Result<MarketData, LoadError>;
export function loadMarketData(
  fetchFn: typeof fetch
): Promise<Result<MarketData, LoadError>>;
```

`buildMarketData` is pure and does all validation and conversion (Requirement 3). It:

- Validates the shape of `json` against the Dataset_File contract. `json` is typed `unknown` and narrowed with explicit runtime checks (no `any`). Each failure returns `{ ok: false, error: { message } }` whose message names the offending key and, where relevant, the index (Requirement 3.7).
- Builds each of `open, high, low, close, volume` as a `Matrix` of `createMatrix(nDays, nStocks)`, writing `NaN` for `null` and the number at `t * nStocks + i` otherwise (3.1, 3.2).
- Computes `vwap[t][i] = (high + low + close) / 3`, which is `NaN` when any input is `NaN` (3.3).
- Computes `returns`: row 0 all `NaN`; for `t ≥ 1`, `close[t]/close[t-1] − 1`, and `NaN` when `close[t-1]` is 0 or either close is `NaN` (3.4, 3.5).
- Builds `sector` as the Sector_Code_Matrix: distinct sector names sorted ascending, each stock's code repeated on every day (3.6).

`loadMarketData` is the thin impure wrapper: it `await fetchFn('/data/market.json')`, parses JSON, and calls `buildMarketData`. It takes `fetchFn` as a parameter so tests inject a fake without a network or `any`. Fetch/parse failures return a `LoadError` (no silent catch; the caught error's message is included).

### Worker (`src/engine/worker.ts` + `src/engine/recalc.ts`)

`worker.ts` holds only the global scope that cannot be unit-tested:

```typescript
let market: MarketData | null = null;

loadMarketData(fetch).then((res) => {
  if (!res.ok) { postMessage({ kind: 'loadError', reason: res.error.message }); return; }
  market = res.value;
  postMessage({ kind: 'loadComplete', dates: market.dates, tickers: market.tickers });
});

let pending: RecalcRequest | null = null;   // latest request received before load finished

// after `market = res.value` above: if (pending) { postMessage(handleMessage(market, pending)); pending = null; }

onmessage = (e: MessageEvent<WorkerInbound>) => {
  if (market === null) { pending = e.data; return; }   // keep only the newest; run it once loaded
  postMessage(handleMessage(market, e.data));
};
```

The UI posts its initial recalc at startup, before the dataset has loaded, so the worker must keep that request rather than drop it. Keeping only the newest pending request is enough, because the UI discards any response older than its latest request id.

`recalc.ts` is the pure handler (Requirement 4.3–4.10, 4.12):

```typescript
export function handleMessage(market: MarketData, request: RecalcRequest): RecalcResponse;
```

Algorithm:

1. **Parse.** For each `CellInput`, call `parse(formula)`. Record parse failures as `{ ok: false, error: parseError.message }` (4.4). Collect successfully parsed `{ cell, ast }`.
2. **Build graph.** Add every parsed cell to a `DependencyGraph`. Record each cell's references via `extractCellReferences(ast)` for the propagation checks below.
3. **Find all cyclic cells.** If `getEvaluationOrder()` returns a `CycleError`, run Tarjan's strongly-connected-components algorithm over the reference map from step 2 (a small pure helper in `recalc.ts`). Every cell in a component with more than one cell, or with a reference to itself, is cyclic. Each cyclic cell gets `{ ok: false, error: "Circular dependency: <cell> is part of a cycle (A1 -> B1 -> A1)" }`, where the bracketed path is a cycle through that cell (4.5). Remove every cyclic cell with `removeCell` and call `getEvaluationOrder()` again; it now succeeds. Removing only the reported `cycle` is not enough, because a second cycle sharing a removed cell would go unflagged. This uses only the public graph API; `graph.ts` is unchanged.
4. **Evaluate in order.** Using the final acyclic `getEvaluationOrder()` result (which also lists referenced-but-undefined cells and removed cyclic cells reached as dependencies; skip any cell that is not a parsed, non-cyclic cell of the request), evaluate each non-cyclic parsed cell with `evaluate(ast, { data: market.data, cells })`, where `cells` accumulates `ok: true` matrices. Before evaluating a cell, check its references:
   - A reference to a cell not present in the request (or with an empty formula) → `{ ok: false, error: "Cell <ref> is empty" }` (4.6).
   - A reference to a cell whose own result is `ok: false` → `{ ok: false, error: "Depends on <ref>, which has an error" }` (4.7). These checks make the handler's messages clearer than the engine's raw `Undefined cell reference`.
5. **Backtest.** For an evaluated matrix, call `backtest(matrix, market.data.returns)` inside a try/catch; on an evaluation error or a thrown `backtest` error, record `{ ok: false, error: message }` and continue with other cells (4.8). On success, record `{ ok: true, sharpe, annualReturn, turnover, maxDrawdown, pnl }` (4.9).
6. **Assemble.** Return `{ kind: 'recalcResult', requestId: request.requestId, results }` with exactly one entry per requested cell (4.3, 4.10).

The handler is pure: it takes `market` and `request` and returns a response, touching no worker globals (4.12).

### UI reducer (`src/ui/reducer.ts`)

The reducer is the heart of the testable UI. It is a pure function returning the next state plus a list of side effects for the runner to perform (so the reducer itself never touches `localStorage`, the worker, or `Date`).

```typescript
export type Mode = 'READY' | 'ENTRY' | 'MENU' | 'WAIT';

export interface Cell { formula: string; note: string }   // empty formula === cell is empty
export type Sheet = Record<string, Cell>;                   // only non-empty cells stored

export interface UiState {
  sheet: Sheet;
  cursor: string;                 // Cell_Address, e.g. "A1"
  mode: Mode;                     // logical editing mode
  recalcInFlight: boolean;        // drives the WAIT display
  editText: string;               // Edit_Line contents in ENTRY
  menu: MenuState | null;         // null, or { stage: 'root' | 'confirmClear' }
  helpOpen: boolean;
  results: Record<string, CellResult>;
  message: string;                // most recent Status_Line message
  crtEnabled: boolean;
  latestRequestId: number;
  viewport: { col0: number; row0: number; cols: number; rows: number };
  firstResultReceived: boolean;   // task 14.3: a matching response has arrived since startup
}

export type UiAction =
  | { type: 'key'; key: string }                  // a single key press
  | { type: 'select'; address: string }           // task 14.1: click on a Grid data cell
  | { type: 'insertText'; text: string }          // task 14.2: paste or multi-code-point key text
  | { type: 'responseReceived'; response: RecalcResponse }
  | { type: 'loadComplete' } | { type: 'loadError'; reason: string }
  | { type: 'sheetLoaded'; sheet: Sheet }         // from /L after storage read
  | { type: 'saveResult'; ok: boolean; message: string }
  | { type: 'crtPrefLoaded'; enabled: boolean };

export type Effect =
  | { type: 'recalc'; requestId: number; cells: CellInput[] }
  | { type: 'save'; sheet: Sheet }
  | { type: 'load' }
  | { type: 'persistCrt'; enabled: boolean };

export function uiReducer(
  state: UiState, action: UiAction
): { state: UiState; effects: Effect[] };
```

Mode / display rule: `mode` is the logical mode. The Status_Line shows `WAIT` whenever `recalcInFlight` is true, regardless of `mode`, and arrow navigation is still processed (Requirement 5.8). The `WAIT` string is a display concern derived in `format.ts`, so the reducer can keep editing semantics while a recalc runs.

Key transitions (all triggered by `{ type: 'key' }`):

| From | Key | To | Effect |
|------|-----|----|--------|
| READY | Arrow | READY, cursor moved one cell, clamped A1..Z99, viewport scrolled to keep cursor visible | — (5.3, 5.4) |
| READY | Enter | ENTRY, `editText` = cursor cell's formula | — (6.1) |
| READY | printable ≠ `/` | ENTRY, `editText` = that char | — (6.2) |
| READY | `/` | MENU (stage root), message lists `B C S L T ?` | — (7.1) |
| ENTRY | Enter | READY; store `editText` as cursor formula (empty/whitespace → cell removed, 6.5); verbatim including leading `"` (6.6) | `recalc` with every non-empty cell (6.3) |
| ENTRY | Escape | READY; cursor formula unchanged | — (6.4) |
| ENTRY | printable / Backspace | ENTRY, edit `editText` | — |
| MENU | Escape | READY; sheet unchanged | — (7.2) |
| MENU | `B` | READY; remove cursor cell (formula + note) | `recalc` (7.3) |
| MENU | `C` | MENU (stage confirmClear); message prompts `Y`/`N` | — (7.4) |
| MENU confirmClear | `Y` | READY; sheet = {} | `recalc` (7.5) |
| MENU confirmClear | `N` / Escape | READY; sheet unchanged | — (7.5) |
| MENU | `S` | READY | `save` with current sheet (7.6) |
| MENU | `L` | MENU→READY | `load` (7.8); result arrives as `sheetLoaded` or a message (7.9) |
| MENU | `T` | READY; toggle `crtEnabled` | `persistCrt` (10.2) |
| MENU | `?` | READY; `helpOpen = true` | — (7.10) |
| MENU | any other key | MENU unchanged; message re-lists valid keys | — (7.11) |
| helpOpen | Escape | `helpOpen = false` | — (7.10) |

Non-key transitions added by task 14:

| From | Action | To | Effect |
|------|--------|----|--------|
| READY (also with `recalcInFlight`) | `select` valid address | READY, `cursor = address`, `viewport = scrollViewport(viewport, address)` | — (5.9) |
| any | `select` invalid address (`!isValidAddress`) | unchanged | — (5.11) |
| ENTRY, MENU, or helpOpen | `select` | unchanged, so typed text is never lost | — (5.10) |
| READY | `insertText`, Normalised_Text non-empty | ENTRY, `editText` = Normalised_Text (replaces the cursor formula in the Edit_Line, like a printable key; a leading `/` does not open the menu) | — (6.9) |
| ENTRY | `insertText` | ENTRY, `editText += Normalised_Text` | — (6.10) |
| MENU or helpOpen, or Normalised_Text empty | `insertText` | unchanged | — (6.11) |

`responseReceived`: if `response.requestId === state.latestRequestId`, set `results = response.results`, `recalcInFlight = false`, and `firstResultReceived = true`; otherwise ignore (4.11, 8.7). `loadComplete` clears the initial wait; `loadError` sets `message` and clears `recalcInFlight` (4.2). `saveResult` sets the Status_Line message (7.6, 7.7). `crtPrefLoaded` sets `crtEnabled` on startup.

Request ids are generated by the reducer, deterministically: whenever it emits a `recalc` effect it sets `latestRequestId = state.latestRequestId + 1` and `recalcInFlight = true`, and puts that same id in the effect (`{ type: 'recalc', requestId, cells }`). The effect runner in `App.tsx` posts `{ kind: 'recalc', requestId: effect.requestId, cells: effect.cells }` and never invents ids or reads the clock. `loadError` also sets `recalcInFlight = false`, so the Status_Line stops showing `WAIT` and shows the load reason instead.

### Pointer and text input (task 14)

**Click to select (5.9–5.12).** `Grid.tsx` gets an optional `onSelect?: (address: string) => void` prop and calls it from `onClick` on data `<td>` cells only (the corner, column, and row headers have no handler). `App.tsx` passes a handler that dispatches `{ type: 'select', address }` and then, when `ui.helpOpen` is false, calls `rootRef.current?.focus()`; while help is open the HelpView keeps focus for scrolling and the reducer ignores the click anyway. `workbench.css` gives `.rq-grid__cell` `cursor: pointer`. The reducer does all validation (`isValidAddress`), so Grid stays presentational.

**Text normalisation.** `normalizeInsertedText(text: string): string` in `reducer.ts` (pure, exported for tests) replaces `\r\n`, `\n`, `\r`, and `\t` with one space each, then removes U+0000–U+001F, U+007F, and U+0080–U+009F. Every code point that survives passes `isPrintable`, which is what makes Property 25 hold. Runs of spaces are not collapsed.

**Keydown routing.** A pure `routeKeyDown(input): { kind: 'key'; key } | { kind: 'text'; text } | { kind: 'ignore' }` in `reducer.ts` replaces the inline checks in `App.onKeyDown`. Input: `key`, `ctrlKey`, `metaKey`, `altKey`, `altGraph`, `isComposing`. Rules, in order:

1. `metaKey`, or `ctrlKey`/`altKey` without AltGraph → `ignore` (so Ctrl+V and Cmd+V are never prevented and never reach the reducer; the browser then fires `paste`).
2. `isComposing`, or `key` is `Process`, `Unidentified`, or `Dead` → `ignore` (6.12).
3. Arrow, `Enter`, `Escape`, `Backspace`, or a single printable code point → `key`.
4. `key` with two or more code points containing a code point above U+007F → `text` (6.13). All named `KeyboardEvent.key` values are ASCII, so this never captures a named key.
5. Anything else (`Shift`, `Tab`, `F5`, …) → `ignore`.

`App.onKeyDown` dispatches `key` or `insertText` accordingly and calls `preventDefault()` only when the reducer consumes the input (`reducerConsumes` for keys; for text, whenever help is closed).

**Paste (6.8).** A focused non-editable `<div>` does not reliably receive `paste` across browsers, so `App` registers a `document`-level `paste` listener in a `useEffect` (removed on unmount). The handler reads `event.clipboardData?.getData('text/plain')`; if there is no clipboard data or the string is empty it returns without dispatching, else it calls `preventDefault()` and dispatches `{ type: 'insertText', text }`. The page has no editable element, so no target filtering is needed. `dispatch` is stable, and the reducer decides by mode, so the listener needs no current UI state.

**What is and isn't covered.** Covered: pasted text (including text composed in an IME elsewhere and pasted), dead-key accents (the browser reports the composed character, such as `é`, on the following keydown, which takes the existing key path), and multi-code-point key strings (rule 4). Not covered: live IME composition (Chinese, Japanese, Korean input methods) and virtual keyboards that send only `Process`/`Unidentified` keydowns. A focused `<div>` receives no `beforeinput`, `input`, or composition events, so supporting these needs a hidden `<input>` or `<textarea>` that holds focus and forwards its `input` events as `insertText`. That changes focus handling across the Workbench and is left as a known limitation.

### Startup selection (`src/ui/model.ts`)

```typescript
export function initialSheet(saved: Sheet | null): { sheet: Sheet; message: string };
```

Returns the Saved_Sheet when present and valid, else the Demo_Sheet (11.1, 11.2). `App.tsx` reads `localStorage` once, parses it with `storage.parseSheet`, and seeds the reducer, then emits the initial `recalc`.

### Grid, Status, Edit, Menu, Help, Backtest components

- **Grid.tsx**: renders the viewport (default columns A–H, rows 1–20, Requirement 5.2) as a monospace table, green on black (5.1). Each cell shows `cellSummary(results[addr])`: `sharpe.toFixed(2)`, `ERR`, or `''` (5.5). The cursor cell is highlighted (5.6). The viewport comes from `state.viewport`, computed by `model.ts` so the cursor is always visible (5.3).
- **StatusLine.tsx**: renders `statusText(state)` — cursor address, cursor formula, display mode (`WAIT` when `recalcInFlight`), note if present, and the latest message (5.7, 9.1).
- **EditLine.tsx / CommandMenu.tsx / HelpView.tsx**: the bottom line. In ENTRY it shows `editText`; in MENU it shows the command list or the `Y`/`N` prompt; help renders the `FUNCTION_REFERENCE` (all 13 functions with a one-line example) and closes on Escape (7.10).
- **BacktestPanel.tsx**: for an `ok: true` cursor result, shows Sharpe, annual return, turnover, max drawdown and the PnL_Chart (8.1, 8.2); for `ok: false`, shows `SPOOKY_PREFIX + error` (8.3); for an empty cell, shows nothing (8.4). Task 14.3 adds a `loading: boolean` prop: when `loading` is true and there is no result, the panel shows the Loading_Message (`LOADING_MESSAGE` constant, `Loading 10 years × 100 stocks…`) in place of the empty-cell line (8.6). `App` passes `loading = !ui.firstResultReceived && ui.loadFailure === null`, so the normal display returns after the first matching response or a load error (8.7). `firstResultReceived` is a stored flag rather than derived from `results`, because an empty sheet's first response has no results; it starts `false` in `createInitialState`, only a matching `responseReceived` sets it, and nothing resets it.

### Chart geometry (`src/ui/chart.ts`)

```typescript
export interface ChartGeometry { points: Array<{ x: number; y: number }>; zeroY: number }
export function chartGeometry(pnl: number[], width: number, height: number): ChartGeometry;
```

Pure. It forms the cumulative (running-sum) series from `pnl`, downsamples to at most `width` buckets (min/max per bucket so spikes survive), scales y by the series' min and max (with an all-equal series mapping to a flat line at `zeroY`), and returns SVG-space points. `BacktestPanel` renders them as a single `<polyline>` plus a zero reference line — no chart library (8.2). The all-zero `pnl` input maps every point to `zeroY` (8.5).

### Storage (`src/ui/storage.ts`)

```typescript
export function serializeSheet(sheet: Sheet): string;        // JSON of { formula, note } per address
export function parseSheet(text: string): Result<Sheet, string>;
export function saveSheet(sheet: Sheet): Result<void, string>;   // wraps localStorage.setItem
export function loadSheet(): Result<Sheet | null, string>;
export function saveCrtPref(enabled: boolean): void;
export function loadCrtPref(): boolean;
```

One fixed `localStorage` key for the sheet, one for the CRT preference. `saveSheet` catches and reports storage failures (7.7) — the error message is surfaced, never swallowed. `parseSheet` returns an error for malformed JSON or a value that is not a valid sheet (7.9).

## Error Handling

- **Load failure** → `loadError` message in the Status_Line (4.2).
- **Bad formula** → `ERR` in the grid cell (5.5), `SPOOKY_PREFIX + message` in the Status_Line (9.1) and the Backtest_Panel (8.3). Never crashes.
- **Cycle / empty ref / failed ref** → handler-produced messages (4.5–4.7).
- **React render throw** → `ErrorBoundary.tsx` wraps the Backtest_Panel (and other leaf panels) so a render error shows the message in place of the failed component while the Grid stays usable (9.2).
- **No silent catch**: every catch records or surfaces the caught error's message.

## Data Models

- **Matrix** (engine, unchanged): `{ data: Float64Array; nDays; nStocks }`, row-major, `NaN` for missing.
- **MarketData**: the eight validated matrices plus `dates`, `tickers`, `sectorNames`.
- **Sheet**: `Record<Cell_Address, { formula: string; note: string }>`; a cell is empty iff it has no entry (or an empty formula).
- **CellResult / RecalcRequest / RecalcResponse**: as in `protocol.ts` above.
- **UiState / UiAction / Effect**: as in the reducer section above.
- **ChartGeometry**: `{ points: {x,y}[]; zeroY }`.

### Demo sheet (`src/ui/demo.ts`)

Six cells, each with a Note, so cross-referencing is visible (11.3–11.5). The references run B1 → C1 → D1 → F1. A1 and E1 are standalone cells that read only data fields, and no other cell references A1, E1, or F1, which is fine: each still gets its own backtest. All formulas use only Function_Reference names and numeric-literal windows:

| Cell | Formula | Note |
|------|---------|------|
| A1 | `XRANK(CHANGE(close, 5))` | 5-day momentum, cross-sectional rank |
| B1 | `XRANK(-CHANGE(close, 5))` | 5-day reversal (negated momentum) |
| C1 | `SECTOR_DEMEAN(B1, sector)` | reversal, sector-neutralized |
| D1 | `ROLLWMA(C1, 10)` | 10-day weighted smoothing of C1 |
| E1 | `XRANK(-ROLLSTD(returns, 20))` | low-volatility tilt |
| F1 | `ROLLCORR(D1, returns, 20)` | 20-day correlation of D1 with same-day returns |

E1 replaces an earlier `XZSCORE(D1)` (task 14.4, 11.7). A per-day z-score is a positive affine transform of each row, and `backtest` demeans each row and scales it to sum|w| = 1, so `XZSCORE(D1)` produced exactly D1's weights and D1's Sharpe. `XRANK(-ROLLSTD(returns, 20))` ranks the stocks with the lowest 20-day return volatility highest. Its first 20 rows are `NaN` (row 0 of `returns` is `NaN` and the window needs 20 valid values), which `backtest` turns into zero weights.

F1 replaces an earlier `IF(E1 > 0, E1, -E1)` at the user's request. The user's reasoning: using same-day `returns` in F1 is not look-ahead, because `backtest` applies `weights[t]` to `returns[t+1]`, so the signal at day t uses only data known by the close of day t.

A Vitest test loads `public/data/market.json`, runs `handleMessage`, and asserts every demo cell returns `ok: true` (11.6). All six are verified to be valid against the engine semantics: numeric-literal windows, references resolve in dependency order, no cycles.

## Build fixes (Requirement 1)

1. `src/engine/backtest.ts`: change `import { Matrix, createMatrix } from './ast.js'` to a type-only import for `Matrix` (`import { createMatrix } from './ast.js'; import type { Matrix } from './ast.js';`).
2. `src/engine/operators.ts`: make the `Matrix` import type-only.
3. `src/engine/parser.ts`: remove the unused `UnaryOperator` from the import on line 321.
4. `vite.config.ts`: import `defineConfig` from `vitest/config` (not `vite`) so the `test` key type-checks with no new dependency.
5. `tsconfig.app.json` and `tsconfig.node.json`: add `"strict": true` under `compilerOptions` (neither file sets it today), as `tech.md` requires. The user checked that the engine under `--strict` produces no errors beyond the build errors fixed in items 1–4, so `npm run build` must pass with strict on. If strict reveals any further error, the implementer stops and reports it instead of changing engine code (Requirement 1.7).

These are behaviour-preserving; `npm test` must show the same pass/fail set as before, i.e. the 7 Known_Perf_Failures and nothing else (1.5, 2.2). Note that `vitest/config` re-exports Vite's config, so plugins keep working.

### Vitest include scope

`vite.config.ts` currently has no `test.include`, so Vitest uses its default glob (`**/*.{test,spec}.?(c|m)[jt]s?(x)`), which already covers `tests/data/**` and `tests/ui/**`. No include change is required; the design keeps the default and only switches the `defineConfig` import. If a future change narrows `include`, it must list `tests/**` so the new `tests/data` and `tests/ui` suites run.

## Testing Strategy

Dual approach: property tests for input-varying logic, example/unit tests for specific behaviour and edge cases, a few integration/smoke checks for wiring. Property tests use fast-check with at least 100 runs and are tagged `Feature: workbench-ui, Property N: <text>`. No Testing Library or jsdom (Requirement 6.7); the reducer, loader, handler, chart, storage, and formatters are all plain functions.

- **Loader** (`tests/data/`): a small fixture dataset plus property tests for the layout, vwap, returns, sector-code, and corruption-detection properties.
- **Handler** (`tests/engine/recalc.*`): a tiny synthetic MarketData; property tests for result-key coverage, parse-error passthrough, cycle marking, and reference-error propagation; examples for bad windows and backtest throws; the demo integration test against the bundled data.
- **Reducer** (`tests/ui/reducer.*`): examples for every mode transition and property tests for navigation clamping, viewport visibility, edit round-trips, clear, and stale-response discarding.
- **Chart / storage / format** (`tests/ui/`): property tests for chart bounds, sheet serialization round-trip, and status/summary formatting, including the all-zero `pnl` edge case.
- **Task 14 additions**: reducer examples for `select`, `insertText`, `routeKeyDown`, and `firstResultReceived`, Properties 24 and 25 in `tests/ui/reducer.prop.test.ts`, and a `tests/ui/BacktestPanel.test.tsx` render test that uses `renderToStaticMarkup` from `react-dom/server` (the same approach as `tests/ui/StatusLine.test.tsx`, no jsdom).
- **Smoke / review**: build gate (Req 1, 2.1–2.5), no-`any`/no-silent-catch review of new files (2.6), and the engine-imports-nothing-from-ui check (4.13).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties bridge human-readable specifications and machine-verifiable correctness guarantees.*

After prework, several candidate properties were consolidated. Returns-zero/NaN edge handling (3.5) folds into the returns property (Property 2). The response-id check (4.10) folds into the result-coverage property (Property 6). Empty-reference (4.6) and failed-reference (4.7) handling fold into one error-propagation property (Property 9). The leading-`"` case (6.6) folds into the commit property (Property 11). Each remaining property adds unique validation value.

### Property 1: Field conversion layout

*For any* valid Dataset_File value, `buildMarketData` returns Market_Data whose `open`, `high`, `low`, `close`, and `volume` matrices have `nDays` equal to `dates.length` and `nStocks` equal to `tickers.length`, with each `null` stored as `NaN` and each number stored unchanged at index `t * nStocks + i`.

**Validates: Requirements 3.1, 3.2**

### Property 2: Derived fields

*For any* valid Dataset_File value, in the resulting Market_Data every `vwap[t][i]` equals `(high + low + close) / 3` (and is `NaN` when any input is `NaN`), row 0 of `returns` is all `NaN`, and for `t ≥ 1` `returns[t][i]` equals `close[t][i]/close[t-1][i] − 1`, except that it is `NaN` when `close[t-1][i]` is 0 or either close value is `NaN`.

**Validates: Requirements 3.3, 3.4, 3.5**

### Property 3: Sector codes

*For any* valid `sectors` array, the `sector` matrix assigns each stock the integer code of its sector name's position in the ascending lexicographic ordering of the distinct names (codes 0..k−1), and the code for a stock is identical on every day.

**Validates: Requirements 3.6**

### Property 4: Invalid datasets are rejected with a located message

*For any* valid Dataset_File value with exactly one introduced defect (missing key, empty `dates`/`tickers`, `sectors` length mismatch, non-string entry, wrong field row count or row length, or a non-finite non-null entry), `buildMarketData` returns an error result whose message names the offending key and, where applicable, the index.

**Validates: Requirements 3.7**

### Property 5: Parse errors pass through

*For any* set of cell formulas, each cell whose formula `parse` rejects receives a Cell_Result with `ok: false` whose `error` equals the parser's error message for that formula.

**Validates: Requirements 4.4**

### Property 6: One result per request, with the request id

*For any* Recalc_Request, the Recalc_Response has the same `requestId` and its `results` keys equal exactly the set of requested cell addresses.

**Validates: Requirements 4.3, 4.10**

### Property 7: Every cyclic cell is flagged and the rest are evaluated

*For any* set of cell formulas, a cell receives a cycle error if and only if that cell lies on at least one dependency cycle; every cell not on any cycle is evaluated and receives a non-cycle result.

**Validates: Requirements 4.5**

### Property 8: Successful results match the backtest

*For any* single-cell sheet whose formula parses, evaluates, and backtests without error against a given Market_Data, the cell's `ok: true` result carries exactly the `sharpe`, `annualReturn`, `turnover`, `maxDrawdown`, and `pnl` that `backtest(evaluate(formula), returns)` produces.

**Validates: Requirements 4.9**

### Property 9: Reference-error propagation

*For any* acyclic set of cell formulas, a non-cyclic cell's result is `ok: true` if and only if its formula parses and evaluates without error and every cell it references is present, non-empty, and itself `ok: true`; when a referenced cell is empty or absent the error names that cell as empty, and when a referenced cell is `ok: false` the error names that cell as having an error.

**Validates: Requirements 4.6, 4.7**

### Property 10: Navigation stays in bounds and visible

*For any* sequence of arrow-key presses from any starting cursor, after each press the cursor is within A1..Z99, differs from the previous cursor by at most one column and one row, and lies inside the resulting viewport.

**Validates: Requirements 5.3, 5.4**

### Property 11: Formula commit stores verbatim and requests the non-empty cells

*For any* sheet, cursor cell, and typed Edit_Line text, committing with Enter leaves the cursor cell's formula equal to that text when the text is non-whitespace (including text beginning with `"`), makes the cursor cell empty when the text is empty or whitespace only, returns the mode to READY, and emits a `recalc` effect whose cells are exactly the non-empty cells of the resulting sheet.

**Validates: Requirements 6.3, 6.5, 6.6**

### Property 12: Entry escape is a no-op on the sheet

*For any* sheet and typed Edit_Line text, entering ENTRY (via Enter or a printable character), editing the text, and pressing Escape returns to READY and leaves the sheet identical to before.

**Validates: Requirements 6.4**

### Property 13: Printable characters open entry with that character

*For any* single printable character other than `/`, pressing it in READY enters ENTRY with the Edit_Line equal to that character.

**Validates: Requirements 6.2**

### Property 14: Blank clears only the cursor cell

*For any* sheet and cursor, selecting `/B` removes the cursor cell's formula and note, leaves every other cell unchanged, and emits a `recalc` effect.

**Validates: Requirements 7.3**

### Property 15: Clear confirmation

*For any* sheet, `/C` then `Y` yields an empty sheet and a `recalc` effect, while `/C` then `N` and `/C` then Escape leave the sheet unchanged and emit no `recalc` effect.

**Validates: Requirements 7.5**

### Property 16: Unknown menu key keeps the menu open

*For any* key that matches no command, pressing it in MENU leaves the mode MENU and the sheet unchanged and re-shows the valid command keys.

**Validates: Requirements 7.11**

### Property 17: Sheet serialization round-trips

*For any* sheet, `parseSheet(serializeSheet(sheet))` returns an `ok` result whose value equals the original sheet; and *for any* string that is not valid serialized sheet, `parseSheet` returns an error result.

**Validates: Requirements 7.6, 7.9**

### Property 18: Stale responses are discarded

*For any* interleaving of issued Recalc_Requests and delivered Recalc_Responses, the displayed `results` reflect only the response whose `requestId` equals the most recently issued request id; responses with an older id leave `results` unchanged.

**Validates: Requirements 4.11**

### Property 19: Cell summary formatting

*For any* Cell_Result, the Grid summary is the Sharpe formatted to exactly two decimal places when `ok: true`, `ERR` when `ok: false`, and the empty string for a cell with no result.

**Validates: Requirements 5.5**

### Property 20: Error text carries the spooky prefix

*For any* `ok: false` cursor result, the Status_Line and Backtest_Panel error text equals `SPOOKY_PREFIX` immediately followed by the engine's error message.

**Validates: Requirements 8.3, 9.1**

### Property 21: Chart geometry is bounded and well-formed

*For any* `pnl` array and positive `width`/`height`, `chartGeometry` returns points whose coordinates are all finite and within `[0, width] × [0, height]`, with x non-decreasing and at most `2 * width` points; an all-zero (or all-equal) `pnl` maps every point's y to `zeroY`.

**Validates: Requirements 8.2, 8.5**

### Property 22: WAIT preserves navigation

*For any* UI state with a recalc in flight, the displayed mode is `WAIT`, and pressing an arrow key moves the cursor exactly as it would in READY.

**Validates: Requirements 5.8**

### Property 23: CRT toggle is involutive and persisted

*For any* CRT preference, selecting `/T` flips `crtEnabled` and emits a `persistCrt` effect carrying the new value; selecting `/T` twice restores the original value.

**Validates: Requirements 10.2**

### Property 24: Click selects only in READY

*For any* reachable UI state and any valid Cell_Address, dispatching `select` when the mode is READY and help is closed (whether or not a recalc is in flight) sets the cursor to that address, leaves the cursor inside the resulting viewport, changes nothing else except the viewport, and emits no effects; when the mode is ENTRY or MENU, or help is open, the state is unchanged and no effects are emitted.

**Validates: Requirements 5.9, 5.10**

### Property 25: Inserted text equals typing its normalised characters

*For any* UI state in ENTRY and any string `t`, dispatching `insertText(t)` yields the same state and effects as dispatching one `key` action per code point of `normalizeInsertedText(t)`, in order; when the normalised text is empty the state is unchanged.

**Validates: Requirements 6.10, 6.11**
