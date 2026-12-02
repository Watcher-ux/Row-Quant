# Requirements Document

## Introduction

The workbench-ui feature turns the existing Row-Quant formula engine (`src/engine/`) into a usable VisiCalc-style application. The feature covers: fixing the current TypeScript build errors without changing behaviour; a data loader for the bundled `public/data/market.json`; a Web Worker that parses, orders, evaluates, and backtests every cell; a keyboard-first green-on-black grid with a status line, edit line, and `/` command menu; a backtest panel with an SVG PnL chart; Kiroween styling (spooky error prefix, toggleable CRT effect); a demo sheet on first visit; steering updates that move natural-language mode out of scope; and README additions.

Natural-language mode and every network API call other than loading the bundled dataset are out of scope.

Engine facts this feature builds on (verified against the source):

- `parse(source)` in `src/engine/parser.ts` returns `Result<ASTNode, ParseError>`. Cell references match `/^[A-Z]+[0-9]+$/` (uppercase only).
- `evaluate(ast, context)` in `src/engine/evaluate.ts` takes `EvaluationContext = { data: { open, high, low, close, volume, vwap, returns, sector: Matrix }, cells: Map<string, Matrix> }` and returns `Result<Matrix, EvaluationError{message, node}>`. A reference to a cell absent from `cells` yields the error `Undefined cell reference: <cell>`. Time-series windows must be positive-integer numeric literals.
- `DependencyGraph.addCell({cell, ast})` returns `void`; `getEvaluationOrder()` returns `Result<string[], CycleError{message, cycle[]}>`. A single detected cycle fails the whole order, and only the first cycle found is reported. The order includes cells that are referenced but not defined.
- `backtest(alpha, returns)` in `src/engine/backtest.ts` returns `{pnl, cumulativePnl, sharpe, annualReturn, turnover, maxDrawdown}`; `pnl` has length nDays − 1 and `pnl[k]` is realized on `dates[k+1]`. `computePnL` throws when alpha and returns dimensions differ.

## Glossary

