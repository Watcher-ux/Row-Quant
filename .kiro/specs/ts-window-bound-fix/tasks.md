# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Bounded-time time-series evaluation and literal-only windows
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate both root causes (window loop bounded by `d`, window read from `data[0]` of an evaluated matrix)
  - **SAFETY**: Use ONLY windows `1e7` and `1e8` against unfixed code. Vitest timeouts cannot interrupt a synchronous loop, so `1e10`, `1e15` or `1e21` would hang the process. Do not run the whole of `tests/engine/evaluate.prop.test.ts` on unfixed code (its existing properties hang intermittently); run only this describe block with `-t`
  - **Scoped PBT Approach**: The bug is deterministic, so scope the property to concrete failing cases
  - Add a `describe('Property 1: Bug Condition - ts window', ...)` block to `tests/engine/evaluate.prop.test.ts`
  - Oversized literal property: `fc.constantFrom` over the 8 time-series names (`ROLLCORR` gets `close, open` data arguments) × `fc.constantFrom(1e7, 1e8)`, on a fixed 5×3 context; build the FunctionCall AST directly with a `Literal` window; assert `ok === true`, the matrix is 5×3 and all NaN, and `performance.now()` elapsed `< 1000` ms. Give the test an explicit timeout (e.g. `120_000`) because unfixed runs take about 1.8 s each
  - Non-literal window property: window node from `fc.oneof` of `BinaryOp mul (DataField close, Literal 3)`, `CellRef A1` (A1 all `2`), `BinaryOp add (Literal 2, Literal 3)`, `UnaryOp neg (Literal 5)`; contexts with small positive integer `close` values (1..5) so unfixed code stays fast; assert `ok === false` and the message contains the function name and `numeric literal`
  - isBugCondition: `w = N.args[arity(N.name) - 1]; w.type ≠ 'Literal' OR w.value > nDays(context)`
  - Expected behavior: all-NaN matrix of input shape in under 1 s for an oversized literal; EvaluationError naming the function and containing `numeric literal` for a non-literal window
  - Also add one informative (non-asserting) unit case in `tests/engine/operators-timeseries.test.ts` that times `ROLLMEAN(x, 1e6)` and `ROLLMEAN(x, 1e7)` on 5×3 and logs the ratio (expected near 10, confirming linear scaling in `d`)
  - Run: `npx vitest run tests/engine/evaluate.prop.test.ts -t "Property 1: Bug Condition"`
  - **EXPECTED OUTCOME**: Test FAILS (this is correct - it proves the bug exists)
  - Document counterexamples in this task (e.g. `ROLLRANK(close, 1e8)` takes ~1.8 s; `ROLLMEAN(close, close*3)` returns `ok: true`; `ROLLMEAN(close, -5)` returns "positive integer parameter" without "numeric literal")
  - Mark task complete when test is written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 1.5, 2.1, 2.2, 2.5_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Unchanged results for valid, invalid-literal and non-ts inputs
  - **IMPORTANT**: Follow observation-first methodology: run the unfixed code on non-bug inputs, record outputs, then assert them
  - Non-bug condition: time-series calls with an integer `Literal` window `1 <= d <= nDays`, invalid literal windows (NaN, `< 1`, non-integer, Infinity), wrong argument counts, and data-argument errors
  - In `tests/engine/evaluate.prop.test.ts`, add `describe('Property 2: Preservation - ts window', ...)` with an in-range equivalence property: random contexts (2..8 days, NaN allowed), each of the 8 time-series names, integer `d` in `[1, nDays]`; assert `evaluate` of the FunctionCall equals the direct `ops.<op>(...)` call on the evaluated data arguments element-wise (NaN-aware). `numRuns: 1000`
  - In `tests/engine/evaluate.test.ts`, add unit cases observed on unfixed code:
    - Boundary `d = nDays` on a 5-day context: `ROLLMEAN`/`ROLLSUM` give a value on the last row when all values are valid; `LAG`/`CHANGE` return all NaN
    - Invalid `Literal` windows `NaN`, `0`, `-1`, `2.5`, `Infinity`, and parsed `ROLLMEAN(close, 1e400)`: messages contain "numeric parameter" or "positive integer parameter" and the prefix `Error calling function {name}: `
    - Error precedence: `ROLLMEAN(A9, 2.5)` with `A9` undefined returns "Undefined cell reference"; `ROLLMEAN(undefined_field, 5)` returns the undefined-field error; `ROLLMEAN(close)` and `ROLLCORR(close, 5)` return "expects N argument(s), got M"
  - Do not use windows above `1e8` anywhere in this task
  - Run on UNFIXED code: `npx vitest run tests/engine/evaluate.test.ts tests/engine/operators-timeseries.test.ts tests/engine/operators.prop.test.ts` and `npx vitest run tests/engine/evaluate.prop.test.ts -t "Property 2: Preservation"`
  - Record the baseline pass list for the rest of `tests/engine/` (excluding `evaluate.prop.test.ts`); if any file hangs, stop it and note it here
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - **Observed (unfixed code)**: `parse('ROLLMEAN(close, 1e400)')` is rejected by the parser ("Invalid number literal '1e400'", `src/engine/parser.ts` `!isFinite`), so it never reaches the evaluator. The unit case asserts this parse error (user-approved); the evaluator-level `Literal Infinity` case covers "positive integer parameter". Task 4.2's `1e400` case should be read the same way
  - **Baseline (unfixed code, `tests/engine/` excluding `evaluate.prop.test.ts`)**: 15 files pass: `ast`, `backtest.prop`, `backtest`, `evaluate`, `graph.prop`, `graph`, `integration`, `operators-cross-sectional`, `operators-timeseries`, `operators.prop`, `operators`, `parser.prop`, `parser`, `print`, `task10-integration`. `performance.test.ts` fails 7 of 10 tests on wall-clock thresholds (e.g. full backtest 163 ms vs `< 100`), with `src/` unmodified, so the failures predate this fix. No file hangs. Property 2 in `evaluate.prop.test.ts` passes (1000 runs)
  - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6, 3.7, 3.8, 3.9_

