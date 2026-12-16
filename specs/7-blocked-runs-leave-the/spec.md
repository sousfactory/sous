# Spec: Blocked runs leave the machine: push on blocked, a block's kind (fix or decision), and a pull-request step for the feature flow

- **Issue:** #7
- **Status:** draft

## Problem Statement

A blocked run waits for a human, but the branch it worked on exists only in the worktree on the machine that ran it. To amend the spec, fix a failing test or answer a review finding from somewhere else, the human pushes the branch by hand and, after changing it elsewhere, pulls it by hand before the re-entry. Nothing in sous does either, and nothing says so when it matters.

The same gap keeps the feature most teams ask for first out of reach: a pull request instead of a local squash. A PR is a run whose branch must leave the machine and whose next step depends on what a human did to it elsewhere. Once blocked means "the branch is out of my hands, resumed means it is back", a PR awaiting review is a blocked run with a different reason, and the engine already has the re-entry for it.

What stands in the way is that today every surface treats blocked as a failure: the run line is a warning on stderr, the exit code is 1, `sous status` lists the run under "needs attention", the UI colours it the same red as crashed, and the comment reads "Blocked in `step` after N iterations". A run that opened a PR and waits for a review did what it was asked. Showing it red is wrong and teaches people to ignore red.

## Solution

With a `remote:` in `sous.yaml`, a run that blocks pushes its branch, and a run that re-enters fetches it and fast-forwards its worktree first, so a human can work on the branch from anywhere and the run continues on what they left. A route to `blocked` may say which kind of block it is: `fix`, today's blocked, or `decision`, a run that did its work and waits for someone else's verdict. A decision block keeps the label, the kept worktree and the re-entry, and is shown as waiting: an info line, exit code 0, amber in the UI, a `waiting` row in `sous status`, and an issue comment that names what is awaited. The daemon re-checks this machine's decision blocks on an interval by setting `sous:ready`, so a human never has to touch a label for a PR. On top of that, the default starter's `feature` flow ends in a `pull-request` step: it pushes the branch, opens a squash PR with auto-merge, and blocks as a decision; on re-entry it reads the PR and either closes the books on a merged PR, merges an approved one itself when auto-merge could not, hands requested changes to the fix round, or blocks as a fix on a PR closed without merge. The `task` flow keeps the local squash in `merge`.

## User Stories

### The branch leaves the machine on blocked and comes back on re-entry

1. As a project, I want a `remote:` setting in `sous.yaml` (a remote name, default unset), so that sous knows where a branch goes when a human needs it elsewhere, and a project without a remote changes nothing.
2. As a step author, I want `ctx.remote` to carry that setting, undefined when it is unset, so that a step and the engine agree on one remote.
3. As someone whose run just blocked, I want the run branch pushed to the remote on the transition to `blocked`, whatever the lifecycle mode, so that I can amend it from another machine.
4. As someone whose run just blocked, I want a failed push to leave the run blocked with the push failure named in the issue comment, so that I know the branch did not leave the machine.
5. As someone re-entering a blocked run after changing the branch elsewhere, I want the worktree fetched and fast-forwarded to the remote's branch before the step's eval-first pass, so that the run continues on what I left.
6. As someone re-entering a run whose remote branch does not exist, or is level with or behind the worktree, I want nothing changed and the run to go on, so that a remote set after the block, or a block that pushed nothing new, costs nothing.
7. As someone re-entering a run whose branch diverged (both copies hold commits the other lacks), I want the run to block again as a `fix` with a comment naming both heads and asking for a hand reconciliation, so that no side is silently lost.
8. As someone starting a run for the first time, or whose daemon reruns a crashed run, I want no push and no fetch, so that a branch that never left the machine is never touched.
9. As someone reading the blocked comment, I want it to name the remote branch when it was pushed, so that I know where to work from elsewhere.
10. As someone reading the run's output or the UI, I want the push and the fast-forward to be moments of the run record (events), rendered as lines at `info` when something moved and at `debug` when the branches were level, so that the record stays the truth and the lines a view of it.

### A block has a kind

