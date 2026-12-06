# rubiks-cube-solver-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/huangyaomian/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/huangyaomian/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the make.fun bounty
[`rubiks-cube-solver-01-run-20261206`](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) (150 USDC).

A from-scratch implementation of Herbert Kociemba's two-phase algorithm in
TypeScript, Node 22 standard library only, nothing to install. Phase 1 brings
the cube into the subgroup H (oriented corners/edges, UD-slice edges in the
slice); phase 2 solves inside H. Pruning tables are generated at runtime by
BFS, and every budget is a node count, never the clock, so two runs on the
same set write byte-identical solutions. No external solver, library or
service is called, and no precomputed table is downloaded.

## Run it

```sh
MAKEFUN_INPUT_DIR=<set dir> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

It reads each `<set dir>/<id>/cube.txt` (54-char Kociemba facelet string)
and writes `<out dir>/<id>/solution.txt` (half-turn metric, space-separated
moves). A set of 10 instances solves in about 5 seconds on this machine
(limit 60 seconds).

## Local score (practice set)

| | score (of 1,000,000) |
|---|---:|
| this entry | 644,244 |
| house two-phase 1.0.0 baseline | 585,405 |

10/10 instances solved in about 5 seconds (limit 60); two runs byte-identical.
The entry beats the baseline, which is the bar for prize eligibility.
