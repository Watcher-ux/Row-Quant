# ts-window-bound-fix Bugfix Design

## Overview

The eight time-series operators in `src/engine/operators.ts` run their inner window loop `for (let k = t - d + 1; k <= t; k++)` once per window element, so their cost grows with the window `d` instead of with `nDays`. A window such as `1e8` costs seconds and `1e21` never finishes, which freezes the engine worker and makes `tests/engine/evaluate.prop.test.ts` hang. Separately, `extractScalar` in `src/engine/evaluate.ts` (lines 386-402) evaluates the window argument to a full matrix and reads `data[0]`, so `ROLLMEAN(close, close*3)` silently uses the first stock's day-0 price as the window.

The fix has two parts:

1. Each time-series operator returns an all-NaN matrix immediately when `d > x.nDays`. For every such `d` the current code already produces an all-NaN matrix (every window has fewer than `d` valid values), so the output does not change; only the running time does.
2. The evaluator reads the window directly from the AST. It accepts only a `Literal` node and keeps the existing checks for NaN, non-integer, `< 1` and non-finite values. Any other node type returns an EvaluationError that says the window must be a numeric literal. The window argument is no longer evaluated as a matrix.

Test-side work: add a timing property test with window literals up to `1e21`, raise every `numRuns` in `tests/engine/evaluate.prop.test.ts` to at least 1000, delete `tests/engine/operators.test.ts.backup`, and add a one-sentence note to formula-engine Requirement 6.1.6.

## Glossary

- **Bug_Condition (C)**: A time-series `FunctionCall` whose window argument is not a `Literal` node, or is a `Literal` whose value is greater than `nDays` of the context.
- **Property (P)**: For inputs in C, evaluation finishes in time independent of the window value, returns an all-NaN matrix of the input shape for an oversized literal window, and returns `{ ok: false }` with a "numeric literal" message for a non-literal window.
- **Preservation**: For inputs not in C, `evaluate` returns exactly the same `Result` (same `ok`, same matrix values with NaN at the same positions, same error message) as the unfixed code.
- **F / F'**: The unfixed and fixed `evaluate` (and the unfixed and fixed time-series operators).
- **time-series operators**: `LAG`, `CHANGE`, `ROLLMEAN`, `ROLLSUM`, `ROLLSTD`, `ROLLRANK`, `ROLLWMA` (signature `(x, d)`) and `ROLLCORR` (signature `(x, y, d)`), in `src/engine/operators.ts` at lines 36, 76, 118, 171, 225, 294, 1082 and 1152.
- **Window argument**: The last argument of a time-series call: index 1 for the seven unary time-series operators, index 2 for `ROLLCORR`.
- **Data arguments**: All arguments of a time-series call before the window argument.
- **extractScalar**: The helper in `src/engine/evaluate.ts` (lines 386-402) that currently reads `matrix.data[0]` as the window. It is replaced by `extractWindow`.
- **nDays**: The `nDays` field of the data-argument matrix (all matrices in a context share one shape).

## Bug Details

### Bug Condition

The bug manifests in two ways. When the window literal exceeds `nDays`, the operators still run `d` inner iterations for each of the `nDays × nStocks` cells, so the cost is `O(nDays · nStocks · d)` even though every output is NaN. When the window argument is any non-literal expression, `evaluateFunctionCall` evaluates it to a matrix and `extractScalar` reads `data[0]`, which makes the window depend on market data.

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X = (ast, context), where ast contains a FunctionCall node N
         with N.name IN TIME_SERIES_OPS and N.args.length = arity(N.name)
  OUTPUT: boolean

  TIME_SERIES_OPS ← {LAG, CHANGE, ROLLMEAN, ROLLSUM, ROLLSTD,
            ROLLRANK, ROLLWMA, ROLLCORR}
  arity(ROLLCORR) = 3; arity(other time-series) = 2

  w ← N.args[arity(N.name) - 1]
  RETURN (w.type ≠ 'Literal')
      OR (w.type = 'Literal' AND w.value > nDays(context))