- **Workbench**: The Row-Quant browser application delivered by this feature (React UI, Data_Loader, Engine_Worker).
- **Build_Gate**: The pair of commands `npm run build` and `npm test`, run from the repository root.
- **Known_Perf_Failures**: The 7 pre-existing wall-clock test failures in `tests/engine/performance.test.ts`.
- **Dataset_File**: The file `public/data/market.json`, served at `/data/market.json`, with keys `dates` (2513 strings), `tickers` (100 strings), `sectors` (100 strings), and `fields` holding `open`, `high`, `low`, `close`, `volume`, each an array of 2513 rows of 100 entries that are numbers or `null`.
- **Data_Loader**: The module under `src/data/` that validates a parsed Dataset_File value and converts the value to a Market_Data object.
- **Market_Data**: The validated in-memory dataset: `dates`, `tickers`, sector names, and the eight Matrix fields required by `EvaluationContext.data`.
- **Matrix**: The engine type `{ data: Float64Array, nDays, nStocks }`, row-major, shape [days][stocks], missing values `NaN`.
- **Sector_Code_Matrix**: The Matrix whose element [t][i] is the integer code of stock i's sector, where codes are assigned 0..k−1 in ascending lexicographic order of the distinct sector names.
- **Engine_Worker**: The Web Worker whose entry point is `src/engine/worker.ts`.
- **Message_Handler**: The pure function, separate from the worker global scope, that maps a Market_Data value and a Recalc_Request to a Recalc_Response.
- **Recalc_Request**: A worker message carrying a request id and the formula text of every non-empty cell, keyed by cell address.
- **Recalc_Response**: A worker message carrying the request id and one Cell_Result per cell in the Recalc_Request.
- **Cell_Result**: Either `{ ok: true, sharpe, annualReturn, turnover, maxDrawdown, pnl: number[] }` or `{ ok: false, error: string }`.
- **Sheet**: The set of cells A1..Z99; each cell holds a formula string (possibly empty) and an optional Note.
- **Note**: A per-cell free-text label shown in the Status_Line; the Note is stored in the Sheet and is excluded from every Recalc_Request.
- **Cell_Address**: A string of one column letter A–Z followed by a row number 1–99, for example `B12`.
- **Cursor**: The currently selected Cell_Address.
- **Grid**: The React component that renders the Sheet as a table of Cell_Summaries.
- **Cell_Summary**: The text a Grid cell displays: the Sharpe ratio formatted with exactly 2 decimal places, the text `ERR`, or an empty string.
- **Status_Line**: The top line of the Workbench, showing the Cursor, the Cursor cell's formula, the current Mode, the Cursor cell's Note, and the most recent message.
- **Edit_Line**: The bottom line of the Workbench, used for formula entry, command menu prompts, and confirmations.
- **Mode**: The UI state shown in the Status_Line: `READY` (navigating), `ENTRY` (editing a formula), `MENU` (command menu open), or `WAIT` (recalculation in progress).
- **UI_Reducer**: The pure function under `src/ui/` that maps the current UI state and a UI action (key press, worker response, timer-free event) to the next UI state.
- **Command_Menu**: The VisiCalc-style menu opened by `/` in the Edit_Line.
- **Saved_Sheet**: The serialized Sheet (formulas and Notes) stored in `localStorage` under one fixed key.
- **Backtest_Panel**: The React component that shows the selected cell's backtest.
- **PnL_Chart**: The inline SVG line chart in the Backtest_Panel that plots cumulative PnL.
- **Spooky_Prefix**: The exact string `👻 The spirits reject this formula: `.
- **CRT_Effect**: The CSS scanline and flicker overlay on the Workbench.
- **Demo_Sheet**: The predefined Sheet loaded on first visit.
- **Function_Reference**: The list of all 13 engine functions (XRANK, XZSCORE, XSCALE, SECTOR_DEMEAN, LAG, CHANGE, ROLLMEAN, ROLLSUM, ROLLSTD, ROLLRANK, ROLLWMA, ROLLCORR, IF), each with a one-line example.
- **Inserted_Text**: Text that reaches the UI_Reducer as one `insertText` action instead of key by key: clipboard text from a paste, or the text of a keydown whose `key` is a multi-code-point string containing a non-ASCII character.
- **Normalised_Text**: Inserted_Text after each line break (`\r\n`, `\n`, or `\r`, with `\r\n` counted as one line break) and each tab is replaced by one space and every other control character (U+0000–U+001F, U+007F, U+0080–U+009F) is removed.
- **Loading_Message**: The exact string `Loading 10 years × 100 stocks…` (with U+00D7 and U+2026).

## Requirements

### Requirement 1: Build fixes

**User Story:** As a developer, I want `npm run build` to pass, so that the Workbench can be deployed.

#### Acceptance Criteria

1. THE Workbench source SHALL import the `Matrix` type in `src/engine/backtest.ts` and `src/engine/operators.ts` with a type-only import.
2. THE Workbench source SHALL omit the unused `UnaryOperator` import from `src/engine/parser.ts` (currently line 321).
3. THE Workbench source SHALL import `defineConfig` in `vite.config.ts` from `vitest/config`, so that the `test` key type-checks (fixing error TS2769 at `vite.config.ts(7,3)`) with no new dependency.
4. WHEN `npm run build` runs after the build fixes, THE Build_Gate SHALL report zero TypeScript errors with strict mode enabled.
5. WHEN `npm test` runs after the build fixes, THE Build_Gate SHALL report the same pass and fail results for every existing engine test as before the build fixes.
6. THE Workbench source SHALL set `"strict": true` in `tsconfig.app.json` and in `tsconfig.node.json`.
7. IF enabling strict mode reveals TypeScript errors beyond the build errors fixed by criteria 1–3, THEN THE build-fix task SHALL stop and report those errors without changing engine behaviour.

### Requirement 2: Build and test gate

**User Story:** As a developer, I want every task to leave the repository green, so that regressions are caught at the task that caused them.

#### Acceptance Criteria

