# next-work

Puts the next work item on the bench: the first open child of the issue, in the tracker's order, with no open blockers.

| | |
| --- | --- |
| Kind | module |
| Inputs | — |
| Output | `{ work: {id,ref,title,body} \| null, remaining }` |
| Eval | — |
| Used by | `feature` |

Children, their order and their blockers are tracker data, read through the port, never from the body (GitHub: sub-issues by number and native issue dependencies; bd: an epic's beads by priority, then `blocks` edges; local: `children` and `blockedBy`). Assigning `ctx.work` opens the child's scope. `work: null` with `remaining: 0` means all done; with more, all are blocked. A child with children of its own is refused.
