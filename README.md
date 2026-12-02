# Row-Quant

VisiCalc (1979) resurrected as a quant research workbench. Every cell holds an alpha expression, cells reference other cells, and recalculating runs a backtest.

![Row-Quant workbench](docs/screenshot.png)

_Screenshot still to be added._

Built with [Kiro](https://kiro.dev) for Kiroween 2026 (Resurrection category). Specs, steering docs and hooks live in [`.kiro/`](.kiro).

## Using the workbench

The demo sheet loads on your first visit. The status line at the top shows the cursor cell, its formula, the mode and the cell's note.

| Key | Action |
| --- | --- |
| Arrow keys | Move the cursor |
| Enter, or start typing | Edit the cursor cell |
| Enter (while editing) | Commit the formula and recalculate |
| Esc | Cancel the edit |
| `/` | Open the command menu |

Commands in the `/` menu:

| Command | Action |
| --- | --- |
| `/B` | Blank the cursor cell |
| `/C` | Clear the whole sheet (asks Y/N) |
| `/S` | Save the sheet to this browser |
| `/L` | Load the saved sheet |
| `/T` | Toggle the CRT effect |
| `/?` | Help: the function reference |

## Formula reference

A cell holds a data field, an expression, or a reference to another cell (`A1 * B2`). Every value is a matrix of days x stocks.

### Data fields

| Field | Meaning | Example |
| --- | --- | --- |
| `open` | Daily open price | `close - open` |
| `high` | Daily high price | `high - low` |
| `low` | Daily low price | `(close - low) / (high - low)` |
| `close` | Daily close price | `CHANGE(close, 5)` |
| `volume` | Daily share volume | `XZSCORE(volume)` |
| `vwap` | Typical price, see note | `close / vwap - 1` |
| `returns` | `close[t] / close[t-1] - 1` | `-returns` |
| `sector` | Sector group label | `SECTOR_DEMEAN(returns, sector)` |

`vwap` is approximated as `(high + low + close) / 3`, the typical price. It is not volume-weighted, because the dataset has no intraday data.

### Operators

| Syntax | Meaning | Example |
| --- | --- | --- |
| `x + y`, `x - y` | Add, subtract | `close - open` |
| `x * y`, `x / y` | Multiply, divide (divide by 0 is blank) | `volume / ROLLMEAN(volume, 20)` |
| `-x` | Negate | `-returns` |
| `x < y`, `x > y`, `x <= y`, `x >= y`, `x == y` | Compare: 1 if true, else 0 | `close > LAG(close, 1)` |
| `abs x` | Absolute value | `abs returns` |
| `sign x` | Sign: -1, 0 or 1 | `sign CHANGE(close, 1)` |
| `log x` | Natural log | `log volume` |
| `sqrt x` | Square root | `sqrt volume` |

`max` and `min` are operators written in function-call form, `max(a, b)` and `min(a, b)`. They are listed with the functions below.

### Functions

| Signature | Description | Example |
| --- | --- | --- |
| `XRANK(x)` | Percentile rank across stocks each day, in [0, 1]; ties share the average rank | `XRANK(CHANGE(close, 5))` |
| `XZSCORE(x)` | Cross-sectional z-score each day: (x - mean) / std; an all-equal day gives 0 | `XZSCORE(volume)` |
| `XSCALE(x)` | Scale each day so the absolute values across stocks sum to 1 | `XSCALE(-returns)` |
| `SECTOR_DEMEAN(x, sector)` | Subtract the sector mean from each stock each day | `SECTOR_DEMEAN(returns, sector)` |
| `LAG(x, d)` | Value d days ago; the first d days are blank | `LAG(close, 1)` |
| `CHANGE(x, d)` | Difference from d days ago: x[t] - x[t-d] | `CHANGE(close, 5)` |
| `ROLLMEAN(x, d)` | Mean over the last d days | `ROLLMEAN(returns, 20)` |
| `ROLLSUM(x, d)` | Sum over the last d days | `ROLLSUM(returns, 5)` |
| `ROLLSTD(x, d)` | Population standard deviation over the last d days | `ROLLSTD(returns, 20)` |
| `ROLLRANK(x, d)` | Rank of today's value within the last d days, in [0, 1] | `ROLLRANK(volume, 10)` |
| `ROLLWMA(x, d)` | Weighted mean over the last d days, newest day weighted heaviest | `ROLLWMA(close, 10)` |
| `ROLLCORR(x, y, d)` | Pearson correlation of x and y over the last d days, in [-1, 1] | `ROLLCORR(close, volume, 20)` |
| `IF(cond, a, b)` | a where cond is nonzero, else b | `IF(returns > 0, -returns, 0)` |
| `max(x, y)` | Element-wise larger of x and y | `max(close, open)` |
| `min(x, y)` | Element-wise smaller of x and y | `min(close, open)` |

Time-series windows (`d`) must be numeric literals: `ROLLMEAN(close, 20)` works, `ROLLMEAN(close, A1)` is an error.

### Backtest

A cell's values become market-neutral weights each day (summing to zero, with sum |w| = 1). Weights from day t trade on day t+1 returns (delay 1). The panel reports Sharpe, annual return, turnover and max drawdown.

## Data

The bundled dataset (`public/data/market.json`) contains 10 years of daily OHLCV data for 100 large-cap stocks across all 11 GICS sectors. The universe consists of current S&P 500 constituents as of 2024, so **backtests have survivorship bias** — delisted and bankrupt companies are not included.

To regenerate the data:
```bash
pip install yfinance pandas numpy
python scripts/fetch_data.py
```

## Run locally

```bash
npm install
npm run dev     # app
npm test        # unit + property-based tests
```

The 7 wall-clock tests in `tests/engine/performance.test.ts` can fail on slower machines. The other tests do not depend on speed.

## How Kiro was used

Kiro authored the formula-engine spec (`formula-engine/tasks.md`) and is driving implementation task by task. Task 1 — defining AST types and the Matrix data structure — has been marked in-progress (`[-]`), indicating Kiro has started generating `src/engine/ast.ts` with node types, the `Matrix` interface, and helper functions.

Formula-engine requirements update (4.1.14a): `max` and `min` are written in function-call form, `max(a, b)` / `min(a, b)`, and parse to the binary operators max/min instead of a function call. Any argument count other than 2 is a parse error.

Kiro then wrote the workbench-ui spec (`.kiro/specs/workbench-ui/`) and built the grid, edit line, `/` menu, backtest panel and Web Worker protocol from it, task by task. The same work carried the max/min fix above, so `max(close, open)` and `min(close, open)` parse and appear in the `/?` help.

## License

MIT