1. WHEN an implementation task completes after the Requirement 1 build fixes are all in place, THE Build_Gate SHALL pass `npm run build` with zero errors.
2. WHEN an implementation task completes after the Requirement 1 build fixes are all in place, THE Build_Gate SHALL pass `npm test` with zero failures other than the Known_Perf_Failures.
3. WHEN an implementation task completes, THE task report SHALL state the number of Known_Perf_Failures observed and list any other failing test by name.
4. THE Workbench source SHALL leave `tests/engine/performance.test.ts` unchanged.
5. THE Workbench source SHALL add no new package to `package.json` dependencies or devDependencies.
6. THE Workbench source added by this feature SHALL contain no `any` type and no catch block that discards the caught error without reporting the error.

### Requirement 3: Dataset loading

**User Story:** As a quant student, I want the bundled market data loaded once and converted to engine matrices, so that every formula evaluates against the same 10 years of data.

#### Acceptance Criteria

1. WHEN the Data_Loader receives a valid Dataset_File value, THE Data_Loader SHALL return Market_Data whose `open`, `high`, `low`, `close`, and `volume` Matrices have nDays equal to the length of `dates` and nStocks equal to the length of `tickers`.
2. WHEN the Data_Loader converts a field entry, THE Data_Loader SHALL store a `null` entry as `NaN` and a numeric entry as the same number at index `t * nStocks + i`.
3. THE Data_Loader SHALL compute the `vwap` Matrix element [t][i] as (high[t][i] + low[t][i] + close[t][i]) / 3, yielding `NaN` when any of the three inputs is `NaN`.
4. THE Data_Loader SHALL compute the `returns` Matrix element [t][i] as close[t][i] / close[t−1][i] − 1 for t ≥ 1 and SHALL set every element of row 0 to `NaN`.
5. IF close[t−1][i] is 0 or either close value is `NaN`, THEN THE Data_Loader SHALL set returns[t][i] to `NaN`.
6. THE Data_Loader SHALL produce the `sector` Matrix as a Sector_Code_Matrix with the same value for stock i on every day.
7. IF the Dataset_File value lacks a required key, has an empty `dates` or `tickers` array, has a `sectors` array whose length differs from the length of `tickers`, has a non-string entry in `dates`, `tickers`, or `sectors`, has a field row count different from the length of `dates`, has a field row length different from the length of `tickers`, or contains an entry that is neither a finite number nor `null`, THEN THE Data_Loader SHALL return an error result whose message names the offending key and index.
8. THE Data_Loader validation and conversion functions SHALL be pure and SHALL be covered by Vitest unit tests under `tests/data/`.

### Requirement 4: Engine worker

**User Story:** As a quant student, I want recalculation to run off the main thread, so that the grid stays responsive while ten years of data are backtested.

#### Acceptance Criteria

