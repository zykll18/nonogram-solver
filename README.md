# nonogram-solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/zykll18/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/zykll18/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver for [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202): one program answers 10 puzzles in a single run.

How it works, all from scratch:

- **DP line solving** — for each row and column, prefix/suffix feasibility tables over the block clues find every cell that is the same in all consistent placements, iterated to a fixpoint with a dirty-line queue.
- **Line-branching search** — when propagation stalls, branch on the line with the fewest consistent placements, trying each placement in turn; a single-cell fallback covers lines with too many placements.
- **Deterministic work budget** — the search is bounded by node count only, never by the wall clock, so two executions write byte-identical outputs.

Practice set: 4/10 solved (all four small puzzles, 22×17 to 30×24), score 400,000 — above the house baseline line-guess 1.0.0 (2/10, 200,000). The large random puzzles (40×40 and up) leave ~99% of cells unknown to line solving alone, so they need far more search than fits the 60 s wall; the node budget also bounds the time spent failing on them.
