---
inclusion: fileMatch
fileMatchPattern: ["src/engine/**", "tests/**"]
---

# Expression semantics (source of truth for the engine)

Every value is a matrix X[t][i]: day t, stock i. Scalars broadcast. NaN propagates unless stated.

## Data fields
`open high low close volume vwap returns` (returns = close[t]/close[t-1] - 1), `sector` (group label).

## Cross-sectional (per day, across stocks; NaNs ignored and preserved)
- `XRANK(x)`: percentile rank in [0, 1]; ties get the average rank; a single valid value gets 0.5.
- `XZSCORE(x)`: (x - mean) / std; all-equal row -> 0.
- `XSCALE(x)`: x / sum(|x|) so the row's absolute values sum to 1; all-zero row stays 0.
- `SECTOR_DEMEAN(x, sector)`: subtract the group mean within each sector.

## Time-series (per stock, across days; window d >= 1, integer)
- `LAG(x, d)`: x[t-d]; first d rows NaN.
- `CHANGE(x, d)`: x[t] - x[t-d].
- `ROLLMEAN(x, d)`, `ROLLSUM(x, d)`, `ROLLSTD(x, d)` (population std).
- `ROLLRANK(x, d)`: rank of x[t] within the last d values, in [0, 1].
- `ROLLWMA(x, d)`: weighted mean, weights d, d-1, ..., 1 (newest heaviest).
- `ROLLCORR(x, y, d)`: Pearson correlation over the window; clamped to [-1, 1].
- Windows with fewer than d valid values -> NaN.

## Element-wise
`+ - * /` (division by 0 -> NaN), unary `-`, `abs sign log sqrt`, `max(x,y) min(x,y)`,
comparisons `< > <= >= ==` -> 1/0, `IF(cond, a, b)` (NaN from cond or selected branch only).

## Cell references
`A1`, `B12` etc. refer to another cell's matrix. Cycles are an error reported on every cell in the cycle.

## Backtest (delay 1)
1. weights w[t]: stocks with NaN alpha get weight 0; for valid alpha, demean across those stocks (market neutral), then scale so sum|w[t]| = 1.
2. daily pnl[t+1] = sum_i w[t][i] * returns[t+1][i].
3. Metrics: annualized Sharpe = mean/std * sqrt(252); annual return = mean * 252;
   turnover = mean over t of sum|w[t] - w[t-1]|; max drawdown on cumulative pnl.

## Invariants (must be property-tested)
- rank and ROLLRANK outputs are in [0, 1] or NaN.
- rank is invariant to any strictly increasing transform of its input.
- ROLLCORR output is in [-1, 1] or NaN.
- SECTOR_DEMEAN output has group mean 0 (within relative float tolerance).
- Backtest weights each day: sum = 0 and sum|w| = 1 (or all 0), within relative tolerance.
- Backtest weights: NaN alpha => weight exactly 0.
- LAG(x, d) shifted back by d equals x.
- parse(print(ast)) == ast for any generated AST with non-negative finite literals.
- Tokenizer supports exponent notation (1e-5, 1E+21).
- IF propagates NaN only from cond and the selected branch.
- Evaluation is deterministic and never throws on generated valid expressions.
