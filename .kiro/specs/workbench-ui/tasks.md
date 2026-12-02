# Implementation Plan: Workbench UI

## Overview

This plan turns the existing engine into the VisiCalc-style Row-Quant Workbench in five delivery waves:

1. **Wave 1, build fixes:** behaviour-preserving edits and strict mode on, so `npm run build` passes under `"strict": true`.
2. **Wave 2, data and engine worker:** the pure dataset loader, the shared message protocol, the pure recalc handler, and the thin worker entry.
3. **Wave 3, UI core:** pure UI modules (model, format, function reference, demo sheet, storage) and the UI reducer.
4. **Wave 4, UI components and styling:** chart geometry, React components, App wiring to the worker, VisiCalc and CRT CSS, and template cleanup.
5. **Wave 5, docs and steering:** steering amendments and the README formula reference.

From the Wave 1 checkpoint on, every task must leave the repository green (the build fails before all Wave 1 fixes land): `npm run build` with zero errors and `npm test` with no failures other than the 7 Known_Perf_Failures in `tests/engine/performance.test.ts`. Each delivery wave ends with a checkpoint that runs both commands, reports the perf failures without touching that file, commits with `git add src tests .kiro public README.md` (never `git add -A`; Wave 1 also adds a few files by name), then runs `git push` and reports the result. If the push fails, the checkpoint stops and reports the failure; never force-push.

Language: TypeScript (strict rules from `tech.md`), React 19, Vite, Vitest, fast-check. No new dependencies, no `any`, no silent catch blocks. Property tests use fast-check with at least 100 runs and a `Feature: workbench-ui, Property N: <text>` tag. No Testing Library or jsdom.

## Tasks

- [x] 1. Wave 1: Build fixes
  - [x] 1.0 Record the pre-fix test baseline
    - Before any edit, run `npm test` and record the passing and failing test names (expected failures: the 7 Known_Perf_Failures); `npm run build` is expected to fail at this point
    - Change no files
    - _Requirements: 1.5, 2.3_
    - **Baseline (recorded before any Wave 1 edit):**
      - `npm test` (Vitest): Test Files 1 failed | 16 passed (17); Tests 7 failed | 524 passed (531)
      - Per file (pass/fail): ast.test 25/0, backtest.test 75/0, backtest.prop.test 8/0, evaluate.test 93/0, evaluate.prop.test 13/0, graph.test 51/0, graph.prop.test 5/0, integration.test 21/0, operators.test 13/0, operators.prop.test 19/0, operators-cross-sectional.test 21/0, operators-timeseries.test 77/0, parser.test 60/0, parser.prop.test 6/0, print.test 29/0, task10-integration.test 5/0, performance.test 3/7
      - Failing tests (all Known_Perf_Failures, `tests/engine/performance.test.ts > Performance Benchmarks > Full Backtest Pipeline > ...`): "should complete full backtest on 2500 days × 100 stocks in under 100ms", "should profile parser performance", "should profile cross-sectional operators", "should profile time-series operators", "should profile backtest computation", "should profile complex nested expressions", "should handle edge cases efficiently"
      - `npm run build` fails at `tsc -b` with exactly 4 errors:
        - `src/engine/backtest.ts(8,10): error TS1484: 'Matrix' is a type and must be imported using a type-only import when 'verbatimModuleSyntax' is enabled.`
        - `src/engine/operators.ts(8,10): error TS1484: 'Matrix' is a type and must be imported using a type-only import when 'verbatimModuleSyntax' is enabled.`
        - `src/engine/parser.ts(321,40): error TS6196: 'UnaryOperator' is declared but never used.`
        - `vite.config.ts(7,3): error TS2769: No overload matches this call. ... 'test' does not exist in type 'UserConfigExport'.`

  - [x] 1.1 Make the `Matrix` imports type-only in `src/engine/backtest.ts` and `src/engine/operators.ts`
    - Split `import { Matrix, createMatrix } from './ast.js'` (and the equivalent in `operators.ts`) into a value import and an `import type { Matrix }`
    - Change nothing else in either file
    - _Requirements: 1.1, 1.5_

  - [x] 1.2 Remove the unused `UnaryOperator` import from `src/engine/parser.ts`
    - Delete only the `UnaryOperator` specifier on the import near line 321; leave the pre-existing `as any` casts untouched (design decision 8)
    - _Requirements: 1.2, 1.5_

  - [x] 1.3 Import `defineConfig` from `vitest/config` in `vite.config.ts`
    - Keep the React plugin and the existing `test` block; add no `test.include` (the default glob already covers `tests/data` and `tests/ui`)
    - _Requirements: 1.3, 2.5_

  - [x] 1.4 Enable strict mode in `tsconfig.app.json` and `tsconfig.node.json`
    - Add `"strict": true` under `compilerOptions` in both files (neither sets it today); change no other option
    - Run `npm run build` and confirm it passes with strict on
    - If strict reports any error beyond the ones fixed in 1.1–1.3, stop and report the errors by file and line; do not edit engine code to silence them and do not turn strict back off
    - _Requirements: 1.4, 1.6, 1.7_

