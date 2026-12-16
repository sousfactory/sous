# fix

Addresses blocking review findings or a failed verification, and commits.

| | |
| --- | --- |
| Kind | prompt |
| Inputs | `input`: findings, a PR review or a log; `inputKind`: `review` \| `verify`; `diffRange` |
| Output | `{ filesTouched, testsRun }` |
| Eval | the `verify` checks; max 3 iterations |
| Used by | `task`, `feature` (as `fix` and `fix-review-full`; in `feature` the latter also answers a PR review requesting changes) |

Resumes the implement session in the slice loop (`resume:` in the flow). A finding it refutes, or a departure from the spec it chooses, goes as one line with its reason under `## Decisions` in `spec.md`, the only edit it may make under the spec folder; the next review judges the line.