END FUNCTION
```

Calls with the wrong argument count are outside C. They keep today's behavior exactly (see Error precedence under Fix Implementation).

Literal windows that are greater than `nDays` but invalid (`Infinity`, or a non-integer such as `1e21 + 0.5`, which is not representable anyway) are still rejected by validation before the operator runs, so the operator early return only ever sees integers.

### Examples

- `ROLLRANK(close, 1e8)` on a 5×3 matrix. Current: about 1.8 s, returns all NaN. Expected: all-NaN 5×3 matrix in well under 1 ms.
- `ROLLMEAN(close, 1e21)`. Current: about 1.5e22 inner iterations; never finishes and blocks the worker. Expected: all-NaN matrix immediately.
- `ROLLCORR(close, open, 1e10)`. Current: does not finish in practical time. Expected: all-NaN matrix immediately, after the existing dimension check.
- `ROLLMEAN(close, close*3)`. Current: `{ ok: true }` with window `3 * close[0][0]` (or an error if that value is NaN or fractional). Expected: `{ ok: false, error.message }` containing `ROLLMEAN` and `numeric literal`.
- `ROLLMEAN(close, A1)` and `ROLLMEAN(close, 2+3)`. Current: window taken from `A1.data[0]` or `5`. Expected: EvaluationError, "window must be a numeric literal".
- `ROLLMEAN(close, -5)` (parsed as `UnaryOp neg (Literal 5)`). Current: EvaluationError "requires a positive integer parameter, got -5". Expected: still an EvaluationError, now with the "numeric literal" message (Requirement 3.4 asks only for an EvaluationError; see Fix Implementation, change 3).
- Edge case, `d = nDays`: `ROLLMEAN(close, 5)` on a 5-day matrix. Not in C; computes normally and gives a value on the last row when all 5 values are valid. `LAG(close, 5)` returns all NaN, as today.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Integer literal windows `1 <= d <= nDays` give identical values for all eight operators, including leading NaN rows and NaN for windows with fewer than `d` valid values (Requirements 3.1, 3.2). The operator code path for `d <= nDays` is byte-for-byte unchanged; the early return is the only new branch.
- Literal windows that are NaN, `< 1`, non-integer, or `Infinity` (`1e400`) keep today's error messages: "requires a numeric parameter, got NaN" and "requires a positive integer parameter, got X", prefixed by "Error calling function {name}: " (Requirement 3.3). Existing tests in `tests/engine/evaluate.test.ts` lines 711-758 assert these substrings.
- Wrong argument counts return the same "expects N argument(s), got M" error, with the same precedence as today relative to errors in the arguments (Requirement 3.5).
- Errors in data arguments (undefined field, undefined cell, nested failures) are returned unchanged and take precedence over window validation, exactly as today (Requirement 3.6).
- `evaluate` never throws, is deterministic, and does not mutate its inputs (Requirement 3.7). Missing values remain NaN; stocks remain independent (Requirement 3.8).
- `ROLLCORR` keeps its dimension-mismatch check ahead of everything else, including the new early return.
- Non-ts operators, `IF`, and `Literal`, `DataField`, `CellRef`, `UnaryOp`, `BinaryOp` nodes outside a time-series window position are untouched (Requirement 3.9).

**Scope:**
All inputs that do NOT satisfy isBugCondition are unaffected by this fix. This includes:
- time-series calls with an integer literal window `<= nDays`
- time-series calls with an invalid literal window (NaN, `< 1`, non-integer, `Infinity`)
- time-series calls with the wrong number of arguments
- Every non-ts function call and every non-function AST node

## Hypothesized Root Cause

1. **Window loop bounded by `d`, not `nDays`**: In `ROLLMEAN`, `ROLLSUM`, `ROLLSTD`, `ROLLRANK`, `ROLLWMA` and `ROLLCORR`, the inner loop runs from `k = t - d + 1` to `t` and skips `k < 0` with an `if` instead of clamping the start index. For `d > nDays`, almost all of the `d` iterations hit the skip branch, so cost is `nDays · nStocks · d`. With `d = 1e8` and 15 cells that is 1.5e9 iterations (the observed 1.8 s).
   - `LAG` and `CHANGE` loop `for (let t = d; t < x.nDays; t++)`, which already performs zero iterations when `d >= nDays`. They are not slow today, but they receive the same early return so that all eight operators share one explicit precondition.
   - When `d <= nDays`, the inner loop runs at most `d <= nDays` times, which is within the bound required by Requirement 2.1, so no change is needed on that path.

2. **No upper bound on window validation**: `extractScalar` checks `Number.isInteger(value) && value >= 1` but nothing relative to `nDays`, and the tokenizer accepts exponent notation, so `1e21` (which `Number.isInteger` accepts) reaches the operators.

3. **Window evaluated as a matrix**: `evaluateFunctionCall` (lines 217-248) evaluates every argument with `evaluate` before dispatch, and `applyFunction` passes `args[1]` (or `args[2]` for `ROLLCORR`) to `extractScalar`, which reads `data[0]`. Any expression is accepted as a window, and its value comes from day 0 of stock 0.

4. **Generator rarely produces large integer windows**: In `tests/engine/evaluate.prop.test.ts`, literals come from `fc.double({ min: 0, max: 1e10 })`. Most are fractional and rejected, but integral values near the top of the range are occasionally generated in a window position, which explains the intermittent hang and the earlier reduction of `numRuns`.

## Correctness Properties

Property 1: Bug Condition - Bounded-time time-series evaluation and literal-only windows

_For any_ AST and context where isBugCondition holds, the fixed `evaluate` SHALL finish in under 1 second without running any loop more than `nDays` times per stock, SHALL return `{ ok: true }` with an all-NaN matrix of the input shape when the window is an integer `Literal` greater than `nDays` (up to `1e21`), and SHALL return `{ ok: false }` with a message naming the function and containing "numeric literal" when the window is not a `Literal` node (unless a data argument fails first, in which case that data-argument error is returned).

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**

Property 2: Preservation - Unchanged results for valid, invalid-literal and non-ts inputs

_For any_ AST and context where isBugCondition does not hold, the fixed `evaluate` SHALL produce the same `Result` as the original `evaluate`: the same `ok` flag, identical matrix values (NaN in the same positions) for successes, and the same error message for failures, preserving operator semantics for windows `1 <= d <= nDays`, existing window-validation errors, argument-count errors, data-argument error precedence, determinism, and the never-throws guarantee.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `src/engine/operators.ts`

**Functions**: `LAG` (line 36), `CHANGE` (76), `ROLLMEAN` (118), `ROLLSUM` (171), `ROLLSTD` (225), `ROLLRANK` (294), `ROLLWMA` (1082), `ROLLCORR` (1152)

**Specific Changes**:
1. **Early return when `d > x.nDays`**: Directly after `const result = createMatrix(x.nDays, x.nStocks);` add
   ```ts
   // Window longer than the series: every window has < d valid values.
   if (d > x.nDays) {
     return result;
   }
   ```
   `createMatrix` fills with NaN, so `result` is already the correct all-NaN output. In `ROLLCORR` the block goes after the existing dimension check, so mismatched shapes still throw first.
   - The comparison is strict: `d = nDays` takes the normal path (Requirement 3.2).
   - Update each docblock's preconditions to say "if d > x.nDays, returns an all-NaN matrix without iterating over the window", and change the stale `d < x.nDays` precondition on `LAG` accordingly.
   - No change to the loops for `d <= nDays`. Hot loops keep direct `x.data[k * x.nStocks + i]` indexing.

**File**: `src/engine/evaluate.ts`

**Functions**: `evaluateFunctionCall` (lines 217-248), `applyFunction` (306-367), `extractScalar` (386-402)

2. **Read the window from the AST**: Replace `extractScalar(matrix, functionName)` with a pure helper
   ```ts
   function extractWindow(node: ASTNode, functionName: FunctionName): number
   ```
   - If `node.type !== 'Literal'`: throw an `Error` with message `Function {functionName} window must be a numeric literal, got {node.type}`.
   - Otherwise let `value = node.value` and apply today's checks in today's order with today's messages: `Number.isNaN(value)` gives "requires a numeric parameter, got NaN"; `!Number.isInteger(value) || value < 1` gives "requires a positive integer parameter, got {value}". `Number.isInteger(Infinity)` is false, so `1e400` stays rejected.
   - No upper bound against `nDays` here; the operators handle `d > nDays`.
   - The thrown `Error` is caught by the existing `try/catch` in `evaluateFunctionCall`, which wraps it as `Error calling function {name}: ...` with `node` set to the FunctionCall. That catch is not silent; it converts to the `Result` error channel as today.

3. **Negative windows**: `UnaryOp neg (Literal 5)` is not special-cased. It is rejected as a non-literal ("window must be a numeric literal, got UnaryOp"). No existing test asserts the message for a parsed negative window (only `Literal -1`, built directly as an AST, in `tests/engine/evaluate.test.ts` line 711, and that path still yields "positive integer parameter"). Requirement 3.4 asks only for an EvaluationError, which this satisfies.

4. **Evaluate only the data arguments for time-series calls**: Add a lookup
   ```ts
   const WINDOW_ARITY: Partial<Record<FunctionName, number>> = {
     LAG: 2, CHANGE: 2, ROLLMEAN: 2, ROLLSUM: 2,
     ROLLSTD: 2, ROLLRANK: 2, ROLLWMA: 2, ROLLCORR: 3,
   };
   ```
   In `evaluateFunctionCall`, when `WINDOW_ARITY[ast.name]` is defined and `ast.args.length === arity`:
   - evaluate `ast.args[0 .. arity-2]` left to right with short-circuit on error (same order as today);
   - inside the existing `try`, compute `d = extractWindow(ast.args[arity-1], ast.name)` and call a new `applyTimeSeries(name, data: Matrix[], d: number): Matrix` that dispatches to the eight operators.
   Remove the time-series cases from `applyFunction`, which keeps the cross-sectional and `IF` cases.

5. **Wrong argument count keeps the old path**: When the call is a time-series call but `ast.args.length !== arity`, run today's logic unchanged: evaluate all arguments left to right (short-circuit on error), then throw the existing `Function {name} expects {arity} argument(s), got {n}` error inside the `try`. No window is read in this branch.

**Error precedence (deterministic rule)**, for a time-series FunctionCall:
1. Data-argument evaluation errors, left to right (first failure wins).
2. Argument-count error, if the count is wrong (in that case all arguments are evaluated first, as today, so step 1 covers every argument).
3. Window errors: non-literal, then NaN, then non-integer or `< 1`.
4. Operator errors (for example `ROLLCORR` dimension mismatch).

This rule was chosen over "validate the window first" because it keeps Property 2 exact. With window-first ordering, an input such as `ROLLMEAN(A9, 2.5)` with `A9` undefined (not in C) would change its message from "Undefined cell reference" to "positive integer parameter". With data-first ordering, every non-bug input returns the same error as today. Evaluating data arguments before rejecting a non-literal window costs at most one pass over bounded-size matrices, and nested time-series calls inside them are themselves bounded by change 1.

6. **Typing**: No `any` is introduced. `WINDOW_ARITY` uses `Partial<Record<FunctionName, number>>`; `applyTimeSeries` uses an exhaustive `switch` over the eight names with a `throw` for anything else. The existing `(ast as any).type` in the `evaluate` default branch is outside this fix and left as is.

**File**: `.kiro/specs/formula-engine/requirements.md`

7. **Note on Requirement 6.1.6** (the only change to the formula-engine spec): append to the line `6.1.6. Evaluator processes FunctionCall nodes by evaluating all arguments then applying function`:
   > Note: the window argument of time-series functions is read from the AST as a numeric Literal node and is not evaluated as a matrix.

**File**: `tests/engine/evaluate.prop.test.ts`

8. **Generator for large window literals**: Add
   ```ts
   const arbitraryWindowLiteral = fc.oneof(
     fc.integer({ min: 1, max: 20 }),                 // in range and just past nDays (contexts have 2..8 days)
     fc.constantFrom(1e8, 1e10, 1e15, 1e21),          // the reported pathological values
     fc.integer({ min: 21, max: 2 ** 31 - 1 }),       // large integers
     arbitraryFinitePositiveNumber                    // fractional and 0, still rejected
   ).map(value => ({ type: 'Literal' as const, value }));
   ```
   and a new recursive case in `arbitraryAST`'s `fc.oneof`: a time-series `FunctionCall` built from a ts name, `arity - 1` data arguments from `tie('ast')`, and the window from `arbitraryWindowLiteral`. Also widen the base `Literal` case to `fc.oneof(arbitraryFinitePositiveNumber, fc.constantFrom(1e8, 1e10, 1e21))` so random-arity calls can also carry large literals. Every generated AST is still valid input, so the existing tests become stronger, not weaker.

9. **Timing property** (new test): for `arbitraryAST()` and `arbitraryContext()`, measure `performance.now()` around one `evaluate` call and assert the elapsed time is `< 1000` ms. `numRuns: 1000`. Annotated `**Validates: Requirements 2.4**`.

10. **numRuns >= 1000 for every property**: The seven existing tests currently use 1000, 100, 100, 200, 100, 100 and 200 runs. Set all of them to 1000 and remove the "Reduced from" comments. If any test exceeds Vitest's default 5 s per-test timeout, pass an explicit timeout as the third argument to `it` (for example `30_000`) instead of lowering runs. The depth-6 test is the most likely to need it.

11. **Remove `any` from the test file**: Change `let error: any = null;` to `let error: unknown = null;` (the value is only interpolated into a string). This file is being edited anyway, and the workspace rules forbid `any`.

**File**: `tests/engine/operators.test.ts.backup`

12. **Delete** the file. It is not picked up by Vitest and duplicates `tests/engine/operators.test.ts`.

## Testing Strategy

### Validation Approach

First, surface counterexamples on the unfixed code to confirm both root causes. Then verify the fix (Property 1) and preservation (Property 2), and finish with a full `npm test -- --run` in which every test file completes.

### Exploratory Bug Condition Checking

**Goal**: Demonstrate the bug on unfixed code and confirm or refute the root-cause hypotheses before changing source files.

**Test Plan**: Write the cases below in `tests/engine/evaluate.test.ts` and `tests/engine/operators-timeseries.test.ts` and run them on the unfixed code. Vitest's timeout cannot interrupt a synchronous loop, so exploration uses only windows that finish in seconds (`1e7`, `1e8`). Do not run `1e10` or `1e21` against unfixed code, because the process would hang.

**Test Cases**:
1. **ROLLRANK 1e8 timing**: `ROLLRANK(close, 1e8)` on a 5×3 context; assert elapsed `< 1000` ms (will fail on unfixed code, about 1.8 s).
2. **Linear scaling in d**: time `ROLLMEAN(x, 1e6)` and `ROLLMEAN(x, 1e7)` on a 5×3 matrix; the ratio is near 10 (confirms root cause 1; informative, not a pass/fail assertion).
3. **Non-literal window accepted**: `ROLLMEAN(close, close*3)` with `close[0][0] = 1`; assert `ok === false` (will fail on unfixed code: returns `ok: true` with window 3).
4. **Cell window**: `ROLLMEAN(close, A1)` with `A1` all `2`; assert `ok === false` (will fail on unfixed code).
5. **Arithmetic window**: parse and evaluate `ROLLMEAN(close, 2+3)`; assert `ok === false` (will fail on unfixed code).

**Expected Counterexamples**:
- Elapsed time grows linearly with `d` although every output is NaN.
- Non-literal windows return `ok: true`, with the window taken from `data[0]`.
- If test 2 does not scale linearly, re-examine whether time goes elsewhere (for example array allocation in `ROLLRANK`) before applying change 1.

### Fix Checking

**Goal**: Verify that for all inputs in C, the fixed evaluator meets Property 1.

**Pseudocode:**
```
FOR ALL (ast, context) WHERE isBugCondition(ast, context) DO
  t0 := now()
  result := evaluate'(ast, context)
  ASSERT now() - t0 < 1000 ms
  w := window node of the offending call
  IF w.type = 'Literal' AND isInteger(w.value) AND w.value > nDays THEN
    ASSERT the offending call's matrix is all NaN with shape (nDays, nStocks)
  ELSE IF w.type ≠ 'Literal' AND data arguments evaluate ok THEN
    ASSERT result.ok = false AND result.error.message CONTAINS 'numeric literal'
  END IF
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs not in C, the fixed evaluator returns the same `Result` as the original.