- [x] 2. Checkpoint: Wave 1 gate
  - Run `npm run build` with strict on and confirm zero TypeScript errors (Requirements 1.4, 1.6)
  - Run `npm test`; report the number of Known_Perf_Failures observed (expected 7) and list any other failing test by name; confirm the pass/fail set matches the baseline recorded in task 1.0 (Requirements 1.5, 2.2, 2.3)
  - Do not modify `tests/engine/performance.test.ts` (Requirement 2.4)
  - Commit with `git add src tests .kiro public README.md vite.config.ts tsconfig.app.json tsconfig.node.json KIRO_JOURNAL.md` then `git commit -m "workbench-ui: wave 1 build fixes and strict mode"`. `git add .kiro` also picks up the uncommitted ts-window-bound-fix status changes (`.kiro/specs/ts-window-bound-fix/tasks.md` and `tasks.meta.json`); the root files are added by name because they sit outside the standard path list; never use `git add -A`
  - Run `git push` and report the result; if the push fails, stop and report it, and never force-push
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Wave 2: Data loader
  - [x] 3.1 Implement `src/data/loader.ts`
    - Export `MarketData`, `LoadError`, the pure `buildMarketData(json: unknown): Result<MarketData, LoadError>`, and `loadMarketData(fetchFn: typeof fetch)`
    - Narrow `unknown` with explicit runtime checks; every error message names the offending key and, where relevant, the index
    - Build `open/high/low/close/volume` with `createMatrix`, `null` → `NaN`, value at `t * nStocks + i`
    - Derive `vwap = (high + low + close) / 3`; `returns` row 0 all `NaN`, else `close[t]/close[t-1] − 1`, `NaN` when `close[t-1]` is 0 or either close is `NaN`
    - Build `sector` as the Sector_Code_Matrix (distinct names sorted ascending, codes 0..k−1, same code on every day) and expose `sectorNames`
    - `loadMarketData` fetches `/data/market.json`, parses JSON, calls `buildMarketData`, and returns a `LoadError` carrying the caught error's message on fetch or parse failure
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 2.6_

  - [x] 3.2 Write unit tests in `tests/data/loader.test.ts`
    - Small hand-written fixture (for example 4 days × 3 stocks)
    - Cases: `null` → `NaN`, value placement at `t * nStocks + i`, vwap values and vwap `NaN` propagation, returns formula including row 0, a zero previous close, and `NaN` closes, sector codes for unsorted and repeated sector names
    - One shape-validation case per defect in Requirement 3.7: missing key, empty `dates`, empty `tickers`, `sectors` length mismatch, non-string entry in `dates`/`tickers`/`sectors`, wrong field row count, wrong row length, non-finite entry (`NaN`, `Infinity`, string); each asserts the message names the key and index
    - `loadMarketData` with an injected fake fetch: success, rejected fetch, and invalid JSON, each without `any`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [x] 3.3 Write property test for field conversion layout in `tests/data/loader.prop.test.ts`
    - Create the arbitrary valid Dataset_File generator (small dates × tickers, entries number or `null`) used by the later loader properties
    - **Property 1: Field conversion layout**
    - **Validates: Requirements 3.1, 3.2**

  - [x] 3.4 Add property test for derived fields to `tests/data/loader.prop.test.ts`
    - Include zero closes and `null` entries in generated data
    - **Property 2: Derived fields**
    - **Validates: Requirements 3.3, 3.4, 3.5**

  - [x] 3.5 Add property test for sector codes to `tests/data/loader.prop.test.ts`
    - **Property 3: Sector codes**
    - **Validates: Requirements 3.6**

  - [x] 3.6 Add property test for located rejection of invalid datasets to `tests/data/loader.prop.test.ts`
    - Generate a valid dataset, inject exactly one defect from the Requirement 3.7 list, and assert the error names the key and index
    - **Property 4: Invalid datasets are rejected with a located message**
    - **Validates: Requirements 3.7**

