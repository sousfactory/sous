# Spec: `sous run` locks the id as typed but records the run under the resolved id

- **Issue:** #80
- **Status:** derived

## Problem Statement

A user who starts a run with a short id, such as `sous run abc.1` on a beads tracker whose ids carry a prefix, gets a lock named `abc.1` while the run record, branch and worktree are named after the resolved id `proj-abc.1`. The lock is taken before the tracker resolves the id. As a result `sous status` and the UI show one healthy run as two rows (a `running` row under `abc.1` with no step, branch or worktree, and a `crashed` row under `proj-abc.1`); `sous run abc.1` and `sous run proj-abc.1` can both start on the same issue, branch and worktree; `sous watch`, which looks locks up under the full id, can pick up an issue a human is already running; and `sous status abc.1` answers "no session". Today the only workaround is to type the full id.

## Solution

Whatever spelling of an issue id the user types, a run is locked, recorded and shown under the one id the tracker resolves it to. Two runs of the same issue under different spellings contend for one lock and the second is refused as a running issue; the status overview, the UI and the daemon see exactly one running run under the full id with its step, branch and worktree; `sous status` with the short id finds that run.

## User Stories

1. As a user, when I run `sous run abc.1` and the tracker resolves it to `proj-abc.1`, the lock file is `.sous/locks/proj-abc.1.lock` and names `proj-abc.1` as its issue.
2. As a user, when `sous run abc.1` is running and I start `sous run proj-abc.1`, the second run is refused with the "another sous run holds" message and exit code 1, and starts nothing.
3. As a user, when `sous run proj-abc.1` is running and I start `sous run abc.1`, the second run is refused the same way.
4. As a user, while a run started as `sous run abc.1` is going on, `sous status` (text and `--json`) lists one row for it, `running`, under `proj-abc.1`, with its step, branch and worktree, and no row under `abc.1`.
5. As a user, while that run is going on, the run viewer lists it once, as live, under `proj-abc.1`.
6. As a user, `sous status abc.1` shows the session facts and timeline of the run recorded under `proj-abc.1`, as `sous status proj-abc.1` does.
7. As a user, `sous status proj-abc.1` keeps working without the tracker, as it does today.
8. As an operator of `sous watch`, an issue whose run was started by hand as `sous run abc.1` is seen as holding its lock, so the daemon neither starts it nor removes its lock.
9. As a user, a lock written by an earlier engine (`{ pid, issue }` under the id as typed) is still read by `sous run`, `sous status`, `sous watch` and the UI as it is today.
10. As a user, `sous run` with an id the tracker does not know fails as it does today, and leaves no lock behind.

## Implementation Decisions

- `sous run` resolves the issue through the tracker before it takes the per-issue lock, and takes the lock under the resolved `issue.id`; the lock's `issue` field is the resolved id. The repository lock (`ctx.repoLock`) the run creates names the resolved id too.
- The lock file format (`{ pid, issue }`) and its location (`locks/<safe id>.lock`) do not change; only the id `sous run` passes in does.
- `sous status`'s overview, `sous watch` and the UI's live locks already look locks up under the full id (the run record's `session.issue`, the tracker's `issue.id`); they need no change of key once the lock carries the resolved id.
- `sous status <issue>` keeps reading `<runsDir>/<issue>/` first, offline; only when there is no session under the id as typed does it ask the tracker to resolve the id and read the session under the resolved id. When the tracker cannot resolve it, the answer stays "no session for <issue>".

## Testing Decisions

- The seams are the command functions with injected deps, as in the existing `run.test.ts`, `status.test.ts` and `watch.test.ts`, with the fakes in `test/fakes/` (the fake tracker, git, sandbox, a fake `isAlive` and pid).
- A tracker that resolves a short id to a prefixed one (`abc.1` → `proj-abc.1`) is built over the fake tracker in the tests; the fake's own exact-id lookup is the prior art for everything else.
- Tests cover: the lock path and the lock's `issue` for a short-id run; a second run under the other spelling refused while the first holds the lock (both orders); the `sous status` overview rows while a short-id run holds its lock (one `running` row under the full id with step, branch and worktree); `sous status abc.1` finding the run; `sous watch` not picking up an issue whose short-id run holds the lock.
- Only external behaviour is asserted: exit codes, messages, lock files on disk, status output and the daemon's decisions.

## Out of Scope

- Changing the lock file format, the lock directory or how stale and unreadable locks are handled.
- Cleaning up or migrating locks under short ids written by an earlier engine.
- Changing how a tracker resolves ids, or adding short-id resolution to a tracker that does not do it.
- Other places that print the id as typed (for example the hint naming `sous run <issue> --flow ...`).

## Assumptions

- "A lock written before this change is still read" means the format stays `{ pid, issue }` and every reader keeps parsing it as today; no migration of old short-id locks is done, since a live one disappears when its run ends.
- An id the tracker cannot resolve now fails before any lock is taken; the exit code and message are the tracker's error as today, only without a lock being created and removed.
- The repository lock taken during a run carries the resolved id, so every lock a run writes names the same id; the issue asks that every place that takes a lock use the resolved id.
- `sous status <issue>` stays offline for an id that has a session under that name and asks the tracker only as a fallback; this meets "`sous status abc.1` finds it" while keeping the documented rule that the single-issue status works offline for the ids it already finds. Offline, a short id answers "no session" as today.
- The UI's run viewer needs no change beyond the lock now carrying the resolved id; the issue lists it among the lookups, and it matches locks against `session.issue`, the full id.
- In home mode, the fallback in `sous status <issue>` resolves through the tracker the entry's lookup provides, as the rest of `sous status` does.

## Open questions

- None.

## Decisions

- The status overview and daemon checks for a short-id run sit in `run.test.ts`, calling `statusCommand` and `createWatcher` while a real `sous run abc.1` holds its lock, rather than in `status.test.ts`/`watch.test.ts` with a hand-written lock: status and watch need no change, so only a lock written by the run itself shows the defect.
- The `sous status <issue>` fallback asks the tracker of the lookup entry whose project root is the status root; a home whose `repos:` does not list itself has no such entry, so a short id there answers "no session" as offline does.

## Further Notes

The issue cites `run.ts` lines 254 and 301; on this branch the lock is taken at line 254 and the issue resolved at line 301, as stated.