**Pseudocode:**
```
FOR ALL (ast, context) WHERE NOT isBugCondition(ast, context) DO
  ASSERT evaluate(ast, context) = evaluate'(ast, context)
END FOR
```

**Testing Approach**: Property-based testing is used for preservation because it covers many window values, matrix shapes and NaN patterns automatically. The original code cannot run in the same process as the fixed code, so preservation is checked against oracles that are equal to F on ¬C:
- For `1 <= d <= nDays`, the operator code path is unchanged, so `evaluate'` of `<op>(data, Literal d)` must equal calling `ops.<op>` directly on the evaluated data arguments with `d`.
- Existing value-level unit tests (`tests/engine/operators-timeseries.test.ts`) and invariant property tests (`tests/engine/operators.prop.test.ts`) were written against F and must pass unchanged.

**Test Plan**: Run the full suite on unfixed code first and record the pass list (excluding any test that would hang). After the fix, the same list must pass, plus the new tests.

**Test Cases**:
1. **In-range window equivalence**: For random matrices and integer `d` in `[1, nDays]`, `evaluate` of each time-series call equals the direct operator call element-wise (NaN-aware).
2. **Boundary `d = nDays`**: `ROLLMEAN`/`ROLLSUM` give a value on the last row when all values are valid; `LAG`/`CHANGE` return all NaN.
3. **Invalid literal messages**: `Literal` windows `NaN`, `0`, `-1`, `2.5`, `Infinity` produce the same messages as today ("numeric parameter", "positive integer parameter").
4. **Error precedence**: `ROLLMEAN(A9, 2.5)` with `A9` undefined returns "Undefined cell reference"; `ROLLMEAN(close)` and `ROLLCORR(close, 5)` return "expects N argument(s)".
5. **Determinism and never-throws**: the existing properties in `tests/engine/evaluate.prop.test.ts`, now at 1000 runs with the large-literal generator.