- [x] 4. Wave 2: Protocol, recalc handler, and worker
  - [x] 4.1 Create `src/engine/protocol.ts`
    - Types only: `CellInput`, `RecalcRequest`, `CellResult`, `RecalcResponse`, `LoadComplete`, `LoadError` message, `WorkerInbound`, `WorkerOutbound`, exactly as in the design
    - No imports from `src/ui/` and no runtime code
    - _Requirements: 4.10, 4.13_

  - [x] 4.2 Implement the pure handler `handleMessage(market, request)` in `src/engine/recalc.ts`
    - Parse each cell; record parser error messages verbatim for failures
    - Build a `DependencyGraph` from parsed cells; if `getEvaluationOrder()` returns a `CycleError`, find every cyclic cell with a pure Tarjan SCC helper over the `extractCellReferences` map (component size > 1 or self-reference), `removeCell` each one, and call `getEvaluationOrder()` again; every cyclic cell gets `Circular dependency: <cell> is part of a cycle (A1 -> B1 -> A1)`. Do not rely on removing only the reported cycle (it misses cycles that share a removed cell)
    - Skip entries of the evaluation order that are not parsed, non-cyclic request cells (the order also lists referenced-but-undefined cells)
    - Evaluate the remaining cells in order; before evaluating, emit `Cell <ref> is empty` for a reference absent from the request and `Depends on <ref>, which has an error` for a reference whose result is `ok: false`
    - Call `backtest(matrix, market.data.returns)` in a try/catch that records the caught error's message; on success record `sharpe`, `annualReturn`, `turnover`, `maxDrawdown`, and `pnl` as `number[]`
    - Return exactly one result per requested cell and echo `requestId`; touch no worker globals; leave `graph.ts`, `evaluate.ts`, and `backtest.ts` unchanged
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.12, 2.6_

  - [x] 4.3 Write unit tests in `tests/engine/recalc.test.ts`
    - Use a small synthetic `MarketData` (built with `buildMarketData` from a fixture)
    - Cases: `ok: true` results whose metrics match a direct `backtest(evaluate(...))` call; parse errors carry the parser message; two disjoint cycles plus a self-reference mark every cycle cell; two cycles sharing a cell (`A1 = B1 + C1`, `B1 = A1`, `C1 = A1`) mark A1, B1, and C1 while an unrelated cell still evaluates; a cell downstream of a cycle reports the failed dependency; empty references name the empty cell; failed dependencies name the failed cell; a dimension mismatch (a `MarketData` whose `returns` shape differs from the fields) makes `backtest` throw and is caught as `ok: false` while other cells still get results; a non-literal window reports the evaluator error; the response echoes each distinct `requestId` (older and newer ids are returned unchanged so the UI can discard stale ones)
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.12_

  - [x] 4.4 Write property test for parse-error passthrough in `tests/engine/recalc.prop.test.ts`
    - Create the arbitrary sheet generator (cell addresses from a small pool, formulas mixing data fields, cell references, operators, and invalid strings) used by the later handler properties
    - **Property 5: Parse errors pass through**
    - **Validates: Requirements 4.4**

  - [x] 4.5 Add property test for result coverage and request id to `tests/engine/recalc.prop.test.ts`
    - **Property 6: One result per request, with the request id**
    - **Validates: Requirements 4.3, 4.10**

  - [x] 4.6 Add property test for cycle marking to `tests/engine/recalc.prop.test.ts`
    - Compute the expected cyclic set independently in the test (strongly connected components with more than one node, or a self-loop) and compare
    - **Property 7: Every cyclic cell is flagged and the rest are evaluated**
    - **Validates: Requirements 4.5**

  - [x] 4.7 Add property test for successful results matching the backtest to `tests/engine/recalc.prop.test.ts`
    - **Property 8: Successful results match the backtest**
    - **Validates: Requirements 4.9**

  - [x] 4.8 Add property test for reference-error propagation to `tests/engine/recalc.prop.test.ts`
    - **Property 9: Reference-error propagation**
    - **Validates: Requirements 4.6, 4.7**

  - [x] 4.9 Implement the worker entry `src/engine/worker.ts`
    - On start call `loadMarketData(fetch)` once; post `loadError` with the reason on failure, else store the `MarketData` and post `loadComplete` with `dates` and `tickers`
    - `onmessage` passes each `RecalcRequest` to `handleMessage` and posts the response; a request that arrives before load completes is kept as `pending` (newest wins) and handled right after `loadComplete` is posted, so the startup recalc is not lost
    - Type the worker scope without `any` so `tsc -b` passes under the existing `["ES2023", "DOM"]` lib setting
    - _Requirements: 4.1, 4.2, 4.12, 4.13_

  - [x] 4.10 Write unit test for the engine import boundary in `tests/engine/boundary.test.ts`
    - Read every `src/engine/*.ts` file with `node:fs` and assert none imports from `../ui`, `src/ui`, or `react`
    - _Requirements: 4.13_