- [x] 3. Fix time-series operators in `src/engine/operators.ts`

  - [x] 3.1 Add the early all-NaN return when `d > x.nDays`
    - In `LAG`, `CHANGE`, `ROLLMEAN`, `ROLLSUM`, `ROLLSTD`, `ROLLRANK`, `ROLLWMA` and `ROLLCORR`, directly after `const result = createMatrix(x.nDays, x.nStocks);` add `if (d > x.nDays) { return result; }` with the comment from the design
    - In `ROLLCORR`, place the block after the existing dimension check so mismatched shapes still throw first
    - Strict `>`: `d = nDays` takes the normal path
    - Update each docblock precondition ("if d > x.nDays, returns an all-NaN matrix without iterating over the window") and fix the stale `d < x.nDays` precondition on `LAG`
    - Leave the `d <= nDays` loops unchanged, including direct `x.data[k * x.nStocks + i]` indexing
    - _Bug_Condition: isBugCondition(X) where window Literal value > nDays(context)_
    - _Expected_Behavior: all-NaN matrix of input shape, no loop runs more than nDays iterations per stock (design Property 1)_
    - _Preservation: operator code path for 1 <= d <= nDays is byte-for-byte unchanged (design Preservation Requirements)_
    - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2, 3.8_

  - [x] 3.2 Add operator tests for the new branch
    - `tests/engine/operators-timeseries.test.ts`: each of the 8 operators with `d = nDays + 1`, `1e8` and `1e21` returns an all-NaN matrix of the input shape; `ROLLCORR` with mismatched shapes and `d = 1e21` still throws the dimension error
    - `tests/engine/operators.prop.test.ts`: for every time-series operator, any matrix (2..10 days) and any integer `d` in `(nDays, 1e21]`, output is all NaN with the input shape (one property per operator, so each operator has a property test for the new branch)
    - Run: `npx vitest run tests/engine/operators-timeseries.test.ts tests/engine/operators.prop.test.ts`
    - _Requirements: 2.1, 2.3, 3.8_

