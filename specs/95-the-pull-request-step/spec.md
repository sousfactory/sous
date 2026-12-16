# Spec: The pull-request step reads only its own earlier answers, and a catch-up visit pushes first and announces only what is missing

- **Issue:** #95
- **Status:** derived

## Problem Statement

The `pull-request` step reads its own history from the run's event log in two places, and both are loose.

First, "what this step answered earlier" is every output event of the run whose output carries the PR's URL, whichever step wrote it. That holds only because no other step outputs that URL today; the answered review ids and the catch-up check rest on a convention, not on the event's step.

Second, an open PR with no earlier answer in the log is always taken as "the opening visit crashed before its bookkeeping". The step then requests squash auto-merge and comments "Pull request opened: <url>" on the issue, without pushing. The same path runs after `--restart` (a fresh log, the PR still there) and on a PR a human opened from the branch. The issue then gets the comment a second time, and auto-merge is requested before the local head is pushed, so GitHub can merge an older head and the next visit answers `unlanded`.

## Solution

The step counts as its earlier answers only output events the step itself wrote. A visit that finds an open PR with no earlier answer (a crash after `gh pr create`, a rerun after `--restart`, a PR a human opened) pushes the local head first when it is ahead, as every later visit does, then announces only what is missing: it requests squash auto-merge only when the PR has none, and posts "Pull request opened: <url>" only when the issue carries no comment naming this PR's URL. Announce what is missing, never repeat.

## User Stories

1. As a run operator, I want an output event of another step that carries the PR URL not to count as an earlier answer of `pull-request`, so that answered review ids and the catch-up check hold by construction.
2. As a run operator, I want a rerun after `--restart` on an existing open PR to push the local head when it is ahead of the remote before anything else, so that auto-merge never merges an older head.
3. As a run operator, I want that rerun not to post "Pull request opened" again when the issue already has a comment naming the PR's URL, so that the issue is announced once.
4. As a run operator, I want that rerun to post "Pull request opened: <url>" when the issue names the PR nowhere, so that the issue still points at the PR.
5. As a run operator, I want that rerun to request squash auto-merge only when the PR has no auto-merge request, so that an existing one is not requested again.
6. As a maintainer who opened a PR from the run's branch by hand, I want the step's first sight of it handled the same way: pushed if ahead, announced once, auto-merge requested once.
7. As a run operator, I want the crash case (PR opened, the visit crashed before its bookkeeping) still to request auto-merge and post the link exactly once, so that the recovery keeps working.
8. As a run operator, I want the catch-up visit still to answer `open` with the URL, number and whether auto-merge is on, so that `feature` blocks as a decision as before.
9. As a starter reader, I want the step's README `## Decisions` to name the rule "announce what is missing, never repeat", so that the behaviour is documented where the step's other rules are.

## Implementation Decisions

- Earlier answers are output events whose `step` is the step's id in the flow as well as whose output's `url` is the PR's URL. The step reads both the answered review ids and the "no earlier answer" check from this filtered list.
- The catch-up visit (open PR, no earlier answer) calls the same push-if-ahead every later visit uses, before any `gh pr merge --auto` or tracker comment. A remote ahead of the local head still makes the push fail, never forced.
- Auto-merge is requested only when the PR read from `gh pr list` has no `autoMergeRequest`; the answer's `autoMerge` is true when the PR has auto-merge on after the visit, whether it was already on or this visit turned it on.
- The issue counts as announced when any of its comments (read through the tracker's `comments`) contains the PR's URL; then no comment is posted.
- The opening visit keeps its order (push, create, announce) and goes through the same "announce what is missing" bookkeeping.
- The catch-up visit answers `open` as today; it does not go on to read reviews, conflicts or approvals in the same visit.
- `CHANGELOG.md` gets a line under `Unreleased`, `### Changed`, as #94 did for the same step.

## Testing Decisions

- Step tests in the starter's `pull-request` step test file, through the step's default export with the existing `setup` helper: the fake sandbox's exec table for `gh`, `fakeGit` for push state (`remoteHeads`), the fake tracker's comments for what the issue already carries, and the `events` list for the run log. Assertions on what is observable: the exec commands run, `git.pushed`, `tracker.posted`, and the step's answer.
- New or changed cases: an output event of another step carrying the PR URL plus a changes-requested review whose id that event names (the review is still answered); a rerun with the local head ahead (pushed before auto-merge); an issue whose comments already name the URL (no comment posted); a PR with auto-merge already on (no `--auto` request); the human-opened PR (pushed, one comment, one auto-merge request); the existing crash test kept, bookkeeping once.
- The feature-flow test in the starter's flows test keeps passing; it changes only if its fakes need the tracker's comments.
- Prior art: the existing "an open PR the run never recorded" and "first visit" cases in the same test file.

## Out of Scope

- Anything else in the step's later visits (review, conflict, approval, merge, `unlanded` handling).
- Engine changes, such as giving `ctx` the current step's id.
- Recovering the answered review ids after `--restart`; the README already states a restart forgets them.

## Assumptions

- The step's own events are recognised by the flow step id `pull-request`, the id `feature` gives it, because `ctx` does not carry the current step's id and the issue rules out engine work; a flow that uses the step under another id would find no earlier answers.
- "The issue already carries this PR's URL" means any comment on the issue whose body contains the URL, read through the tracker port's `comments`; the issue body is not checked.
- "The PR has none" means `autoMergeRequest` is null or absent on the PR as `gh pr list` reports it; the opening visit, whose PR was just created, always requests it.
- The comment's "(squash auto-merge on)" suffix and the answer's `autoMerge` report whether auto-merge is on after the visit, already or newly.
- The catch-up visit answers `open` after its bookkeeping, as today, rather than reading reviews in the same visit.
- The changelog line goes under `Unreleased` → `### Changed`, following #94.

## Open questions

- None.

## Decisions

- The changelog change extends the existing unreleased `### Changed` entry for the `pull-request` step instead of adding a new line: the step itself is unreleased, so one entry describing it as it ships reads better than a fix to it.

## Further Notes

None.
