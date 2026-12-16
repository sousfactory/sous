# pull-request

Lands the branch through a GitHub pull request, reading what a human did to it on every visit.

| | |
| --- | --- |
| Kind | module |
| Inputs | `baseBranch`: the branch the PR targets; `mergedLabel` (optional): the state label to set once merged, e.g. `sous:merged` |
| Output | `{ state, url, number, review?, reviewId?, autoMerge? }`, `state` one of `open`, `merged`, `changes`, `stale`, `closed`, `unlanded` |
| Eval | — |
| Used by | `feature` (last step) |

Needs `remote:` in `sous.yaml` and an authenticated `gh`; every `gh` command names the repository of that remote's URL (`--repo`, `repos/<owner>/<repo>/…`, the host kept for GitHub Enterprise), and a URL naming none fails the step. The first visit pushes the branch, opens a squash PR titled with `merge`'s message (`feat(#N): <title>`) whose body is the merge comment's sub-issues and minor findings under `For #N.` (no closing keyword), turns on squash auto-merge when the repository allows it, comments the URL on the issue and answers `open`: `feature` blocks as a decision, "awaiting review: <url>". A later visit answers `merged` once GitHub merged it (fast-forwards the local base from the remote under `ctx.repoLock`, refusing as `merge` does, removes sandbox, worktree and branch, sets `mergedLabel`, comments); `closed` for a PR closed without merge; `changes` with the review and its `reviewId` for the newest changes-requested review the run has not answered yet; `stale` when the PR conflicts with the base, after fast-forwarding the local base from the remote under the lock so `sync` merges what moved there (a branch that already holds that base answers `open`: GitHub's merge state lags); `unlanded`, cleaning nothing up, when the branch holds commits the merged head lacks (a branch behind it, a human having committed on GitHub, counts as merged; the step fetches `refs/pull/<n>/head` to tell). An approval without auto-merge is squash-merged by the step, then handled as merged; a merge GitHub refuses (checks pending or red, an out-of-date branch, branch protection) answers `open` with gh's error and the URL; with auto-merge pending, or no verdict yet, it answers `open`. New commits since the last push (a fix round, a sync) are pushed first and answer `open`. An open PR no earlier answer of the run names (a crash after `gh pr create`) gets the first visit's bookkeeping: auto-merge, the link on the issue, `open` with `autoMerge`. A merged PR whose branch is gone (a crash after the clean-up) gets only the label, the comment and `merged`. It never force-pushes, rebases or deletes the remote branch.

## Decisions

- Each changes-requested review is answered once, whatever head it was left on: the step answers `changes` only for a review whose id no earlier output of the run carries as `reviewId`, else it reads on (conflict, approval, `open`). Comparing the review's commit with the head looped when a fix round refuted the review and committed nothing. A `--restart` forgets the answered ids.
- `unlanded` stays a state of its own rather than `stale`: the PR is merged, so a sync and a push would land nothing; the flow blocks as a fix and a human decides what the extra commits are worth.