- [x] 5. Checkpoint: Wave 2 gate
  - Run `npm run build` (zero errors) and `npm test`; report the number of Known_Perf_Failures observed and list any other failing test by name
  - Do not modify `tests/engine/performance.test.ts`; confirm `package.json` has no new dependencies
  - Commit with `git add src tests .kiro public README.md` then `git commit -m "workbench-ui: wave 2 data loader and engine worker"`; never `git add -A`
  - Run `git push` and report the result; if the push fails, stop and report it, and never force-push
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 6. Wave 3: Pure UI modules
  - [x] 6.0 Fix max/min parsing (user-approved engine change)
    - Parser (`src/engine/parser.ts`): when a function call is named `max` or `min` with exactly 2 arguments, produce `BinaryOp` with op `max`/`min` (left = arg 0, right = arg 1) instead of a `FunctionCall`. With any other argument count, return a parse error saying it takes exactly 2 arguments (e.g. "max takes exactly 2 arguments, got 1"), with position info like other parse errors
    - Keep the printer's function-call form (`max(a, b)`) in `src/engine/ast.ts` so it round-trips
    - Remove the max/min exclusion from the parser round-trip property test (`tests/engine/parser.prop.test.ts`) so the generator now covers `BinaryOp` max/min. Don't lower `numRuns`
    - Add unit tests that go through parse then evaluate: `max(close, open)` and `min(close, open)` equal the element-wise `ops.max_op`/`min_op` result; `NaN` in either operand propagates to `NaN` (per `semantics.md`); `max(close)` and `min(close, open, high)` give the argument-count parse error
    - Add one line to `.kiro/specs/formula-engine/requirements.md` noting that max/min are written in function-call form `max(a, b)` and parse to the binary operators
    - In `src/ui/functions.ts`: add `max` and `min` back to the operator/function reference used by `/?` help (examples `max(close, open)`, `min(close, open)` that parse and evaluate), drop the "known bug"/exclusion comment, and update `tests/ui/functions.test.ts` if it asserts the exclusion
    - Run `npm test` and `npm run build`; the only allowed failures are the 7 known wall-clock tests in `tests/engine/performance.test.ts`
    - Commit as its own commit: stage only the engine fix files (`src/engine/parser.ts`, any `src/engine` change, `tests/engine/*`, `.kiro/specs/formula-engine/requirements.md`) by name, with message "Fix max/min parsing". Do NOT include the uncommitted wave 3 UI files (`src/ui/*`, `tests/ui/*`) in this commit; leave the `src/ui/functions.ts` change uncommitted for the wave 3 commit. Do not push
    - _Requirements: engine fix approved by user; supports Function_Reference in Requirement 7 (/? help)_

  - [x] 6.1 Implement `src/ui/model.ts`
    - Types `Cell { formula; note }`, `Sheet`, `Mode`; Cell_Address parse and format (A–Z, 1–99); `moveCursor(address, direction)` clamped to A1..Z99; `scrollViewport(viewport, cursor)` keeping the cursor visible with the default viewport A–H × 1–20; `nonEmptyCells(sheet): CellInput[]`
    - No React imports
    - _Requirements: 5.2, 5.3, 5.4, 6.3_

  - [x] 6.2 Implement `src/ui/format.ts`
    - `SPOOKY_PREFIX` = `👻 The spirits reject this formula: `; `cellSummary(result | undefined)` → `sharpe.toFixed(2)`, `ERR`, or `''`; `errorText(message)`; `displayMode(mode, recalcInFlight)` returning `WAIT` while a recalc is in flight; `statusText` taking a plain input struct (cursor, formula, note, display mode, message, cursor result) so `format.ts` does not depend on `reducer.ts`; metric formatters for Sharpe, annual return, turnover, and max drawdown
    - _Requirements: 4.2, 5.5, 5.7, 5.8, 8.1, 8.3, 9.1_

  - [x] 6.3 Implement `src/ui/functions.ts`
    - `FUNCTION_REFERENCE`: the 13 engine functions (XRANK, XZSCORE, XSCALE, SECTOR_DEMEAN, LAG, CHANGE, ROLLMEAN, ROLLSUM, ROLLSTD, ROLLRANK, ROLLWMA, ROLLCORR, IF), each with a one-line example that uses numeric-literal windows
    - `MENU_COMMANDS` describing `/B /C /S /L /T /?` for the help view and menu prompt
    - _Requirements: 7.1, 7.10_

  - [x] 6.4 Implement `src/ui/demo.ts` and add `initialSheet(saved)` to `src/ui/model.ts`
    - `DEMO_SHEET` with the six cells A1–F1 and their Notes from the design table, including F1 = `ROLLCORR(D1, returns, 20)` with the Note `20-day correlation of D1 with same-day returns`
    - `initialSheet(saved: Sheet | null)` returns the saved sheet when present, else the Demo_Sheet, plus a Status_Line message
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5_

  - [x] 6.5 Implement `src/ui/storage.ts`
    - Pure `serializeSheet` / `parseSheet(text): Result<Sheet, string>` that rejects malformed JSON and values that are not a valid sheet (bad address, non-string formula or note)
    - `saveSheet`, `loadSheet`, `saveCrtPref`, `loadCrtPref` wrapping `localStorage` with one fixed key each; every catch returns or reports the caught error's message
    - _Requirements: 7.6, 7.7, 7.8, 7.9, 10.2, 2.6_

  - [x] 6.6 Write property test for cell summary formatting in `tests/ui/format.prop.test.ts`
    - **Property 19: Cell summary formatting**
    - **Validates: Requirements 5.5**

  - [x] 6.7 Add property test for the spooky error prefix to `tests/ui/format.prop.test.ts`
    - **Property 20: Error text carries the spooky prefix**
    - **Validates: Requirements 8.3, 9.1**

  - [x] 6.8 Write unit tests in `tests/ui/model.test.ts` and `tests/ui/functions.test.ts`
    - Model: address round trip, clamping at A1 and Z99, viewport scrolling at each edge, `nonEmptyCells` skips whitespace formulas, `initialSheet` with and without a saved sheet
    - Functions: exactly the 13 names plus `max` and `min` (added by task 6.0), and every example parses with `parse` from `src/engine/parser.ts`
    - _Requirements: 5.2, 5.3, 5.4, 7.10, 11.1, 11.2_

  - [x] 6.9 Write property test for sheet serialization in `tests/ui/storage.prop.test.ts`
    - **Property 17: Sheet serialization round-trips**
    - **Validates: Requirements 7.6, 7.9**

  - [x] 6.10 Write the demo sheet integration test in `tests/engine/demo.test.ts`
    - Read `public/data/market.json` with `node:fs`, run `buildMarketData`, send every `DEMO_SHEET` cell through `handleMessage`, and assert every result is `ok: true`
    - Assert every demo cell has a non-empty Note, at least one cell beyond A1–D1 references another demo cell, and every function name used appears in `FUNCTION_REFERENCE`
    - _Requirements: 11.3, 11.4, 11.5, 11.6_

