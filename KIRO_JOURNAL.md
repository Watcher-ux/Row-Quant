# Kiro Build Journal — Row-Quant

Running notes for the Kiroween 2026 write-up (how Kiro was used). Newest entries at the bottom.

## 2026-11-20 — Day 1: idea, steering, first spec

**Idea.** Resurrection category: VisiCalc (1979) brought back as a quant research workbench. Each cell holds a spreadsheet-style alpha formula, and recalculating runs a backtest. Chosen over a Yahoo Pipes revival because VisiCalc is better known, and an alpha formula is already a spreadsheet cell.

**Steering (written before any code).** Four docs in `.kiro/steering/`:
- `product.md`, `tech.md`, `structure.md`: always included.
- `semantics.md`: fileMatch on `src/engine/**` and `tests/**`. This is the source of truth for every operator and for the backtest, and it lists the invariants that must be property-tested.
- Why: Kiro gets the exact operator semantics only when it is working on engine code, so they don't take up context during UI work.

**Spec: `formula-engine`, design-first workflow.** Prompt in `SPEC_PROMPT.md`. Picked design-first because the engine is mostly math whose semantics are fixed in advance, so the design drives the requirements rather than the other way round. Kiro produced requirements (10 EARS groups), design (with 10 correctness properties) and 26 tasks in 8 waves. Cost: ~12 credits, ~30 min.

**Spec review before running any task.** Found these on paper:
- Bug: the backtest demeaned weights across all stocks, so stocks with NaN alpha still got a nonzero position. Root cause: my own ambiguous wording in `semantics.md`. Fix: weight 0 for NaN alpha, demean and scale over valid stocks only, plus a property test for it.
- `IF` would have propagated NaN from the branch it didn't select.
- The round-trip property test would have failed: negative literals parse as `neg(x)`, and the tokenizer didn't support exponents.
- Absolute 1e-10 tolerances fail on large-magnitude inputs such as volume. Switched to relative tolerances.
- Rank-invariance test: affine float transforms can create ties. Switched to integer matrices and an `x³` transform.
- `ROLLCORR` can overshoot ±1 from float error, so it is now clamped and has a range test.
- Missing invariant "evaluate never throws" replaced the near-trivial determinism property test.
- Cut tasks to save credits: dispatch merged into the evaluator, TSDoc and final-validation tasks dropped, benchmark trimmed to one.

**Takeaway for the write-up.** These issues were caught in the spec before any code existed. With vibe coding, the backtest bug would have shown up as a Sharpe ratio that looked plausible but was wrong, and finding it would have meant a debugging session.

**Credits.** 40 free credits, ~28 left after the spec. Held "Run All Tasks" until the 4,000-credit hackathon code arrives.

## 2026-11-20 (evening): spec revision

Gave Kiro one revision prompt with all 8 review fixes. It updated `semantics.md`, requirements, design and tasks together, which was the point of keeping semantics in steering: one source of truth, and the spec followed it.
- Applied: weights only over valid alpha (with a NaN ⇒ 0 property test), IF NaN rule, exponent literals, relative tolerances, rank invariance on integer matrices with x³, ROLLCORR clamp, "never throws" robustness property test. 26 tasks → 22.
- Checked Kiro's output instead of trusting it. Two slips found:
  - It wrote a UTF-8 BOM at the start of `semantics.md`. The BOM sits in front of the front matter and could stop the `fileMatch` inclusion from being recognised, so I stripped it.
  - When it renumbered the tasks it dropped the Web Worker task along with the two I asked to delete. Decided the worker task goes into the upcoming UI spec, where it belongs anyway.

## 2026-11-21: data script (Vibe mode)

Used Vibe mode, not a spec: a one-off fetch script doesn't need requirements and a design. Rule of thumb from here on is specs where correctness matters (the engine) and vibe mode for throwaway tooling.
- Kiro's first version looked right (100 tickers, 11 sectors, adjusted prices, missing days kept as missing), but review caught two problems:
  - `json.dump` would have written bare `NaN`, which isn't valid JSON, so the browser couldn't have loaded the file. Fixed by converting to `null` and writing with `allow_nan=False`.
  - The output would have been about 15 MB. Dropped vwap (the loader computes it), wrote volume as integers, and pinned the date range so results are reproducible.
- Result: `public/data/market.json`, 10.4 MB, 2,513 days × 100 stocks, 2016-11-21 to 2026-11-19. Checked it with a script: valid JSON, no missing values in any field, no price jumps over 1.8× or under 0.45× day to day (so splits are adjusted). Survivorship bias is noted in the README.

