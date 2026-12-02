---
inclusion: always
---

# Structure

```
src/
  engine/         pure TS, no React imports
    parser.ts     source -> AST
    ast.ts        AST types
    operators.ts  operator implementations
    evaluate.ts   AST + context -> Matrix
    graph.ts      cell dependency graph, topo order, cycle detection
    backtest.ts   Matrix -> weights -> PnL + metrics
    protocol.ts   worker message types (UI <-> worker)
    recalc.ts     pure recalc handler (sheet -> cell results)
    worker.ts     Web Worker entry
  ui/             React UI
    reducer.ts, model.ts                      sheet state and actions
    format.ts, functions.ts, demo.ts          display formatting, function reference, demo sheet
    storage.ts, chart.ts                      save/load, PnL chart geometry
    App, Grid, StatusLine, EditLine, CommandMenu, BacktestPanel, HelpView, ErrorBoundary (.tsx)
  data/
    loader.ts     loader for the bundled dataset
scripts/          one-off data prep scripts
tests/            engine/, data/, ui/ mirror src/engine, src/data, src/ui;
                  *.test.ts unit, *.prop.test.ts property-based
```

Engine code must not import from `ui/`. UI talks to the engine only through the worker messages.
Enforced by `tests/engine/boundary.test.ts`.