- [x] 7. Wave 3: UI reducer
  - [x] 7.1 Implement `uiReducer` in `src/ui/reducer.ts`
    - `UiState`, `UiAction`, `Effect` as in the design; returns `{ state, effects }` and never touches `localStorage`, the worker, or the clock
    - Implement every transition in the design's key table: arrow navigation (also while `recalcInFlight`), Enter and printable keys into ENTRY, ENTRY edit/Backspace/Enter/Escape, `/` menu with `B C S L T ?`, `/C` Y/N/Escape confirmation, unknown menu key, help Escape
    - Whenever a `recalc` effect is emitted, set `latestRequestId = state.latestRequestId + 1` and `recalcInFlight = true`, and carry that id in the effect (`{ type: 'recalc', requestId, cells }`); `responseReceived` applies results only when ids match
    - Handle `loadComplete`, `loadError` (sets the message and clears `recalcInFlight`), `sheetLoaded`, `saveResult`, and `crtPrefLoaded`
    - _Requirements: 4.2, 4.11, 5.4, 5.8, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 10.2_

  - [x] 7.2 Write unit tests in `tests/ui/reducer.test.ts`
    - Navigation: each arrow, clamping at the edges, viewport scroll
    - Edit: Enter opens ENTRY with the current formula, a printable key opens ENTRY with that character, Backspace edits
    - Commit: stores the formula, empty/whitespace removes the cell, leading `"` stored verbatim, emits `recalc` with all non-empty cells
    - Cancel: Escape in ENTRY leaves the sheet unchanged
    - Menu: `/` opens MENU listing the commands, Escape closes it, `/B`, `/C` then `Y`, `N`, and Escape, `/S` emits `save`, `saveResult` success and failure messages, `/L` emits `load`, `sheetLoaded` replaces the sheet and emits `recalc`, a failed load message leaves the sheet unchanged, `/?` opens help and Escape closes it, `/T` toggles CRT and emits `persistCrt`, an unknown key stays in MENU
    - Worker messages: stale `responseReceived` ignored, matching one applied, `loadError` sets the message and clears `recalcInFlight`, each `recalc` effect carries the new `latestRequestId`
    - _Requirements: 4.2, 4.11, 5.4, 5.8, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 10.2_

  - [x] 7.3 Write property test for navigation in `tests/ui/reducer.prop.test.ts`
    - Create the arbitrary `UiState` and sheet generators used by the later reducer properties
    - **Property 10: Navigation stays in bounds and visible**
    - **Validates: Requirements 5.3, 5.4**

  - [x] 7.4 Add property test for formula commit to `tests/ui/reducer.prop.test.ts`
    - **Property 11: Formula commit stores verbatim and requests the non-empty cells**
    - **Validates: Requirements 6.3, 6.5, 6.6**

  - [x] 7.5 Add property test for entry escape to `tests/ui/reducer.prop.test.ts`
    - **Property 12: Entry escape is a no-op on the sheet**
    - **Validates: Requirements 6.4**

  - [x] 7.6 Add property test for printable keys opening entry to `tests/ui/reducer.prop.test.ts`
    - **Property 13: Printable characters open entry with that character**
    - **Validates: Requirements 6.2**

  - [x] 7.7 Add property test for `/B` to `tests/ui/reducer.prop.test.ts`
    - **Property 14: Blank clears only the cursor cell**
    - **Validates: Requirements 7.3**

  - [x] 7.8 Add property test for `/C` confirmation to `tests/ui/reducer.prop.test.ts`
    - **Property 15: Clear confirmation**
    - **Validates: Requirements 7.5**

  - [x] 7.9 Add property test for unknown menu keys to `tests/ui/reducer.prop.test.ts`
    - **Property 16: Unknown menu key keeps the menu open**
    - **Validates: Requirements 7.11**

  - [x] 7.10 Add property test for stale responses to `tests/ui/reducer.prop.test.ts`
    - Generate interleavings of commits (which emit `recalc`) and responses with arbitrary ids
    - **Property 18: Stale responses are discarded**
    - **Validates: Requirements 4.11**

  - [x] 7.11 Add property test for navigation during WAIT to `tests/ui/reducer.prop.test.ts`
    - Use `displayMode` from `format.ts` for the displayed-mode check
    - **Property 22: WAIT preserves navigation**
    - **Validates: Requirements 5.8**

  - [x] 7.12 Add property test for the CRT toggle to `tests/ui/reducer.prop.test.ts`
    - **Property 23: CRT toggle is involutive and persisted**
    - **Validates: Requirements 10.2**

- [x] 8. Checkpoint: Wave 3 gate
  - Run `npm run build` (zero errors) and `npm test`; report the number of Known_Perf_Failures observed and list any other failing test by name
  - Do not modify `tests/engine/performance.test.ts`; confirm `package.json` has no new dependencies
  - Commit with `git add src tests .kiro public README.md` then `git commit -m "workbench-ui: wave 3 UI core and reducer"`; never `git add -A`
  - Run `git push` and report the result; if the push fails, stop and report it, and never force-push
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 9. Wave 4: Chart and components
  - [x] 9.1 Implement `chartGeometry(pnl, width, height)` in `src/ui/chart.ts`
    - Running sum of `pnl`, min/max downsampling to at most `width` buckets (at most `2 * width` points), y scaled by series min and max, all-equal series mapped to a flat line at `zeroY`, `NaN` entries treated so every output coordinate is finite
    - _Requirements: 8.2, 8.5_

  - [x] 9.2 Write unit tests in `tests/ui/chart.test.ts`
    - All-zero `pnl` maps every y to `zeroY`; empty `pnl`; single element; a long series is downsampled and a single spike survives; points stay inside the box
    - _Requirements: 8.2, 8.5_

  - [x] 9.3 Write property test for chart geometry in `tests/ui/chart.prop.test.ts`
    - **Property 21: Chart geometry is bounded and well-formed**
    - **Validates: Requirements 8.2, 8.5**

  - [x] 9.4 Implement `src/ui/ErrorBoundary.tsx`
    - Class component that renders the caught error's message in place of its children and logs the error (no silent catch)
    - _Requirements: 9.2, 2.6_

  - [x] 9.5 Implement `src/ui/Grid.tsx`
    - Monospace table of the current viewport with column letters and row numbers, each cell showing `cellSummary(results[addr])`, the cursor cell highlighted via a CSS class
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 5.6_

  - [x] 9.6 Implement `src/ui/StatusLine.tsx`
    - Renders `statusText(...)`: cursor address, formula, display mode (`WAIT` while in flight), Note, latest message, and `SPOOKY_PREFIX` + error for an `ok: false` cursor cell
    - _Requirements: 4.2, 5.7, 5.8, 9.1_

  - [x] 9.7 Implement `src/ui/EditLine.tsx`, `src/ui/CommandMenu.tsx`, and `src/ui/HelpView.tsx`
    - EditLine shows `editText` in ENTRY; CommandMenu shows the `B C S L T ?` list, the `/C` `Y`/`N` prompt, and the valid keys after an unknown key; HelpView lists every `FUNCTION_REFERENCE` entry with its example plus `MENU_COMMANDS`
    - _Requirements: 6.1, 6.2, 7.1, 7.4, 7.10, 7.11_

  - [x] 9.8 Implement `src/ui/BacktestPanel.tsx`
    - `ok: true`: Sharpe, annual return, turnover, max drawdown, and an inline SVG `<polyline>` from `chartGeometry` plus a zero reference line, with no chart library
    - `ok: false`: `SPOOKY_PREFIX` + error; empty cell: no metrics and no chart
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