## 2026-11-27: engine build, all 22 tasks (Spec mode, Autopilot)

- Hooks: I had hand-written the hook files in the legacy `.kiro.hook` format. Kiro migrated them to `.json` (PostFileSave) but kept the originals, so every hook fired twice. Deleted the legacy files. Narrowed the README hook so it no longer fires on task checkbox changes.
- Fixed task 1 before continuing: `createMatrix` now fills with NaN instead of 0, and hot loops index the array directly instead of going through the bounds-checked helpers. Both added to design.md.
- Ran tasks 1–22 in one prompt, with the rule "run tests after each task, stop on any contradiction, commit each wave". Result: 6 engine modules (~3,100 lines) and 17 test files (~400 tests, about 30 of them property-based). The 2500×100 backtest benchmark runs in ~52 ms against a 100 ms target.
- Review findings:
  - Kiro moved on while `evaluate.prop.test.ts` was hung at 4/7, against the stop-on-red rule.
  - Root cause of the hang: time-series operators loop over the window value `d` even when it is larger than the number of days. `ROLLRANK(close, 1e8)` on a 5×3 matrix takes 1.8 s, and larger literals effectively freeze the evaluator. The random AST generator occasionally produces such literals, which made the test hang only sometimes.
  - The window argument was read from `matrix.data[0]` of any expression, so `ROLLMEAN(close, close*3)` was silently accepted.
  - Kiro had lowered numRuns in some property tests "for speed", which hid the hang rather than fixing it.
  - Only wave 1 was committed. Kiro stopped mid-commit for the rest.

## 2026-12-01: function names, VisiCalc style

Renamed every formula function to uppercase spreadsheet names to match the 1979 theme: XRANK, XZSCORE, XSCALE, SECTOR_DEMEAN, LAG, CHANGE, ROLLMEAN, ROLLSUM, ROLLSTD, ROLLRANK, ROLLWMA, ROLLCORR and IF. Data fields stay lowercase (`close`, `volume`), so a formula reads like `XRANK(CHANGE(close, 5))`. The parser needed no change because it treats any identifier followed by `(` as a function call. The rename went through the code, the tests, both specs, the steering docs and git history in one pass. All 422 existing tests passed afterwards. The in-progress bug-fix spec and its tests were carried over with the new names, so Kiro can resume it.

## 2026-12-01: window bug fixed (Bug Fix mode)

Bug Fix mode turned the review finding into its own spec, `ts-window-bound-fix`: a formal bug condition, 10 behaviours that must not change, and an 8-task plan.
- **Order of work:** first a test that reproduces the bug (it failed on the old code: `ROLLRANK(close, 1e8)` took 1.8–2.4 s), then preservation property tests recording what currently works, then the fix, then the reproduction test passing.
- **The fix:** every rolling function returns all-NaN immediately when the window is larger than the number of days, and the window argument now has to be a numeric literal.
- **Verified independently:** `ROLLRANK(close, 1e8)` takes 0.37 ms (was 1,781 ms). `ROLLMEAN(close, 1e21)` returns instantly. `ROLLMEAN(close, close*3)` now gives a clear error. `evaluate.prop.test.ts`, which used to hang, finishes in 2 s. 11 of its 13 property tests are back to 1,000 runs (the timing test uses 16, one other uses 200), and the whole suite passes (521 tests).

## 2026-12-02: workbench UI (Quick Spec), max/min bug, live deploy

- **Quick Spec, 5 waves, 781 tests** (172 of them for the UI), including 11 property-test files. Before writing any code, Kiro pushed back on the plan in four places: a fourth build error, a missing control for the CRT effect, marking every cell in a cycle, and swapping one demo formula that made no financial sense.
- **Kiro found a real engine bug on its own.** While checking that every `/?` help example actually evaluates, it noticed that `max(a, b)` and `min(a, b)` parsed as unknown function calls and always showed ERR, even though the evaluator handled them. Fixed with my approval, with tests that go through parse then evaluate.
- **Property tests in the UI caught two edge cases:** `/` followed by `ſ` (U+017F) ran `/S`, because JavaScript upper-cases that character to S; and a PnL curve with a near-zero range drew NaN coordinates.
- **Deployed to Vercel** at row-quant.vercel.app, which now auto-deploys on every push to main. Checked live: the demo sheet computes (A1 Sharpe −0.26), `XRANK(max(close, open))` works, and a bad formula shows the spooky error.