11. As a flow author, I want a route `to: blocked` to accept `kind: fix | decision`, default `fix`, so that the flow says what the human is asked to do.
12. As a flow author, I want `validate` to reject `kind` on a route whose target is not `blocked` and an unknown kind value, so that a typo does not become a silent fix block.
13. As someone whose agentic step exhausted `maxIterations`, I want that block to be a `fix`, so that only a declared route can mark a decision.
14. As someone running a flow, I want a `decision` block to print `waiting in <step> after <duration>` at `info` instead of `blocked in <step>` at `warn`, and the run to exit 0 instead of 1, so that scripts and the daemon see a run that did its work.
15. As someone running `sous status`, I want a run blocked as a decision listed with the state `waiting`, outside "needs attention", and a run blocked as a fix listed as `blocked` as today, so that the overview tells a review from a repair.
16. As someone looking at the UI, I want a decision block shown as "Waiting" in the attention colour (amber), and a fix block as "Blocked" in the failure colour as today, so that red means something is wrong.
17. As someone reading the issue, I want a decision block's comment to read "Waiting in `step`: <the step's last summary>", followed by the remote branch (or the worktree when nothing was pushed) and how it resumes (the daemon re-checks it on its interval; `sous:ready` or `sous run` re-enter it now), and a fix block's comment to read as today, so that each tells me what to do.
18. As someone whose run re-enters and blocks again with the same kind and the same comment text, I want no new comment posted, so that a PR waiting a week does not collect a comment per re-check.
19. As someone reading the run record, I want the `run.end` event of a blocked run to carry the block's `kind`, so that every reader (renderer, status, UI, daemon) takes it from the record.
20. As a project on any tracker, I want both kinds to carry the `<labels>:blocked` state label, so that no reader of state labels learns a third state.
21. As someone running `sous watch`, I want a `recheckMinutes` setting (default 10, 0 off) on whose interval the daemon sets `<labels>:ready` on each issue whose run on this machine is blocked as a decision, is not locked, and currently carries `<labels>:blocked`, so that the normal ready path re-enters it and the step reads what changed.
22. As someone running `sous watch`, I want a decision block's run to end with exit code 0 so that the daemon logs no "exited with 1" warning for it.

### The pull-request step and the feature flow

23. As a flow author, I want a starter module step `pull-request` that needs `ctx.remote` and fails with a clear message naming the setting when it is unset, so that a project learns what to configure.
24. As someone whose feature run reaches the PR step for the first time, I want the branch pushed to the remote and a pull request opened against the base branch with the merge message as its title and the merge comment's content (summary, sub-issues, commits, minor findings, the issue reference, no closing keyword) as its body, so that the reviewer sees what the task flow would have written on the issue.
25. As someone whose feature run opened a PR, I want squash auto-merge enabled on it when the repository allows it, so that an approval with green checks lands it without sous; when the repository refuses auto-merge, the step records that and goes on.
26. As someone following the issue, I want the PR link commented on the issue when the PR is opened, so that the issue leads to the review.
27. As someone whose feature run opened a PR, I want the step to answer `state: open` with the URL and the run to block as a `decision` whose comment says "awaiting review: <url>", so that the run waits amber.
28. As someone whose PR was merged (by auto-merge or by hand), I want the re-entered step to fast-forward the local base branch from the remote, remove the worktree and branch, set the merged label and answer `merged`, so that the run ends `done` with the same bookkeeping as a local merge.
29. As someone whose PR is approved but not merged and has no auto-merge request, I want the re-entered step to squash-merge it through `gh` and then do the merged bookkeeping, so that an approval lands the work where the repository has auto-merge off.
30. As someone whose PR is approved and has an auto-merge request pending (checks not green yet), I want the re-entered step to answer `open` again, so that sous never merges past red checks GitHub is still waiting on.
31. As someone whose PR has a review that requests changes, I want the re-entered step to answer `changes` with the review's body and each review comment as `file:line message`, and the flow to route to the fix round with that text as the review input, so that the reviewer's words drive the fix.
32. As someone whose PR has only plain comments and no review decision, I want the step to answer `open` again, so that a comment without a verdict does not start a fix round.
33. As someone whose PR cannot be merged because the base branch moved with conflicts, I want the step to answer `stale` and the flow to route to `sync`, so that the branch is brought up to date, reviewed and the PR updated, as the task flow's merge does with `resync`.
34. As someone whose PR was closed without merge, I want the step to answer `closed` and the run to block as a `fix` with "PR closed without merge: <url>", so that a human decides whether to reopen or to close the issue.
35. As someone whose run comes back to the PR step after a fix round, I want the branch pushed again so the same PR updates, and the run to block as a decision again, so that the reviewer sees the new commits on the PR they know.
36. As someone whose local base branch has diverged from the remote when a merged PR's bookkeeping runs, I want the step to refuse with the same message as `merge`, so that the checkout is never rewritten.
37. As a project adopting the default starter, I want `feature.yaml` to route `sync` to `pull-request` instead of `merge`, with the routes open → blocked (decision), merged → done, changes → fix-review-full, stale → sync, closed → blocked (fix), and `task.yaml` unchanged, so that a feature ends in a review and a task lands locally.
38. As a maintainer, I want the agent never to force-push or rebase the PR branch, so that whatever a human put there stays.
39. As someone reading the manual, I want the `remote` and `recheckMinutes` settings, the two kinds of blocked with their surfaces, `ctx.remote`, the route field `kind`, the events of the push and the fast-forward, and the `pull-request` step documented, and the changelog to carry the change, so that a reader learns the behaviour without the code.