- [x] 4. Fix window extraction in `src/engine/evaluate.ts`

  - [x] 4.1 Read the window from the AST and apply the error precedence
    - Replace `extractScalar` (lines 386-402) with pure `extractWindow(node: ASTNode, functionName: FunctionName): number`: non-`Literal` throws `Function {name} window must be a numeric literal, got {node.type}`; `Literal` keeps today's checks and messages in today's order (NaN → "requires a numeric parameter, got NaN"; non-integer or `< 1` → "requires a positive integer parameter, got {value}"). No upper bound against `nDays`
    - Add `WINDOW_ARITY: Partial<Record<FunctionName, number>>` (`ROLLCORR: 3`, the other seven `2`) and `applyTimeSeries(name, data: Matrix[], d: number): Matrix` with an exhaustive `switch` that throws for unknown names
    - In `evaluateFunctionCall`, for a time-series call with the correct arity: evaluate data arguments `args[0 .. arity-2]` left to right with short-circuit, then inside the existing `try` call `extractWindow` and `applyTimeSeries`. The window argument is never evaluated as a matrix
    - For a time-series call with the wrong arity: keep today's path (evaluate all arguments left to right, then throw the existing "expects N argument(s), got M" error); no window is read
    - Error precedence: (1) data-argument errors, left to right; (2) argument-count error; (3) window errors (non-literal, then NaN, then non-integer or `< 1`); (4) operator errors such as the `ROLLCORR` dimension mismatch
    - Remove the time-series cases from `applyFunction`; cross-sectional and `IF` cases stay
    - No `any`; leave the existing `(ast as any).type` in the `evaluate` default branch untouched (out of scope)
    - _Bug_Condition: isBugCondition(X) where window node type ≠ 'Literal'_
    - _Expected_Behavior: { ok: false, error } naming the function and containing "numeric literal", unless a data argument fails first (design Property 1)_
    - _Preservation: same Result for all ¬C inputs, including invalid-literal messages, arity errors and data-argument error precedence (design Preservation Requirements)_
    - _Requirements: 2.5, 3.3, 3.4, 3.5, 3.6, 3.7, 3.9_

  - [x] 4.2 Add evaluator unit and integration tests
    - `tests/engine/evaluate.test.ts`: `ROLLRANK(close, 1e8)` on 5×3 returns an all-NaN 5×3 matrix; `ROLLMEAN(close, 1e21)` returns all NaN; `ROLLMEAN(close, 1e400)` returns "positive integer parameter"; windows `close*3`, `A1`, `2+3` and `-5` return an error containing the function name and "numeric literal"
    - End-to-end parse then evaluate: `XRANK(ROLLRANK(close, 1e8))` returns all NaN quickly; `ROLLMEAN(close, 5)` matches the pre-fix output; `ROLLMEAN(close, 2+3)` returns the "numeric literal" error
    - Existing tests at `tests/engine/evaluate.test.ts` lines 711-758 pass unchanged
    - _Requirements: 2.2, 2.3, 2.5, 3.3, 3.4_

  - [x] 4.3 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Bounded-time time-series evaluation and literal-only windows
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - Run: `npx vitest run tests/engine/evaluate.prop.test.ts -t "Property 1: Bug Condition"`
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.5_

  - [x] 4.4 Verify preservation tests still pass
    - **Property 2: Preservation** - Unchanged results for valid, invalid-literal and non-ts inputs
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Run the same commands as task 2 and compare against the recorded baseline pass list
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6, 3.7, 3.8, 3.9_

- [x] 5. Add the window note to formula-engine requirement 6.1.6
  - In `.kiro/specs/formula-engine/requirements.md` (line 157), append to 6.1.6: "Note: the window argument of time-series functions is read from the AST as a numeric Literal node and is not evaluated as a matrix."
  - Change only 6.1.6; no other formula-engine spec edits
  - _Requirements: 2.5_