1. WHEN the Engine_Worker starts, THE Engine_Worker SHALL fetch `/data/market.json` once, validate the content with the Data_Loader, hold the resulting Market_Data for every later Recalc_Request, and process the most recent Recalc_Request received before loading finished as soon as the Market_Data is ready.
2. IF the dataset fetch or validation fails, THEN THE Engine_Worker SHALL post a load-error message containing the failure reason, and THE Workbench SHALL show that reason in the Status_Line and stop showing the Mode `WAIT`.
3. WHEN the Engine_Worker receives a Recalc_Request, THE Message_Handler SHALL parse every cell, build a DependencyGraph from the successfully parsed cells, evaluate cells in dependency order, backtest each evaluated Matrix against the `returns` Matrix, and return one Cell_Result per requested cell.
4. IF a cell's formula fails to parse, THEN THE Message_Handler SHALL return a Cell_Result with `ok: false` and the parser's error message for that cell.
5. IF the dependency graph contains one or more cycles, THEN THE Message_Handler SHALL return a Cell_Result with `ok: false` and a message naming the cycle for every cell that lies on any cycle, and SHALL evaluate every remaining cell.
6. IF a cell references a cell that is empty or absent from the Recalc_Request, THEN THE Message_Handler SHALL return a Cell_Result with `ok: false` and a message naming the empty referenced cell.
7. IF a cell references a cell whose Cell_Result has `ok: false`, THEN THE Message_Handler SHALL return a Cell_Result with `ok: false` and a message naming the failed referenced cell.
8. IF evaluation returns an error or `backtest` throws, THEN THE Message_Handler SHALL return a Cell_Result with `ok: false` carrying the error message for that cell and SHALL continue with the remaining cells.
9. WHEN a cell evaluates and backtests without error, THE Message_Handler SHALL return a Cell_Result with `ok: true` and the `sharpe`, `annualReturn`, `turnover`, `maxDrawdown`, and `pnl` values produced by `backtest`.
10. THE Recalc_Response SHALL carry the request id of the Recalc_Request that produced the Recalc_Response.
11. WHEN the Workbench receives a Recalc_Response whose request id is older than the most recent Recalc_Request, THE Workbench SHALL discard that Recalc_Response.
12. THE Message_Handler SHALL be a pure function with no reference to the worker global scope, and THE Message_Handler SHALL be covered by Vitest unit tests that use a small synthetic Market_Data.
13. THE Workbench UI code SHALL communicate with the engine only through Engine_Worker messages, and engine code SHALL import nothing from `src/ui/`.

### Requirement 5: Grid display and navigation

**User Story:** As a quant student, I want a VisiCalc-style grid I can drive from the keyboard, so that I can explore alphas quickly.

#### Acceptance Criteria

1. THE Grid SHALL render in a monospace font with green text on a black background.
2. THE Grid SHALL show columns A–H and rows 1–20 in the initial viewport.
3. WHEN the Cursor moves outside the visible columns or rows, THE Grid SHALL scroll so that the Cursor cell is visible.
4. WHILE the Mode is `READY`, WHEN the user presses an arrow key, THE UI_Reducer SHALL move the Cursor one cell in the arrow's direction, clamped to the range A1..Z99.
5. THE Grid SHALL display, for each cell, a Cell_Summary: the Sharpe with exactly 2 decimal places for an `ok: true` Cell_Result, `ERR` for an `ok: false` Cell_Result, and an empty string for an empty cell.
6. THE Grid SHALL highlight the Cursor cell.
7. THE Status_Line SHALL show the Cursor Cell_Address, the Cursor cell's formula, the current Mode, and the Cursor cell's Note when a Note exists.
8. WHILE a Recalc_Request is outstanding, THE Status_Line SHALL show the Mode `WAIT`, and THE UI_Reducer SHALL keep processing arrow-key navigation.
9. WHILE the Mode is `READY`, including while a Recalc_Request is outstanding, WHEN the user clicks a Grid data cell, THE UI_Reducer SHALL move the Cursor to that cell's Cell_Address, scroll the viewport so the Cursor is visible, and issue no side effect.
10. WHILE the Mode is `ENTRY` or `MENU`, or WHILE the Function_Reference help view is open, WHEN the user clicks a Grid data cell, THE UI_Reducer SHALL leave the UI state unchanged.
11. IF a select action carries a string that is not a valid Cell_Address, THEN THE UI_Reducer SHALL leave the UI state unchanged.
12. WHEN the user clicks a Grid data cell while the help view is closed, THE Workbench SHALL keep keyboard focus on the Workbench root element; clicks on column and row headers SHALL select nothing.

### Requirement 6: Formula entry

**User Story:** As a quant student, I want to type formulas into cells, so that I can build alphas that reference each other.

#### Acceptance Criteria

