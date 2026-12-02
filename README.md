# Row-Quant

VisiCalc (1979) resurrected as a quant research workbench. Every cell holds an alpha expression, cells reference other cells, and recalculating runs a backtest.

Built with [Kiro](https://kiro.dev) for Kiroween 2026 (Resurrection category). Specs, steering docs and hooks live in [`.kiro/`](.kiro).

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

## How Kiro was used

Kiro authored the formula-engine spec (`formula-engine/tasks.md`) and is driving implementation task by task. Task 1 — defining AST types and the Matrix data structure — has been marked in-progress (`[-]`), indicating Kiro has started generating `src/engine/ast.ts` with node types, the `Matrix` interface, and helper functions.

Formula-engine requirements update (4.1.14a): `max` and `min` are written in function-call form, `max(a, b)` / `min(a, b)`, and parse to the binary operators max/min instead of a function call. Any argument count other than 2 is a parse error.

## License

MIT