- [x] 6. Strengthen `tests/engine/evaluate.prop.test.ts`

  - [x] 6.1 Add large-window generators
    - Add `arbitraryWindowLiteral = fc.oneof(fc.integer({ min: 1, max: 20 }), fc.constantFrom(1e8, 1e10, 1e15, 1e21), fc.integer({ min: 21, max: 2 ** 31 - 1 }), arbitraryFinitePositiveNumber).map(value => ({ type: 'Literal' as const, value }))`
    - Add a recursive time-series case to `arbitraryAST`'s `fc.oneof`: a ts name, `arity - 1` data arguments from `tie('ast')`, window from `arbitraryWindowLiteral`
    - Widen the base `Literal` case to `fc.oneof(arbitraryFinitePositiveNumber, fc.constantFrom(1e8, 1e10, 1e21))`
    - _Requirements: 2.3, 2.4_

  - [x] 6.2 Write the timing property
    - **Property 1: Bug Condition** - Evaluation finishes in under 1 s with window literals up to 1e21
    - For `arbitraryAST()` and `arbitraryContext()`, time one `evaluate` call with `performance.now()` and assert `< 1000` ms; `numRuns: 1000`; annotate `**Validates: Requirements 2.4**`
    - _Requirements: 2.3, 2.4_

  - [x] 6.3 Write the non-literal window property
    - **Property 1: Bug Condition** - Non-literal window returns an EvaluationError
    - For any time-series name, generated data arguments and a generated non-`Literal` window AST: assert `ok === false`, and when the data arguments evaluate successfully, the message contains the function name and "numeric literal"; `numRuns: 1000`
    - _Requirements: 2.5_

  - [x] 6.4 Write the evaluator-level all-NaN property
    - **Property 1: Bug Condition** - All-NaN result for d > nDays
    - For any context, any time-series name, evaluable data arguments and integer `Literal` window in `(nDays, 1e21]`: assert `ok === true` and an all-NaN matrix of shape `(nDays, nStocks)`; `numRuns: 1000`
    - _Requirements: 2.1, 2.3_

  - [x] 6.5 Confirm the in-range equivalence property
    - **Property 2: Preservation** - In-range window equivalence
    - The property was written in task 2; confirm it is present at `numRuns: 1000` and do not duplicate it
    - _Requirements: 3.1, 3.2_

  - [x] 6.6 Raise existing properties to 1000 runs and remove `any`
    - Set the seven existing properties (currently 1000, 100, 100, 200, 100, 100, 200 runs, near lines 262, 301, 339, 385, 407, 454, 487) to `numRuns: 1000` and delete the "Reduced from" comments
    - Never lower `numRuns`. If a test exceeds Vitest's 5 s default, pass an explicit timeout as the third argument to `it` (e.g. `30_000` or `60_000`); the depth-6 test is the most likely to need it
    - Change `let error: any = null;` to `let error: unknown = null;`
    - Run: `npx vitest run tests/engine/evaluate.prop.test.ts` and confirm the file finishes and passes
    - _Requirements: 2.4, 3.7, 3.10_

- [x] 7. Delete `tests/engine/operators.test.ts.backup`
  - The file is not picked up by Vitest and duplicates `tests/engine/operators.test.ts`
  - _Requirements: 3.10_

- [x] 8. Checkpoint - Ensure all tests pass and commit
  - Run `npm test -- --run`; confirm every test file finishes (none hang) and every test passes, and that the task 2 baseline pass list is still passing
  - If anything fails, fix it without lowering `numRuns` or weakening/deleting tests; ask the user if questions arise
  - Stage with `git add src tests .kiro README.md` (never `git add -A`), check `git status` shows only intended changes (including the deleted backup file)
  - Commit with a short message naming the fix, e.g. `git commit -m "Fix time-series window: all-NaN for d > nDays, require literal window"`
  - _Requirements: 3.10_
