# Spec: Copilot: a session.error carries the failure reason, and validate pins an opencode flow

- **Issue:** #89
- **Status:** derived

## Problem Statement

When the Copilot CLI fails a turn, it reports the reason in a `session.error` line (`data.message`, for example `Execution failed: Model "x" is not available.`) before the final `result` line with a non-zero `exitCode`. The Copilot provider ignores `session.error`. The only failure text it produces comes from the `result` line, so a failed run says just `copilot exited with code 1`. The run record, the agent log and the issue comment then hold no reason. This was seen on 2026-12-15 running the bench flow with `agent: { kind: copilot, model: mai-code-2-flash }` on an account whose allowlist rejects every explicit model id.

Separately, `validate` warns about listed skills missing under `.agents/skills/` for any flow naming an agent kind whose skills folder is `.agents/skills`, but its test pins only a `codex` flow. An `opencode` flow takes the same path and no test covers it.

## Solution

A failed Copilot turn shows Copilot's own reason, once, wherever a failing `result` message shows today: in the agent process failure (the run's final line and the issue comment) and in the agent log. The validate tests cover an `opencode` flow with missing skills the same way they cover a `codex` flow.

## User Stories

1. As someone running a flow on Copilot, I want a `session.error` line with a string `data.message` to become the call's result text, so that a failed run names Copilot's reason.
2. As someone reading a failed run, I want the run's final line and the issue comment to show the Copilot message once, not followed or replaced by a generic `copilot exited with code N`.
3. As someone reading the agent log of a failed Copilot call, I want the Copilot message there, the same way a failing `result` message reaches the log today.
4. As a maintainer, I want a `session.error` line without a message (no `data`, or no string `data.message`) to produce no events, as today.
5. As a maintainer, I want a `result` line with a non-zero `exitCode` and no preceding `session.error` to still yield `copilot exited with code N`, as today.
6. As a maintainer, I want a `result` line carrying its own `error` to keep today's text, with or without a preceding `session.error`.
7. As a maintainer, I want the agents test to pin these cases against literal JSONL lines as the CLI prints them.
8. As a maintainer, I want the validate test to warn `.agents/skills/<name> missing; run sous init` for each listed skill missing under `.agents/skills/` when a flow names `agent: { kind: opencode }`, mirroring the codex case.

## Implementation Decisions

- `session.error` with a string `data.message` maps to exactly one `result` stream event carrying that message, unchanged. It produces no `text` event. The message reaches the agent log and the run record the way a failing `result` message does today: the runner takes the call's last `result` text as the failure detail.
- The runner keeps the last `result` event of a call. So the `result` line that follows a `session.error` must not emit the generic exit-code text, or it would overwrite the message. The `result` line still emits its `session` and `done` events.
- To know whether a `session.error` came first, the Copilot parsing remembers that a `session.error` with a message was seen. This memory is scoped to one agent call (one process's stream). It must never carry over to another call or another run.
- Only the generic text (`copilot exited with code N`) is suppressed. A `result` line with its own `error` message keeps today's mapping.
- The header comment of the Copilot provider names `session.error` as a source of the failure text.
- `CHANGELOG.md`: the Copilot provider entry under `Unreleased` says that a failed turn's `session.error` message is the answer the log shows. The provider is unreleased, so this amends that entry instead of adding a `Fixed` line. The validate test change is test-only and gets no changelog line.

## Testing Decisions

- The seam is the provider's line parsing, fed literal JSONL lines in the existing `copilot` describe block of the agents test, using its `line(type, rest)` helper and its session id fixture. Prior art: the existing "names a failed result before done" case.
- These cases are pinned:
  - a `session.error` line with a message yields one `result` event with that message;
  - that line followed by a `result` line with `exitCode: 1` yields no generic text, so the call's last `result` text is the Copilot message;
  - a `session.error` line without a message yields nothing.
- The existing bare `exitCode: 1` case, with no `session.error` before it, stays as it is. It pins that the generic text is unchanged.
- Validate: a new case beside "warns about a listed skill missing from a provider's folder", with `agent: { kind: opencode }` in the flow and the same expected warnings for `.agents/skills/tdd` and `.agents/skills/grilling`.
- Tests assert only emitted events and printed lines, never parser internals.

## Out of Scope

- Not resuming a Copilot session that never answered on the next iteration. The issue names it as a consequence, but no acceptance criterion asks for it.
- Other Copilot event types, and the other providers' parsing.
- Any change to `validate` itself. Its code already handles `opencode`; only the test is missing.

## Assumptions

- Remembering a `session.error` across lines needs state that lives for one agent call. Where it lives (inside the Copilot module, or through the provider seam the runner uses per call) is left to implement, as long as it never leaks between calls. Provider is not public surface, so this is cheap to reverse, and the acceptance criteria are the same either way.
- "A second, generic failure text" means only the `copilot exited with code N` text. A `result` line with its own `error` message is not generic and keeps today's behaviour, even after a `session.error`.
- "Literal lines as the CLI prints them" are written in the shape the issue reports: `{"type":"session.error","data":{"message":"Execution failed: Model \"x\" is not available."},...}`. No captured Copilot output exists in the repository, so the fixtures follow the issue's example and the existing helper's shape.
- The `session.error` result is emitted whatever `exitCode` the following `result` line carries. A `result` line with `exitCode: 0` adds nothing, as today.
- `session.error` emits no `session` event. Today only `session.start` and `result` read `sessionId`, and the issue does not ask for more.
- The changelog change amends the unreleased Copilot entry rather than adding a `Fixed` section, because the provider has not shipped in a release yet.

## Open questions

- None.

## Decisions

- The per-call memory of a `session.error` lives in an optional `parser()` on `Provider` that returns a parser for one call's stream; the runner's `collect` makes one per call and falls back to `parseLine`, so `provider.ts` and `sandbox.ts` change too, and the stateless `copilot.parseLine` reads each line as the first of a call.

## Further Notes

None.