- [x] 10. Wave 4: Styling, App wiring, and cleanup
  - [x] 10.1 Create `src/ui/workbench.css`
    - Black background, green monospace text, status line at top, edit line at bottom, highlighted cursor cell, panel layout; text-to-background contrast of at least 7:1
    - _Requirements: 5.1, 5.6_

  - [x] 10.2 Create `src/ui/crt.css`
    - Scanline overlay and flicker animation applied under a `.crt` class on the Workbench root, with `pointer-events: none` and contrast of at least 7:1 preserved; a `@media (prefers-reduced-motion: reduce)` rule disables the flicker
    - _Requirements: 10.1, 10.3_

  - [x] 10.3 Implement `src/ui/App.tsx` and wire it into `src/main.tsx`
    - `useReducer` around `uiReducer`; seed the sheet from `loadSheet()` + `initialSheet()` and the CRT preference from `loadCrtPref()`, then emit the initial `recalc`
    - Create the worker with `new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' })`; map `loadComplete`, `loadError`, and `recalcResult` messages to reducer actions
    - Effect runner: `recalc` posts a `RecalcRequest` with the effect's `requestId` and `cells`; `save` calls `saveSheet` and dispatches `saveResult`; `load` calls `loadSheet` and dispatches `sheetLoaded` or a not-found / error message; `persistCrt` calls `saveCrtPref`
    - Global `keydown` listener dispatches `{ type: 'key', key }` and prevents default for keys the reducer handles
    - Render StatusLine, Grid, EditLine/CommandMenu/HelpView, and BacktestPanel, wrapping each panel other than the Grid in `ErrorBoundary`; toggle the `.crt` class from `crtEnabled`; import `workbench.css` and `crt.css`
    - Point `src/main.tsx` at `./ui/App`, delete the template `src/App.tsx` and `src/App.css`, and reduce `src/index.css` to global resets that do not conflict with the Workbench styles
    - _Requirements: 4.1, 4.2, 4.11, 4.13, 7.6, 7.7, 7.8, 7.9, 9.2, 10.2, 11.1, 11.2_

  - [x] 10.4 Remove unused Vite template leftovers
    - Grep the repository (excluding `node_modules`) for each candidate first; delete only files that are template assets with no remaining reference: `src/assets/hero.png`, `src/assets/react.svg`, `src/assets/vite.svg`, `public/icons.svg`
    - Keep `public/favicon.svg` (referenced by `index.html`)
    - _Requirements: 2.1_

- [x] 11. Checkpoint: Wave 4 gate
  - Run `npm run build` (zero errors) and `npm test`; report the number of Known_Perf_Failures observed and list any other failing test by name
  - Do not modify `tests/engine/performance.test.ts`; confirm `package.json` has no new dependencies
  - Commit with `git add src tests .kiro public README.md` then `git commit -m "workbench-ui: wave 4 components, styling, and app wiring"`; never `git add -A`
  - Run `git push` and report the result; if the push fails, stop and report it, and never force-push
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 12. Wave 5: Steering and documentation
  - [x] 12.1 Amend `.kiro/steering/product.md`
    - Remove natural-language mode from the core experience, add it to out of scope, and list `/T` (CRT toggle) among the `/` commands
    - _Requirements: 12.1_

  - [x] 12.2 Amend `.kiro/steering/tech.md`
    - State that the `/api/translate` serverless function is deferred and that deployment is currently a static site only
    - _Requirements: 12.2_

  - [x] 12.3 Amend `.kiro/steering/structure.md`
    - Drop the `api/translate.ts` line; add `src/engine/protocol.ts`, `src/engine/recalc.ts`, `src/data/loader.ts`, and the `src/ui/` modules; note that `tests/data` and `tests/ui` mirror `src/data` and `src/ui`
    - _Requirements: 12.4_

  - [x] 12.4 Update `README.md`
    - Add a screenshot placeholder
    - Add a formula reference: every data field (`open`, `high`, `low`, `close`, `volume`, `vwap`, `returns`, `sector`) with a one-line example, a note that `vwap` is the typical price `(high + low + close) / 3` and not a true volume-weighted price, every operator (`+ - * /`, comparisons `< > <= >= ==`, unary `-`, `abs sign log sqrt`, `max min`) with an example (`max` and `min` use function-call form, `max(close, open)` and `min(close, open)`), and all Function_Reference entries (the 13 functions plus `max` and `min`) with the same examples as `src/ui/functions.ts`
    - Add the keyboard flow and the `/B /C /S /L /T /?` commands
    - _Requirements: 12.3_