1. WHILE the Mode is `READY`, WHEN the user presses Enter, THE UI_Reducer SHALL enter Mode `ENTRY` with the Edit_Line containing the Cursor cell's current formula.
2. WHILE the Mode is `READY`, WHEN the user types a printable character other than `/`, THE UI_Reducer SHALL enter Mode `ENTRY` with the Edit_Line containing that character.
3. WHILE the Mode is `ENTRY`, WHEN the user presses Enter, THE UI_Reducer SHALL store the Edit_Line text as the Cursor cell's formula, return to Mode `READY`, and issue a Recalc_Request containing every non-empty cell of the Sheet.
4. WHILE the Mode is `ENTRY`, WHEN the user presses Escape, THE UI_Reducer SHALL discard the Edit_Line text, leave the Cursor cell's formula unchanged, and return to Mode `READY`.
5. WHEN the user commits an empty or whitespace-only Edit_Line, THE UI_Reducer SHALL make the Cursor cell empty.
6. WHEN the user commits text beginning with `"`, THE UI_Reducer SHALL store the text as a formula and send the text to the engine unchanged, so that the cell shows the parser's error.
7. THE UI_Reducer SHALL be a pure function under `src/ui/` and SHALL be covered by Vitest unit tests that exercise every Mode transition, with no Testing Library or jsdom.
8. WHEN the user pastes while the Workbench has focus, THE Workbench SHALL prevent the browser default and pass the clipboard's `text/plain` content to the UI_Reducer as Inserted_Text, and SHALL neither prevent the default of the Ctrl+V or Cmd+V keydown nor pass that keydown to the UI_Reducer as a key.
9. WHILE the Mode is `READY`, WHEN the UI_Reducer receives Inserted_Text whose Normalised_Text is non-empty, THE UI_Reducer SHALL enter Mode `ENTRY` with the Edit_Line equal to the Normalised_Text, also when the Normalised_Text begins with `/`.
10. WHILE the Mode is `ENTRY`, WHEN the UI_Reducer receives Inserted_Text, THE UI_Reducer SHALL append the Normalised_Text to the Edit_Line, giving the same state as typing the Normalised_Text's code points one at a time.
11. IF the Normalised_Text is empty, or the Mode is `MENU`, or the help view is open, THEN THE UI_Reducer SHALL leave the UI state unchanged on Inserted_Text.
12. WHEN a keydown arrives with `key` equal to `Process`, `Unidentified`, or `Dead`, THE Workbench SHALL pass nothing to the UI_Reducer and SHALL not prevent the browser default.
13. WHEN a keydown without Ctrl or Meta arrives whose `key` has two or more code points and contains a non-ASCII character (for example a decomposed `e` + U+0301), THE Workbench SHALL pass that `key` to the UI_Reducer as Inserted_Text instead of as a key.

### Requirement 7: Command menu

**User Story:** As a VisiCalc fan, I want the `/` command menu, so that sheet operations work the way they did in 1979.

#### Acceptance Criteria

1. WHILE the Mode is `READY`, WHEN the user presses `/`, THE UI_Reducer SHALL enter Mode `MENU` and THE Edit_Line SHALL list the commands `B C S L T ?`.
2. WHILE the Mode is `MENU`, WHEN the user presses Escape, THE UI_Reducer SHALL return to Mode `READY` with the Sheet unchanged.
3. WHEN the user selects `/B`, THE UI_Reducer SHALL make the Cursor cell's formula and Note empty and issue a Recalc_Request.
4. WHEN the user selects `/C`, THE Edit_Line SHALL prompt for confirmation with `Y` or `N`.
5. WHEN the user answers `Y` to the `/C` confirmation, THE UI_Reducer SHALL make every cell empty and issue a Recalc_Request; WHEN the user answers `N` or presses Escape, THE UI_Reducer SHALL leave the Sheet unchanged.
6. WHEN the user selects `/S`, THE Workbench SHALL write the Sheet's formulas and Notes as the Saved_Sheet and show a confirmation message in the Status_Line.
7. IF writing the Saved_Sheet fails, THEN THE Workbench SHALL show the storage error message in the Status_Line and keep the Sheet unchanged.
8. WHEN the user selects `/L` and a Saved_Sheet exists, THE UI_Reducer SHALL replace the Sheet with the Saved_Sheet and issue a Recalc_Request.
9. IF the user selects `/L` and no valid Saved_Sheet exists, THEN THE Workbench SHALL show a message in the Status_Line stating that no saved sheet was found and keep the Sheet unchanged.
10. WHEN the user selects `/?`, THE Workbench SHALL show the Function_Reference, listing every function in the Function_Reference with a one-line example, and SHALL close the help view on Escape.
11. IF the user presses a key in Mode `MENU` that matches no command, THEN THE UI_Reducer SHALL stay in Mode `MENU` and show the valid command keys.

