# Spec: An unreadable old-schema run record: one sentence with --restart, and the daemon blocks the issue instead of going quiet

- **Issue:** #93
- **Status:** derived

## Problem Statement

A run record written by an older engine (a `session.json` whose `schemaVersion` is not the engine's, or one with the current version that lacks a field the schema requires) makes `sous run <issue>` exit 1 with the JSON Schema validator's raw output, such as `/schemaVersion must be equal to constant; /scopes/7/hello-world must have required property 'costUnknown'`. A human has to decode that to learn that the fix is `--restart`. Under `sous watch` it is worse: the run fails before it claims the issue, so the issue stays `sous:ready`, the daemon's "still ready after its run exited" guard skips it from then on, and neither the issue nor `sous status` says why (`sous status` silently drops a session it cannot load). Seen on 2026-12-16 on planning#7, whose `.sous/runs/7/` held a `bench` run from 17 November.

## Solution

The engine says in one sentence what it found and what to do: the record's path, what is wrong with it, and `--restart` as the way out. `sous run` prints that sentence and exits 1. `sous watch` blocks the issue with that sentence as the comment and logs it at warn, so the issue leaves `sous:ready` and the reason is on the tracker. `sous status` lists the record under "needs attention" with a state that says it is unreadable.

## User Stories

1. As a human running `sous run <issue>` on a record whose `schemaVersion` differs from the engine's, I get one line naming the record's path, the record's schema version and the engine's, and `--restart` as the way out, and exit code 1.
2. As that human, I see no validator path list in that line.
3. As a human running `sous run <issue>` on a record with the current `schemaVersion` that still fails the schema, I get one line naming the path, the first problem in plain words, and `--restart`, and exit code 1.
4. As that human, I can see the full validator list by running at the debug level (`--log debug` or `SOUS_LOG=debug`).
5. As a human watching `sous watch`, when a run it started fails on either kind of unreadable record, the issue is blocked with that same sentence as the comment, the way a crashed rerun is blocked, so it leaves `sous:ready`.
6. As that human, the daemon's log shows the same sentence at warn.
7. As that human, after `sous run <issue> --restart` (or deleting the run folder) I hand the issue back by setting `sous:ready`, as with any block.
8. As a human running `sous status`, a run folder whose record is unreadable is listed under "needs attention" with the state `unreadable`, not `crashed` and not left out.
9. As a script reading `sous status --json`, such a row carries the state `unreadable`.
10. As a human reading the manual's troubleshooting table, the row for this failure shows the new sentence and its fix.
11. As a human reading the changelog, the `Unreleased` section has an entry for the change.

## Implementation Decisions

- The session store owns the sentence: loading a record that fails the schema throws an error whose message is the one sentence, and which carries the full validator list as detail. Both kinds are told apart by the store: a `schemaVersion` other than `SCHEMA_VERSION` gives the version sentence; anything else that fails the schema gives the first-problem sentence.
- The path named is the file that was read: `session.json`, or `session.json.bak` when the store fell back to the backup.
- `sous run` prints the sentence and exits 1, and logs the validator list at debug through its logger; nothing else of the run changes. The record is read before the claim, so the issue is not claimed and keeps its labels.
- `sous watch`, after a run it started exits non-zero and not interrupted, checks the issue's record with the same store load; when it is unreadable, it blocks the issue through the tracker's `block` with the sentence (as `blockIfCrashed` does) and logs the sentence at warn. The `leftReady` guard does not apply, because the issue is no longer `sous:ready`.
- `sous status` gains the row state `unreadable` in the overview: a run folder whose `session.json` exists but fails the store's load is a row in the "needs attention" table with that state, the issue as the folder name, and step, since, branch and worktree null where the record cannot give them.
- `sous status <issue>` on such a record reports the same sentence, since it uses the same store load.
- The manual's existing troubleshooting row keyed on `session.json: /schemaVersion must be equal to constant` is rewritten to key on the new sentence.

## Testing Decisions

- Tests pin external behaviour: the message text, the exit code, the tracker call and the status row; never the store's internals.
- The store test pins both messages, from a record with another `schemaVersion` and from one with the current version missing `costUnknown` in a step record, including the `.bak` path case; prior art: the existing loading tests in the session store test.
- The run command test pins the exit path: exit 1, the sentence on the error stream, no validator list there, the list at debug, the issue not claimed; prior art: the run command test's fakes for tracker and runs folder.
- The watch test pins the block: the fake tracker records a block with the sentence, and the warn line; prior art: the crashed-rerun block test.
- The status test pins the `unreadable` row in the overview and in `--json`; prior art: the existing overview row tests.

## Out of Scope

- Migrating an old record to the current schema; the store's rule stays "only the current schema version loads".
- A `session.json` that is not JSON at all: its error stays as it is.
- The run viewer (`sous ui`) and its server, which already show the versions of a foreign record.
- The daemon's re-check of decision blocks, which skips an unreadable record as it does now.

## Assumptions

- "First problem in plain words" is the first validator error rendered as the field and what is wrong (e.g. step `hello-world` of scope `7` lacks `costUnknown`), without JSON Pointer syntax or the `must ...` wording; the store test pins the exact wording.
- The new row state is named `unreadable`, added to the overview's row states; the issue asks for "a state that says the record is unreadable" and names none.
- The daemon learns of the unreadable record by loading it itself after the run exits, not by parsing the child's stderr or a new exit code; the exit code stays 1, as the issue states.
- Blocking applies whether the daemon started the run from `sous:ready` or as a rerun after a crash.
- The block comment is the sentence alone, without the crash comment's log paths, since the run wrote no logs; the hand-back by `sous:ready` is the same as for any block.
- `--restart` stays the way out named in both sentences; the old row's alternative "finish it with the engine that started it" goes into the manual row, not the sentence.
- The store test, run command test and status test the issue names are joined by a watch test, since the third criterion needs one and the repository tests every change.

## Open questions

- None.

## Decisions

- The issue asks for a new row in the manual's troubleshooting table, but docs/manual.md:2073 already has one keyed on the raw `/schemaVersion must be equal to constant` text; the row has to be rewritten to the new one-sentence message, and the defect (raw validator output, no block under watch, nothing in status) is real anyway.

- An unreadable record is not "handed back" in `sous status`: a `sous:ready` issue whose record cannot load keeps its `unreadable` row instead of being listed as `ready`, so the reason stays visible after a `sous run` by hand, which claims nothing.
- A live lock on an unreadable record's issue shows as `running`, not `unreadable`: the lock is a run starting over with `--restart`.
- The validator's list is the error's `detail` and the store's plain-words wording lives in the store; `config/schema.ts` gains `violations`, the structured form of what `checker` prints, so ajv stays in one file.
- `packages/ui/test/server/runs.test.ts` pins the new sentence for a foreign record; the UI server is unchanged, it strips the path off whatever the store says.
- The `sous-run` skill's state order and its test gain `unreadable`, since the skill sorts the table by the row states.

## Further Notes

None.