- [x] 13. Final checkpoint and summary
  - Run `npm run build` (zero errors) and `npm test`; report the number of Known_Perf_Failures observed and list any other failing test by name
  - Confirm `tests/engine/performance.test.ts` and the dependency lists in `package.json` are unchanged across the feature (`git diff` against the commit before Wave 1)
  - Search the files added by this feature for `any` types and for catch blocks that discard the caught error; fix any finding
  - Commit with `git add src tests .kiro public README.md` then `git commit -m "workbench-ui: wave 5 docs and steering"`; never `git add -A`
  - Run `git push` and report the result; if the push fails, stop and report it, and never force-push
  - Summarize what shipped per wave, the final test counts, and any open issues
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

- [ ] 14. UI fixes: click, paste, loading message, demo E1
  - [x] 14.1 Click to select a cell
    - `src/ui/reducer.ts`: add the action `{ type: 'select'; address: string }` to `UiAction`. In READY (including while `recalcInFlight`, i.e. WAIT) with help closed, set `cursor = address` and `viewport = scrollViewport(viewport, address)`, no effects. An address failing `isValidAddress` from `model.ts` is a no-op. In ENTRY, MENU, or with `helpOpen`, return the state unchanged so typed text is never lost
    - `src/ui/Grid.tsx`: add an optional `onSelect?: (address: string) => void` prop, called from `onClick` on data `<td>` cells only (no handler on the corner, column, or row headers)
    - `src/ui/App.tsx`: pass `onSelect` to `Grid`; the handler dispatches `select` and, when `ui.helpOpen` is false, calls `rootRef.current?.focus()` so keyboard focus stays on `.rq-workbench`
    - `src/ui/workbench.css`: `cursor: pointer` on `.rq-grid__cell`
    - Unit tests in `tests/ui/reducer.test.ts`: READY moves the cursor and scrolls (for example `select('M30')` from A1), READY with `recalcInFlight` also moves, invalid addresses (`'a1'`, `'AA1'`, `'A100'`, `''`) are no-ops, ENTRY / MENU root / MENU confirmClear / help open leave the state unchanged and emit no effects
    - Property test in `tests/ui/reducer.prop.test.ts`, reusing the existing `UiState` arbitrary: **Property 24: Click selects only in READY** (at least 100 runs, tagged `Feature: workbench-ui, Property 24: ...`)
    - _Requirements: 5.9, 5.10, 5.11, 5.12; Property 24_

  - [x] 14.2 Paste and non-keydown text input
    - `src/ui/reducer.ts`: export the pure `normalizeInsertedText(text)` (`\r\n`, `\n`, `\r`, `\t` → one space each; then remove U+0000–U+001F, U+007F, U+0080–U+009F; spaces not collapsed). Add `{ type: 'insertText'; text: string }`: READY with non-empty normalised text → ENTRY with `editText` = normalised text (a leading `/` does not open the menu); ENTRY → append; MENU, help open, or empty normalised text → unchanged
    - `src/ui/reducer.ts`: export the pure `routeKeyDown({ key, ctrlKey, metaKey, altKey, altGraph, isComposing })` returning `key` / `text` / `ignore` per the design's keydown routing rules (Ctrl/Meta without AltGraph and `Process`/`Unidentified`/`Dead`/composing → `ignore`; multi-code-point non-ASCII `key` → `text`)
    - `src/ui/App.tsx`: use `routeKeyDown` in `onKeyDown` (dispatch `key` or `insertText`; `preventDefault()` only when the reducer consumes the input; never for Ctrl/Cmd+V). Add a `document`-level `paste` listener in a `useEffect` with cleanup: read `event.clipboardData?.getData('text/plain')`, return without dispatching when missing or empty, else `preventDefault()` and dispatch `insertText`
    - Keep the design's limitation note: live IME composition and `Process`-only virtual keyboards are not supported without a hidden input; add no hidden input in this task
    - Unit tests in `tests/ui/reducer.test.ts`: `insertText` in READY (replaces the cursor formula in the Edit_Line, `'/B'` opens ENTRY not MENU), in ENTRY (appends), in MENU and with help open (unchanged), normalisation (`'a\r\nb'` → `'a b'`, `'a\tb'` → `'a b'`, `'a\u0007b'` → `'ab'`, `'\n'` → `' '`, `'\u0000'` → no-op); `routeKeyDown` for Ctrl+V, Meta+V, AltGraph character, `Process`, `Unidentified`, `Dead`, composing, `'é'`, `'e\u0301'`, `Shift`, `Enter`
    - Property test in `tests/ui/reducer.prop.test.ts`: **Property 25: Inserted text equals typing its normalised characters** (generate strings mixing printable text, `\r\n`, `\n`, `\t`, and other control characters; at least 100 runs)
    - _Requirements: 6.8, 6.9, 6.10, 6.11, 6.12, 6.13; Property 25_

  - [x] 14.3 Loading message in the Backtest_Panel
    - `src/ui/reducer.ts`: add `firstResultReceived: boolean` to `UiState`, `false` in `createInitialState`, set to `true` only by a `responseReceived` whose `requestId` matches `latestRequestId`; nothing resets it
    - `src/ui/BacktestPanel.tsx`: export `LOADING_MESSAGE = 'Loading 10 years × 100 stocks…'`; add a `loading: boolean` prop; when `loading` is true and `result` is undefined, render the Loading_Message in place of the empty-cell line; ok and error displays are unchanged
    - `src/ui/App.tsx`: pass `loading={!ui.firstResultReceived && ui.loadFailure === null}`
    - Add `firstResultReceived` to the `UiState` arbitrary in `tests/ui/reducer.prop.test.ts` and to any hand-built `UiState` in `tests/ui/reducer.test.ts`
    - Unit tests in `tests/ui/reducer.test.ts`: `false` initially and after `loadComplete`; a stale `responseReceived` keeps it `false`; a matching one sets it `true`; a later `recalc` keeps it `true`; after `loadError` the `loading` expression is false
    - Render test in the new `tests/ui/BacktestPanel.test.tsx` with `renderToStaticMarkup` from `react-dom/server` (as `tests/ui/StatusLine.test.tsx` does): loading (shows the Loading_Message, no empty-cell line), empty (`loading` false, shows the empty-cell line), ok (metrics and `<polyline>`, no Loading_Message), error (`SPOOKY_PREFIX` + message)
    - _Requirements: 8.4, 8.6, 8.7_

  - [x] 14.4 Replace demo cell E1
    - `src/ui/demo.ts`: E1 = `XRANK(-ROLLSTD(returns, 20))` with Note `low-volatility tilt`; update the header comment to say references run B1 → C1 → D1 → F1 and that A1 and E1 read only data fields
    - `design.md` already has the new demo table and reference-chain wording; change it only if the implementation differs
    - `tests/engine/demo.test.ts` asserts neither E1's formula nor a reference count that this changes (the "beyond A1–D1" check still passes through F1); edit it only if it fails. Every demo cell must still return `ok: true` on the bundled data; report the E1 Sharpe from the `[demo] E1 ...` console line
    - `README.md` does not list the demo cells today; update it only if a demo-cell listing exists when the task runs
    - _Requirements: 11.3, 11.4, 11.5, 11.6, 11.7_

  - [-] 14.5 Checkpoint: build, test, and commit the UI fixes
    - Run `npm run build` (zero errors) and `npm test`; the only allowed failures are the Known_Perf_Failures in `tests/engine/performance.test.ts`; report their count and list any other failing test by name
    - Do not modify `tests/engine/performance.test.ts`; confirm `package.json` has no new dependencies
    - Stage with `git add src tests .kiro public README.md` (never `git add -A`) and commit once with message `workbench-ui: click to select, paste, loading message, demo E1`. Do NOT push
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