### Requirement 8: Backtest panel

**User Story:** As a quant student, I want to see the selected cell's backtest, so that I can judge whether the alpha is any good.

#### Acceptance Criteria

1. WHILE the Cursor cell has an `ok: true` Cell_Result, THE Backtest_Panel SHALL show the Sharpe, annual return, turnover, and max drawdown from that Cell_Result.
2. WHILE the Cursor cell has an `ok: true` Cell_Result, THE PnL_Chart SHALL plot the running sum of `pnl` as an inline SVG polyline, using no chart library.
3. WHILE the Cursor cell has an `ok: false` Cell_Result, THE Backtest_Panel SHALL show the Spooky_Prefix followed by the engine's error message.
4. WHILE the Cursor cell is empty, THE Backtest_Panel SHALL show no metrics and no chart.
5. THE function that converts a `pnl` array to SVG polyline points SHALL be pure and SHALL be covered by Vitest unit tests, including an all-zero `pnl` input.
6. WHILE no Recalc_Response matching the latest request id has been received since startup and no dataset load error has been reported, THE Backtest_Panel SHALL show the Loading_Message in place of the empty-cell line.
7. WHEN the first matching Recalc_Response arrives or a dataset load error is reported, THE Backtest_Panel SHALL stop showing the Loading_Message and SHALL show the display defined by criteria 1–4; a stale Recalc_Response SHALL not end the Loading_Message.

### Requirement 9: Error display

**User Story:** As a user, I want bad formulas to show an error instead of crashing, so that I can fix them and keep working.

#### Acceptance Criteria

1. WHILE the Cursor cell has an `ok: false` Cell_Result, THE Status_Line SHALL show the Spooky_Prefix followed by the engine's error message.
2. IF a React component throws while rendering, THEN THE Workbench SHALL show the error message in place of the failed component and keep the Grid usable.

### Requirement 10: CRT effect

**User Story:** As a Kiroween visitor, I want a subtle CRT look, so that the Workbench feels like a 1979 terminal without being hard to read.

#### Acceptance Criteria

1. WHERE the CRT_Effect is enabled, THE Workbench SHALL draw horizontal scanlines and a flicker animation over the Grid, keeping a text-to-background contrast ratio of at least 7:1.
2. WHEN the user selects the `/T` command, THE Workbench SHALL switch the CRT_Effect between enabled and disabled and persist the choice in `localStorage`.
3. WHILE the browser reports `prefers-reduced-motion: reduce`, THE Workbench SHALL disable the flicker animation.

### Requirement 11: Demo sheet

**User Story:** As a first-time visitor, I want a working example sheet, so that I can see cross-referencing alphas without typing anything.

#### Acceptance Criteria

1. WHEN the Workbench starts and no Saved_Sheet exists, THE Workbench SHALL load the Demo_Sheet and issue a Recalc_Request.
2. WHEN the Workbench starts and a valid Saved_Sheet exists, THE Workbench SHALL load the Saved_Sheet and issue a Recalc_Request.
3. THE Demo_Sheet SHALL contain A1 = `XRANK(CHANGE(close, 5))`, B1 = `XRANK(-CHANGE(close, 5))`, C1 = `SECTOR_DEMEAN(B1, sector)`, and D1 = `ROLLWMA(C1, 10)`, plus at least one further cell that references another Demo_Sheet cell, including F1 = `ROLLCORR(D1, returns, 20)`.
4. THE Demo_Sheet SHALL give every non-empty cell a Note describing the cell's idea.
5. THE Demo_Sheet formulas SHALL use only engine function names from the Function_Reference and numeric-literal time-series windows.
6. WHEN the Message_Handler evaluates the Demo_Sheet against the bundled Dataset_File, THE Message_Handler SHALL return `ok: true` for every Demo_Sheet cell, verified by a Vitest test.
7. THE Demo_Sheet SHALL contain E1 = `XRANK(-ROLLSTD(returns, 20))` with the Note `low-volatility tilt`, replacing the earlier `XZSCORE(D1)`, whose backtest weights equal D1's after the per-day demean and scaling.