## Implementation Decisions

### Setting and ctx

- `remote` is an optional string in `sous.yaml` next to `baseBranch`; unset means no remote. It reaches steps as `ctx.remote` (undefined when unset), set by the executor from the settings like `baseBranch`. The `merge` step keeps its `push` input unchanged in this change.
- `recheckMinutes` is an optional non-negative integer in `sous.yaml`, default 10; 0 disables the daemon's re-check loop.

### Push on blocked, fast-forward on re-entry (engine, both lifecycle modes)

- The push happens in the run command's transition hook, beside the lifecycle call, before the blocked comment is posted, so the comment can name the remote branch. It uses the git port's `push` from the worktree. With no remote nothing happens.
- A failed push does not change the run's outcome: the run ends blocked with the route's kind, and the comment carries the push failure. (A PR step cannot reach a decision block with a failed push, since it pushes before opening the PR.)
- The fast-forward happens in the run command on a re-entry after blocked, after the sandbox is open and before `runFlow`, using the git port's `fastForward` on the worktree. Three outcomes: the remote has no such branch (nothing to fetch), or the branch is level or ahead: go on; the worktree was behind: now fast-forwarded, go on; diverged: the run ends blocked immediately, kind `fix`, with a comment naming the local and remote heads and asking for a hand reconciliation, no step visit happens. The git adapter's `fastForward` treats a missing remote branch as "nothing changed, true".
- Never on a first start (no record) and never on a crash rerun (`continue` mode); only when the session is blocked at start.
- Two new event types, appended by the run command: `branch.push` with `remote`, `branch`, `sha` and an optional `error`; `branch.sync` with `remote`, `branch` and `outcome` (`fast-forwarded`, `level`, `missing`, `diverged`), with the local and remote heads. The renderer prints `pushed <branch> to <remote>` and `fast-forwarded <branch> from <remote>` at `info`, `level` and `missing` at `debug`, a push error and `diverged` at `warn`.

### The kind of a block