## Notes

- All tasks are required; there are no optional sub-tasks. Property tests are required as requested.
- "Wave 1" to "Wave 5" in task titles are delivery waves, each ending at a checkpoint. The JSON below uses finer scheduling waves; property tests that append to the same file sit in separate scheduling waves.
- The Wave 1 commit adds `vite.config.ts`, `tsconfig.app.json`, `tsconfig.node.json`, and `KIRO_JOURNAL.md` by name because the standard path list (`src tests .kiro public README.md`) does not cover them. `.kiro` in that list also commits the pending ts-window-bound-fix status changes. Later waves use only the standard path list.
- Every checkpoint pushes after its commit. A failed push stops the plan for a report; force-push is never used.
- Demo cell F1 = `ROLLCORR(D1, returns, 20)` uses same-day returns without look-ahead, because `backtest` applies `weights[t]` to `returns[t+1]`.
- Each task references requirement clauses for traceability; each property sub-task names its design property.
- Task 14 bundles each fix with its tests (the user asked for one leaf task per fix). Tasks 14.1–14.3 all edit `src/ui/reducer.ts`, `src/ui/App.tsx`, and the reducer test files, so they run in sequence; 14.4 touches only the demo files and runs alongside 14.1. Unlike the wave checkpoints, the 14.5 checkpoint does not push.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.0"] },
    { "id": 1, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2"] },
    { "id": 4, "tasks": ["3.1", "4.1"] },
    { "id": 5, "tasks": ["3.2", "3.3", "4.2"] },
    { "id": 6, "tasks": ["3.4", "4.3", "4.4", "4.9"] },
    { "id": 7, "tasks": ["3.5", "4.5", "4.10"] },
    { "id": 8, "tasks": ["3.6", "4.6"] },
    { "id": 9, "tasks": ["4.7"] },
    { "id": 10, "tasks": ["4.8"] },
    { "id": 11, "tasks": ["5"] },
    { "id": 12, "tasks": ["6.0"] },
    { "id": 13, "tasks": ["6.1", "6.2", "6.3"] },
    { "id": 14, "tasks": ["6.4", "6.5", "6.6"] },
    { "id": 15, "tasks": ["6.7", "6.8", "6.9", "6.10", "7.1"] },
    { "id": 16, "tasks": ["7.2", "7.3"] },
    { "id": 17, "tasks": ["7.4"] },
    { "id": 18, "tasks": ["7.5"] },
    { "id": 19, "tasks": ["7.6"] },
    { "id": 20, "tasks": ["7.7"] },
    { "id": 21, "tasks": ["7.8"] },
    { "id": 22, "tasks": ["7.9"] },
    { "id": 23, "tasks": ["7.10"] },
    { "id": 24, "tasks": ["7.11"] },
    { "id": 25, "tasks": ["7.12"] },
    { "id": 26, "tasks": ["8"] },
    { "id": 27, "tasks": ["9.1", "9.4", "9.5", "9.6", "9.7", "10.1", "10.2"] },
    { "id": 28, "tasks": ["9.2", "9.3", "9.8"] },
    { "id": 29, "tasks": ["10.3"] },
    { "id": 30, "tasks": ["10.4"] },
    { "id": 31, "tasks": ["11"] },
    { "id": 32, "tasks": ["12.1", "12.2", "12.3", "12.4"] },
    { "id": 33, "tasks": ["13"] },
    { "id": 34, "tasks": ["14.1", "14.4"] },
    { "id": 35, "tasks": ["14.2"] },
    { "id": 36, "tasks": ["14.3"] },
    { "id": 37, "tasks": ["14.5"] }
  ]
}
```