### Requirement 12: Steering and documentation

**User Story:** As a maintainer, I want the steering and README to match what ships, so that future work does not chase removed features.

#### Acceptance Criteria

1. THE `.kiro/steering/product.md` file SHALL list natural-language mode under out of scope and SHALL remove natural-language mode from the core experience.
2. THE `.kiro/steering/tech.md` file SHALL state that the `/api/translate` serverless function is deferred and that the current deployment is a static site only.
3. THE `README.md` file SHALL contain a screenshot placeholder and a formula reference listing every data field, operator, and Function_Reference entry with a one-line example.
4. THE `.kiro/steering/structure.md` file SHALL omit `api/translate.ts`, SHALL list the modules this feature adds under `src/engine/`, `src/data/`, and `src/ui/`, and SHALL state that `tests/data` and `tests/ui` mirror `src/data` and `src/ui`.

## Flags for the orchestrator

These points contradict or go beyond the engine API or steering. The requirements above adopt the resolution stated for each point. The orchestrator's resolutions are recorded in `design.md` under "Orchestrator decisions recorded for this design": flag 2 is resolved as the `/T` command (Requirements 7.1, 10.2) and flag 7 by Requirement 12.4.

1. **Note editing has no input path.** The clarify answers define a per-cell Note and rule out `"`-prefixed labels, but no command sets a Note. As written, Notes come only from the Demo_Sheet and Saved_Sheet. A `/N` (note) command would fill the gap, but the requirements do not include one because the user did not ask for it.
2. **The CRT toggle mechanism is unspecified.** Requirement 10.2 says "CRT toggle control" and leaves the control to design. The `/` menu list (B C S L ?) has no entry for the toggle.
3. **Startup with an existing Saved_Sheet.** The request says "demo sheet on first visit" but does not say what later visits show. Requirement 11.2 auto-loads the Saved_Sheet.
4. **Cycle reporting needs worker-side work.** `getEvaluationOrder` reports only the first cycle and fails the whole order. The semantics steering says every cell in a cycle shows the error, so the worker must find all cyclic cells (Requirement 4.5), for example by removing the reported cycle and retrying.
5. **Errors in referenced cells.** When a referenced cell failed, the engine reports `Undefined cell reference: X`. Requirements 4.6 and 4.7 ask the worker to produce clearer messages for empty and failed references.
6. **`vwap` is an approximation.** (high + low + close) / 3 is the typical price, not a volume-weighted price. The dataset has no intraday data, so this follows the user's instruction. The README formula reference should say so.
7. **`tech.md` conflicts with the new scope.** `tech.md` says "No backend except one serverless function for the LLM call" and "Deploy: Vercel (static site + `/api/translate` function)". `structure.md` also lists `api/translate.ts`. Requirement 12.2 amends `tech.md` only. `structure.md` still lists the file.
8. **Pre-existing `any` in the engine.** `src/engine/parser.ts` (`name as any`, 2 places lines 503 and 512) and `src/engine/evaluate.ts` (`(ast as any).type`, line 82) break the "No `any`" rule. Requirement 2.6 covers only new code, and Requirement 1 leaves these unchanged because the user limited the build fixes to behaviour-preserving changes.
9. **Recalc_Response size.** Each `ok: true` Cell_Result carries 2512 `pnl` values. The Grid needs only `sharpe`. The response shape follows the user's spec, and the Backtest_Panel derives the cumulative curve from `pnl`.
10. **Lowercase cell references.** The parser treats `a1` as a data field, which fails with `Unknown data field: a1`. The requirements leave this behaviour unchanged.