- The flow schema's route gains an optional `kind` with the values `fix` and `decision`; validation rejects it on a route whose `to` is not `blocked`, and the loader defaults it to `fix`. An exhausted agentic step blocks as `fix` regardless of routes.
- The session records `blockedKind` beside `blocked`; the transition into `blocked` sets it from the matched route (or `fix` on exhaustion), `clearBlocked` drops it. The `run.end` event of a blocked run carries `kind`. The session's step record gains the `summary` of the step's last envelope, so the lifecycle comment of a decision block can quote it without the event log.
- Surfaces read the kind from the record, never from a label: the renderer's `run.end` line (`waiting in <step> after <duration><cost>` at `info` for a decision; today's line for a fix), the run command's exit code (0 for a decision), `sous status` (a new row state `waiting` beside `blocked`; the "needs attention" filter excludes it; `--json` carries it), the UI's outcome (`waiting` mapped to the attention status with the label "Waiting"; `blocked` stays failure), and the daemon (its exit-code warning follows the exit code).
- The lifecycle comment for a decision block: "Waiting in `step`: <summary>", a blank line, "Branch pushed to `<remote>/<branch>`" (or today's worktree line when nothing was pushed), and how it resumes: the daemon re-checks it every `<recheckMinutes>` minutes; `<labels>:ready` or `sous run <issue>` re-enter it now. The fix comment keeps today's shape, plus the pushed-branch line when a push happened and the push error when it failed.
- The session keeps the text of the last blocked comment it posted; the lifecycle skips posting when kind and text are unchanged on a later block of the same run. The state label is set regardless (idempotent).
- Both kinds set `<labels>:blocked`. No new label.

### The daemon's re-check loop

- On every `recheckMinutes` interval, `sous watch` reads this machine's run records; for each session that is blocked with kind `decision`, whose issue is open and carries `<labels>:blocked` and not `<labels>:ready` or `<labels>:running`, and whose lock is not held, it sets `<labels>:ready` the way `sous issue ready` does. The existing ready path then judges and starts the run as for any hand-back; `leftReady` sees a label change because the block replaced ready with blocked.
- The loop touches no run blocked as a fix and no run whose record is not on this machine. It is off at `recheckMinutes: 0`.

### The `pull-request` step (default starter)

- A module step with inputs `baseBranch` and `mergedLabel`, output `{ state, url, number }` with `state` one of `open`, `merged`, `changes`, `stale`, `closed`, plus `review` (text) when `changes`, and `autoMerge` (boolean) when the PR was opened. It requires `ctx.remote` and throws a `SousError` naming the setting when it is unset. It talks to GitHub through `gh pr` and `gh api` via `ctx.exec` in the worktree; the engine learns nothing about pull requests.
- First visit (no open or merged PR for the branch): push the branch through `ctx.git.push`, create the PR against `baseBranch` with the merge message as title and the merge comment's content as body (the issue reference included, no closing keyword), try to enable squash auto-merge and record whether it took, comment the URL on the issue, answer `open` with the summary `awaiting review: <url>`.
- Every later visit or re-entry reads the PR (`state`, `mergedAt`, `reviewDecision`, `autoMergeRequest`, `mergeStateStatus`, `reviews`, review comments, `url`, `number`) and answers, in this order of precedence: merged → bookkeeping (below) and `merged`; closed and not merged → `closed`, summary `PR closed without merge: <url>`; review decision changes requested → `changes` with `review` as the latest such review's body followed by one line per review comment `path:line body`; merge state dirty (conflicts with the base) → `stale`; approved with no auto-merge request → squash-merge through `gh pr merge --squash`, then the bookkeeping and `merged`; approved with an auto-merge request → push the branch if it is ahead, `open`, summary `approved, auto-merge pending: <url>`; otherwise → push the branch if it is ahead (a visit after a fix round), `open`, summary `awaiting review: <url>`.
- The merged bookkeeping, under the repository lock: fast-forward the local base branch from the remote (refuse with the merge step's message when it diverged or the checkout is dirty or on another branch), close the sandbox, remove the worktree, delete the local branch, set `mergedLabel`. Reuses the merge step's clean-up and comment helpers.
- The step never force-pushes, never rebases, never deletes the remote branch itself (GitHub's merge may).
- `feature.yaml`: the `sync` entry routes to `pull-request` where it routed to `merge`; the `pull-request` entry routes `open` → `blocked` with `kind: decision`, `merged` → `done`, `changes` → `fix-review-full` with `input: ${{ steps["pull-request"].output.review }}` and `inputKind: review`, `stale` → `sync`, `closed` → `blocked` (kind `fix`). The `merge` entry leaves `feature.yaml`; the `merge` step stays in the starter for `task.yaml`, which does not change.
- The step's README follows the one-table shape; the manual gets the settings, `ctx.remote`, the route field, the two kinds with their surfaces, the events, the daemon loop and the step; the changelog one entry per part.

## Testing Decisions

A good test pins behaviour at the outside of a seam: what a flow, a command or a step answers and records, never how it is wired. Nothing in a test touches git, a tracker, GitHub or an agent. The seams, highest first:

- **Executor through `walk` over fakes** (prior art: `test/exec/executor.test.ts`): a route `to: blocked, kind: decision` leaves the session blocked with `blockedKind: decision` and a `run.end` event carrying it; a route without `kind` and an exhausted step yield `fix`; `clearBlocked` on re-entry drops it; the step record carries the last summary.
- **Flow loading and validation** (prior art: `test/config/validate.test.ts`, flow tests): `kind` accepted on `to: blocked`, rejected on another target and for an unknown value, defaulted to `fix`. Settings tests pin `remote` and `recheckMinutes` defaults and refusals.
- **The run command with `fakeGit` and `fakeSandbox`** (prior art: `test/commands/run.test.ts`): a block with a remote pushes the branch once with the right remote and branch; a failed push keeps the outcome and lands in the comment; a re-entry fast-forwards before the first step and goes on when level or missing; a diverged branch ends the run blocked as a fix without a step visit; a first start and a crash rerun neither push nor fetch; exit code 0 for a decision block and 1 for a fix block; the comment text for both kinds, the pushed-branch line, and no second comment when nothing changed.
- **Lifecycle** (prior art: `test/lifecycle.test.ts`): the two comment shapes.
- **Renderer, status and UI model** (prior art: `test/session/render.test.ts`, `test/commands/status.test.ts`, `packages/ui/test/server`): the `waiting` line at info, the `waiting` row state outside needs attention, the outcome-to-status mapping with the amber label; the push and sync lines at their levels.
- **The daemon loop is not tested** beyond its setting, by decision in the plan session.
- **The starter** (prior art: `starters/default/test/flows.test.ts` and the step tests over `ctxOf`): the step through `ctxOf` with `fakeSandbox({ exec })` scripting the `gh` answers for each state, pinning the commands it runs, the push, the issue comment, the outputs and summaries, the refusal without `ctx.remote`, and the bookkeeping calls on `merged`; the feature flow walk ending in `pull-request` blocked as a decision, and a second walk from `changes` through the fix round back to the PR step; the file list and prompts tests updated for the new step.

## Out of Scope

- A distinct state label for decision blocks; a tracker view that separates them from fix blocks.
- The daemon re-checking decision blocks whose run record is on another machine.
- Re-requesting reviewers after a fix round, PR templates, draft PRs, deleting the remote branch.
- Treating plain PR comments without a review decision as findings.
- A pull request for the `task` flow; GitLab or other hosts.
- Defaulting the `merge` step's `push` input to `ctx.remote`.
- ADRs for these decisions (declined in the plan session); the manual carries them.

## Assumptions

- None.

## Open questions

- None.

## Decisions

- The issue reads as if the run needs new git operations to push and fast-forward; the git port already has `push(cwd, branch, remote)` and `fastForward(cwd, branch, remote)` (added for the starter merge step, scripted in `fakeGit`), so the run reuses them. The adapter's `fastForward` still throws on a missing remote branch (`git fetch` exits 128), so that case is new work, and nothing in settings, `ctx`, `run.ts` or the events uses a remote yet.
- The git port gains `remoteHead(cwd, branch, remote)` (`git ls-remote`): `fastForward` answers only a boolean, so the run asks the remote first to tell `missing` from `level` and to name the remote head in a diverged comment; `fastForward` itself also answers true on a missing branch, as the criterion asks.
- `branch.sync`'s `heads` is `{ local, remote? }`, `local` being the worktree's head before the sync; `level` also covers a worktree ahead of the remote, so the outcome set stays the four the spec names. Both events carry the segment's `runId` like `run.start` and `run.end`.
- A remote that cannot be reached on re-entry (fetch or ls-remote failing for another reason than a missing branch) fails the run before `run.start`, the session staying blocked, rather than going on from a branch a human may have moved on elsewhere.
- A diverged re-entry leaves the session exactly as the earlier block left it (blocked at its step, counters untouched), posts its own comment and does not claim the issue; until the kind of a block exists, every block is a fix, so "blocks again as a fix" needs no field yet.
- The `branch.sync` event is appended right after `run.start` although the fast-forward runs before the spec is read, so an amended spec fetched from the remote is the one the run reads and its `run.start` names.
- `ctx.remote` is not passed to shell steps as a `SOUS_REMOTE` variable; the criteria name modules and evals only.

## Further Notes

- The kind of a block is a property of the block, not of the issue: a later block of the same run can be a fix again.
- `gh` runs as the user whose authentication it holds; the step's merges and comments carry that identity, as the GitHub tracker adapter's do today.
- The `run.end` event is the run command's, not the executor's, so a `walk` over fakes pins the session's `blockedKind` and the step's `summary`, and the `run.end` carrying `kind` is pinned through `sous run` over fakes in `test/commands/run.test.ts`.
- The session's new fields (`blockedKind`, `lastBlock`, the step record's `summary`) are optional and keep schema 10: every session an older engine wrote still loads, so a run blocked before the upgrade re-enters; bumping the version would strand every blocked run on the machine.
- The executor's `onTransition` may return a session, which it adopts and persists: the lifecycle records the posted block comment (`lastBlock`) through it, so the record that decides "same comment again" is the session's, written in the same checkpoint sequence.
- A repeated block sets the state label through `tracker.setStateLabel(<labels>:blocked)` rather than `block`, which always comments; the lifecycle is handed the label prefix and `recheckMinutes` for that and for the decision comment.
- A diverged re-entry records the session as blocked with kind `fix` (and its comment), so the daemon's re-check no longer hands back a decision block whose branch needs a hand reconciliation.
- `sous status` prints the waiting rows as a second table under `waiting on a decision` after the attention table (or after `no issue needs attention`); `ROW_STATES` gains `waiting` last, and `sous status <issue> --json` gains `blockedKind`.
- The UI's `Status` gains `attention` (amber, a clock icon, labelled "Waiting") for the `waiting` outcome, since none of GitHub's statuses is amber without meaning in progress.
- The daemon re-checks at the start of a pass, once per `recheckMinutes` from the daemon's first pass, reading the decision kind from the session file; it is not tested, by decision.
- The starter's flows gain no `kind: decision` route here: the route that uses it is the `pull-request` step's, built in its own task.
- The issue measures 27 files for `cleanUpMerged`, `unpushedComment`, `mergeMessage`, `fix-review-full`, `mergedLabel`, `steps/merge`, `close-work`; `git grep -l` now finds 29, the extra two being `CHANGELOG.md` and this spec, so the list of places to change is otherwise as filed and the `pull-request` step is still missing.
- `pull-request` answers `changes` only for a changes-requested review written against the branch's current head (the REST review's `commit_id`), and pushes a branch that is ahead before judging any verdict, answering `open`: GitHub keeps `reviewDecision: CHANGES_REQUESTED` until the reviewer looks again, so judging it after a fix round would start the same fix round forever.
- `pull-request` judges the newest PR from the branch into the base whatever its state (`gh pr list --state all --limit 1`), so a PR closed without merge answers `closed` again on a re-entry instead of opening a second PR; a human reopens it or closes the issue, as story 34 asks.
- `pull-request` reads the reviews and their comments through `gh api repos/{owner}/{repo}/pulls/<n>/reviews` and `.../reviews/<id>/comments` (first 100 each) rather than `gh pr view --json reviews`: only the REST review carries the head it was written against and a numeric id its comments can be fetched by.
- The PR body is `For #N.` followed by the merge comment's sub-issue and minor-finding paragraphs, not its first line, which reports a squash that has not happened; the merged comment is `merge`'s with the PR URL (`Merged <url> into ...`), its sha GitHub's merge commit.
- `fix-review-full` takes the PR's review as `input` when `ctx.previous` is `pull-request`, else review-full's log: a route carries no inputs, and the step's record keeps the last PR output after a fix round, so only the step visited before tells which review the round answers.
- The refusals of a merged PR's bookkeeping read as `merge`'s with the step's own name in front (`pull-request: refusing to merge: ...`), through a helper `refuseUnlandable` both steps share; the whole bookkeeping, the clean-up included, runs under `ctx.repoLock`.
- The feature walk that ended in `merge` with a stale base is replaced by one ending in `pull-request` on a PR conflicting with the base; `merge`'s own stale route stays pinned by the `task` walks.
- Before answering `stale`, `pull-request` fast-forwards the local base from `ctx.remote` under `ctx.repoLock` (refusing as `merge` does), because GitHub's conflict is against the remote base while `sync` merges the local one; it answers `stale` only when the base then has commits the branch lacks, and `open` otherwise, so a stale round always brings something in and no visit cap is needed: a cap on the step's visits would also count fix rounds and block a long-reviewed PR.
- A merged PR whose `headRefOid` is not the worktree's head (commits made locally after GitHub merged, e.g. a fix round racing auto-merge) answers a sixth state, `unlanded`, cleaning nothing up; `feature` routes it through its `else` route to `blocked` as a fix, so the commits stay on the branch for a human to put in a new PR or drop.
- `unlanded` now means what its reason says: the worktree holds commits the merged head lacks. A worktree head the merged head contains (a human committed a suggestion on GitHub, then merged) is landed; the step fetches `refs/pull/<n>/head`, which GitHub keeps after deleting the branch, and asks `isAncestor`, an unanswerable check counting as unlanded so nothing local is ever removed on a guess.
- A fix block's comment quotes the step's last summary when the step left no eval log, so a module step without an eval (`pull-request` answering `closed` or `unlanded`) names its reason and the PR in the issue comment; an eval tail, when there is one, still wins.