### Unit Tests

- Each of the eight operators with `d = nDays + 1`, `d = 1e8` and `d = 1e21` returns an all-NaN matrix of the input shape (`tests/engine/operators-timeseries.test.ts`).
- `ROLLCORR` with mismatched shapes and `d = 1e21` still throws the dimension error.
- `evaluate`: `ROLLRANK(close, 1e8)` on 5×3 returns an all-NaN 5×3 matrix; `ROLLMEAN(close, 1e21)` returns all NaN; `ROLLMEAN(close, 1e400)` returns "positive integer parameter".
- `evaluate`: `close*3`, `A1`, `2+3` and `-5` windows return an error whose message contains the function name and "numeric literal".
- Existing tests at `tests/engine/evaluate.test.ts` lines 711-758 pass unchanged.

### Property-Based Tests

- `tests/engine/operators.prop.test.ts`: for every time-series operator, any matrix (2-10 days) and any integer `d` in `(nDays, 1e21]`, the output is all NaN with the input shape. This gives each operator a property test covering the new branch.
- `tests/engine/evaluate.prop.test.ts`: the timing property from change 9 (`< 1000` ms per evaluation, window literals up to `1e21`, 1000 runs).
- `tests/engine/evaluate.prop.test.ts`: for any time-series call whose window is a generated non-literal AST, the result is `ok: false`, and the message contains "numeric literal" whenever the data arguments evaluate successfully.
- `tests/engine/evaluate.prop.test.ts`: in-range equivalence (preservation test case 1), 1000 runs.
- All existing properties in `tests/engine/evaluate.prop.test.ts` raised to `numRuns: 1000`; no property deleted or weakened.

### Integration Tests

- Parse then evaluate source strings end to end: `XRANK(ROLLRANK(close, 1e8))` returns an all-NaN matrix quickly; `ROLLMEAN(close, 5)` matches today's output; `ROLLMEAN(close, 2+3)` returns the "numeric literal" error.
- Run the full suite with `npm test -- --run`. Every test file must complete (none hang), and the depth-6 and timing properties must finish within their configured timeouts.
- After the suite passes, delete `tests/engine/operators.test.ts.backup` (if not already removed), then commit with `git add src tests .kiro README.md` followed by `git commit`. Never use `git add -A`.
