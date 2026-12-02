# Nonogram solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Yudhi756/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Yudhi756/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fast, correct nonogram (paint-by-numbers) solver in a single TypeScript file,
built for make.fun's "Build the best nonogram solver, 2 December 2026" bounty.

## How it works

- **Exact DP line solving**: each row and column is solved exactly by forward /
  backward dynamic programming over its block clues, so every cell all
  consistent placements agree on is forced. Propagated to a fixed point.
- **Full probing**: at every search node, each unknown cell is tried both ways
  with propagation. A value that contradicts is ruled out; cells both trials
  agree on are forced. Probing also picks the branch: the cell whose two trials
  force the most (maximin).
- **Placement branching**: the search branches on the placements of the
  most-constrained line (fewest placements), falling back to the probed best
  cell. Any grid satisfying every clue counts, so the first solution found wins.
- **Deterministic work budget**: the search is budgeted by line solves, never
  by the wall clock, so two runs on the same input produce byte-identical
  output. A puzzle the budget cannot finish still gets a format-valid grid.

## Usage

```sh
node main.ts
```

Reads puzzles from `$MAKEFUN_INPUT_DIR` (default `/input`): one `puzzle.txt`
per instance id. Writes one `solution.txt` per instance id into
`$MAKEFUN_OUTPUT_DIR` (default `/output`): one line per row, `#` filled,
`.` empty.

Local test on the kit's practice set:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Local results (practice set)

| set | score | time |
| --- | --- | --- |
| practice (kit) | 600,000 / 1,000,000 (6 of 10 puzzles) | ~10 s |
| fresh redraws (k=1..3) | 500,000–600,000 | ~10 s |

The house baseline (line-guess) scores 200,000 on the same practice set.
The four 60–70-cell puzzles are the hard ones: random planted grids at ~50%
density that line solving alone cannot finish, and the search budget caps the
time spent on them so the whole set stays far inside the 60 s wall.

## License

MIT — see [LICENSE](LICENSE).
