# Bugfix Requirements Document

## Introduction

The time-series operators (`LAG`, `CHANGE`, `ROLLMEAN`, `ROLLSUM`, `ROLLSTD`, `ROLLRANK`, `ROLLWMA`, `ROLLCORR`) iterate over the window value `d` even when `d` is larger than the number of days in the matrix. Because the tokenizer accepts exponent notation, a user can type `ROLLRANK(close, 1e8)` (about 1.8 s on a 5×3 matrix) or `ROLLMEAN(close, 1e21)` (effectively hangs). In the browser this freezes the engine worker; in the test suite it makes `tests/engine/evaluate.prop.test.ts` hang intermittently, which led an earlier task to lower that file's `numRuns` values.

A second defect is in how the evaluator obtains the window: it evaluates the window argument as a full matrix and reads `data[0]`. A window expression such as `close*3` therefore silently becomes "whatever the first stock's value is on day 0", which is data-dependent and meaningless.

The bug condition is:

```pascal
FUNCTION isBugCondition(X)
  INPUT: X = (ast, context) where ast contains a time-series FunctionCall node N
  OUTPUT: boolean

  windowNode ← last argument of N
  RETURN (windowNode.type ≠ 'Literal')
      OR (windowNode.type = 'Literal' AND windowNode.value > nDays(context))
END FUNCTION
```

Fix checking: for every X where isBugCondition(X), evaluation finishes in bounded time (no loop runs more than nDays iterations per stock), returns an all-NaN matrix for an oversized literal window, and returns an EvaluationError for a non-literal window. Preservation checking: for every X where NOT isBugCondition(X), the fixed evaluator returns exactly the same Result as the current one.

The housekeeping items in the bug report (restoring `numRuns`, deleting `tests/engine/operators.test.ts.backup`, running `npm test`, committing with `git add src tests .kiro README.md`) are process steps and are tracked in tasks.md rather than as behavioral requirements here.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN any time-series operator (`LAG`, `CHANGE`, `ROLLMEAN`, `ROLLSUM`, `ROLLSTD`, `ROLLRANK`, `ROLLWMA`, `ROLLCORR`) is called with a window `d` greater than the matrix's `nDays` THEN the system runs loops whose iteration count grows with `d` rather than with `nDays`

1.2 WHEN `ROLLRANK(close, 1e8)` is evaluated on a 5×3 matrix THEN the system takes about 1.8 seconds to return

1.3 WHEN a time-series operator is evaluated with a very large literal window such as `1e10` or `1e21` THEN the system does not finish in practical time, blocking the engine worker

1.4 WHEN the evaluation property tests in `tests/engine/evaluate.prop.test.ts` generate ASTs containing large window literals THEN the test run hangs intermittently

1.5 WHEN the window argument of a time-series call is not a numeric literal (for example `ROLLMEAN(close, close*3)`, `ROLLMEAN(close, A1)`, or `ROLLMEAN(close, 2+3)`) THEN the system evaluates that argument to a matrix and uses its `data[0]` element as the window, so the result depends on market data in day 0 of stock 0

### Expected Behavior (Correct)

2.1 WHEN any time-series operator is called with a window `d` greater than the matrix's `nDays` THEN the system SHALL return a matrix of the input's shape filled entirely with NaN, without entering any loop that iterates more than `nDays` times

2.2 WHEN `ROLLRANK(close, 1e8)` is evaluated on a 5×3 matrix THEN the system SHALL return an all-NaN 5×3 matrix in time independent of the window value

2.3 WHEN a time-series operator is evaluated with a literal window up to `1e21` THEN the system SHALL return an all-NaN matrix (when the window exceeds `nDays`) in time independent of the window value

2.4 WHEN `evaluate` is called on any generated AST whose time-series window literals range up to `1e21` THEN the system SHALL finish in under 1 second per evaluation, verified by a fast-check property test

2.5 WHEN the window argument of a time-series call is not a `Literal` AST node THEN the system SHALL return `{ ok: false, error: EvaluationError }` whose message names the function and states that the window must be a numeric literal, without reading any element of an evaluated window matrix

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a time-series operator is called with an integer literal window `d` where `1 <= d <= nDays` THEN the system SHALL CONTINUE TO return the same values as today, as defined by formula-engine requirements 3.1.1 through 3.1.23 (including NaN for the first rows and for windows with fewer than `d` valid values)

3.2 WHEN the window `d` equals `nDays` exactly THEN the system SHALL CONTINUE TO compute the operator normally (for example `ROLLMEAN` produces a value on the last row when all `d` values are valid, and `LAG`/`CHANGE` return all NaN because every row is within the first `d` rows)

3.3 WHEN the window literal is less than 1, is not an integer (for example `2.5`), or is non-finite (for example `1e400`, which parses to Infinity) THEN the system SHALL CONTINUE TO return an EvaluationError as required by formula-engine requirement 3.1.24

3.4 WHEN a negative window is written (for example `ROLLMEAN(close, -5)`, which parses to a UnaryOp `neg` node) THEN the system SHALL CONTINUE TO return an EvaluationError

3.5 WHEN a time-series call has the wrong number of arguments THEN the system SHALL CONTINUE TO return the existing argument-count EvaluationError (formula-engine requirement 6.1.10)

3.6 WHEN a time-series call's data arguments (the matrix arguments before the window) contain an undefined data field, undefined cell reference, or other error THEN the system SHALL CONTINUE TO return an EvaluationError rather than a matrix (formula-engine requirements 6.1.7, 6.1.8, 6.1.11)

3.7 WHEN any AST and context are evaluated THEN the system SHALL CONTINUE TO never throw and to return a `Result<Matrix, EvaluationError>` (formula-engine requirement 6.1.14), deterministically and without mutating its inputs (requirements 6.1.12, 6.1.13)

3.8 WHEN a time-series operator returns a matrix THEN the system SHALL CONTINUE TO represent missing values as NaN, never 0, and to process each stock independently (formula-engine requirement 3.1.23)

3.9 WHEN non-time-series operators (cross-sectional, element-wise, binary, unary, `IF`) or Literal, DataField, and CellRef nodes are evaluated THEN the system SHALL CONTINUE TO produce the same results as today

3.10 WHEN existing unit and property tests in `tests/engine/` are run THEN the system SHALL CONTINUE TO pass them all, with no property test weakened, deleted, or given fewer runs than it has today
