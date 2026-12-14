# Spec: Idle timeout after an agent's final answer skips the step's eval

- **Issue:** #81
- **Status:** draft

## Problem Statement

A step author runs an agentic step whose agent CLI prints its final answer and then stays alive, for example because background subagents it spawned have not exited. The stream has delivered the answer with a complete `<result>` envelope, but the engine does not know the answer is final. It waits the full `idleTimeoutSeconds` (1800 s by default), then stops the process group and treats the call as a process failure: the step's eval never runs for that iteration, the agent log holds only the idle message, and the retry prompt tells the agent its process died. When every iteration ends this way, the run routes to `blocked` after `maxIterations` with finished, committed work that was never judged. Reported as sousfactory/sous#3 against 0.9.0; reproduced on 0.10.0 with the minimal starter's bench flow, a fake `claude` and `idleTimeoutSeconds: 8`: two iterations, two `process-failed` outcomes, no eval event, `blocked`.

## Solution

The engine knows when an agent's answer is complete and judges the work it left behind however the process ends. A provider's stream carries a finished signal; once it arrives, the process gets a short grace period to exit on its own and is then stopped, and the call returns the envelope as a success. An idle timeout that fires after a complete envelope arrived also returns that envelope. Only an idle timeout with no envelope remains a process failure. The run record and the agent log say that the process was stopped after its answer, so a reader can tell a clean exit from a stop.

## User Stories

1. As a step author, I want an agent call whose stream has signalled its answer complete to end within a few seconds, so that an agent CLI with lingering subagents does not cost me the idle timeout on every iteration.
2. As a step author, I want the eval of my step to run on the envelope such a call delivered, so that finished work is judged by my eval and not discarded as a process failure.
3. As a step author, I want an idle timeout that fires after a complete envelope has arrived to return that envelope and run the eval, so that a provider without a finished signal, or one whose finished line never comes, still has its work judged.
4. As a step author, I want an idle timeout with no envelope to remain a process failure with today's message, so that a truly stuck agent is still reported as one.
5. As a step author, I want a process that exits by itself within the grace period to be judged by its exit code as today, so that a CLI that answers and then fails is still a failure with its stderr detail.
6. As a step author, I want a process that the engine stopped after its answer to count as a success whatever exit code the stop produced, so that the engine's own SIGTERM is never read as the agent failing.
7. As a human reading a run, I want the `iteration.agent.end` event of a call that was stopped after its answer to say so, with outcome `ok`, so that `sous status` and the viewer show a healthy iteration and the record still tells me the process did not exit on its own.
8. As a human reading an agent log, I want the log of a call stopped after its answer to hold the agent's prose as a successful call's log does, followed by one line saying it was stopped after its answer, so that the idle message no longer replaces the answer.
9. As a step author on Claude, I want the finished signal to be the CLI's `result` line, so that a Claude call ends as soon as the CLI reports its answer.
10. As a step author on Codex, I want the finished signal to be the `turn.completed` line and not an `agent_message` item, so that a Codex turn with several messages is not cut off after the first one.
11. As a provider author, I want a provider that emits no finished signal to behave as today, so that adding the signal is opt-in per provider and nothing changes for one that lacks it.
12. As a user of a flow with an interrupt, I want an abort during the grace period to end the call as an interruption as today, so that the grace period never delays or masks an abort.
13. As a reader of the manual, I want the sentence on `idleTimeoutSeconds` to describe the finished signal, the grace period and the envelope rule, so that the documented behaviour matches the engine.
14. As a user upgrading, I want a changelog line under Fixed describing the change, so that I know why a run that used to block now passes.
15. As a maintainer, I want the repro of the report (an agent that answers and hangs) to be a test that passes its eval and ends within the grace period, so that the defect cannot return unnoticed.

## Implementation Decisions

- **A finished signal in the provider port.** The stream event vocabulary gains `done`, meaning the agent's answer is complete and nothing more will follow. Claude emits it on its `result` line, together with the `result`, `usage` and `cost` events that line already yields. Codex emits it on `turn.completed`, beside the `usage` event; a Codex `agent_message` item keeps yielding `text` and `result` and never `done`, because a turn may carry several messages. The `result` event's meaning is unchanged.
- **The host exec takes a finished hook and a grace period.** The host exec options gain a way for the caller to say, per line, that the stream is finished, and a grace period in milliseconds. When the hook fires, the idle timer is replaced by the grace timer; when the grace timer fires, the process group is terminated the same way the idle timer does it, and the result says the command was stopped after it finished rather than that it timed out. A process that exits on its own within the grace period produces an ordinary result. The idle timeout, `timedOut`, and the abort path are unchanged.
- **The grace period is a constant of the sandbox**, five seconds, not a setting: nobody tunes it, and a setting would cost a manual line and a schema entry.
- **The sandbox judges the work.** On a result that says the command was stopped after it finished, the exit code is ignored and the call succeeds with the collected output. On a result that timed out, the sandbox first looks for an envelope in the collected result text: when it parses, the call succeeds the same way, marked as stopped after its answer; when it does not, the call fails with today's idle message. On an ordinary exit the rules are as today: non-zero is a process failure with the stderr detail.
- **The agent result and the event carry the mark.** The agent result gains an optional field saying the process was stopped after its answer; the executor copies it into `iteration.agent.end` as `stopped: "after-answer"`, optional, with outcome `ok`. Older records without the field fold as before. The agent log gets one line, "stopped after its answer", written by the sandbox before the log is closed, in place of the idle message.
- **Interrupts win.** An abort during the grace period terminates the process and the call rejects with `InterruptedError`, as during any other phase of the call.
- **Documentation.** The manual's section 8.3 sentence on `idleTimeoutSeconds` describes the finished signal, the five-second grace period, and that an envelope delivered before a timeout is judged. The changelog gets a Fixed line under Unreleased.

## Testing Decisions

A good test drives a seam from outside and asserts what a caller or reader sees: the agent result, the thrown error, the host exec result, the events in the record, the lines of the log. No test asserts a timer id or a kill call.

- **The provider parsers** (prior art: the existing parser tests of `claude.ts` and `codex.ts`): the Claude `result` line yields `done` beside its other events; the Codex `turn.completed` line yields `done`; a Codex `agent_message` item does not.
- **The host exec with real shell commands** (prior art: the idle-timeout test in `hostexec.test.ts`): a command that prints a line matching the finished hook and then sleeps is stopped once the grace period passes, and the result says so and not `timedOut`; a command that prints the line and exits within the grace period returns its own exit code with no mark; the background child of a stopped command is gone, as in the existing process-group test.
- **The sandbox's agent runner with a fake host exec** (prior art: `createRunAgent` tests in `sandbox.test.ts`, including the one returning `timedOut: true` with exit code 143): a fake that streams the init and result lines and reports a stop after finishing yields a successful agent result marked as stopped after its answer, whatever exit code it reports; a fake that reports `timedOut` after streaming an envelope yields the same success; a fake that reports `timedOut` with no envelope throws the idle `AgentProcessError` as today; the log of the stopped call holds the prose and the stop line and not the idle message.
- **The executor with the fake sandbox** (prior art: the iteration tests in the executor tests using `fakeSandbox` and the event-log fake): an agent result marked as stopped after its answer is evaluated, the eval events are emitted, and `iteration.agent.end` carries outcome `ok` and `stopped: "after-answer"`; an unmarked result emits no `stopped` field.
- **The event schema**: `stopped` is optional on `iteration.agent.end`; a record written without it still folds (prior art: the `costUsd` optional-field test).

## Out of Scope

- Making the grace period a setting.
- A finished signal for a provider other than Claude and Codex.
- Changing what the run viewer shows for a stopped call; it shows a healthy iteration.
- Resuming or re-prompting an agent whose process was stopped; the next iteration resumes the session as today.
- The reporter's patch as such; a pull request on sousfactory/sous#3 is welcome and closes against this fix.

## Assumptions

- None.

## Open questions

- None.

## Decisions

- Claude emits `done` on every `result` line, an error result without answer text (`error_max_turns`) included: the CLI writes that line last in either case, so the existing parser assertion for that line now expects `[{ type: "done" }]`.
- On an idle timeout the sandbox counts an envelope as arrived only when it parses against the step's `run.output` schema (`parseEnvelope`); a `<result>` tag that fails the schema stays the idle process failure, so the timeout never turns into the invalid-output retry.
- A call stopped after `done` with no parseable envelope succeeds as a process and goes through the existing invalid-output retry, like a call that exited 0 without one.
- The repro of story 15 is an executor test that runs the report's fake `claude` (init and result lines, then `sleep 600`) through the real host exec and `createRunAgent` and checks the eval verdict; `createRunAgent` takes an optional `finishGraceMs`, defaulting to the five-second constant, so the test ends in a fraction of a second instead of five. It stays a constant for users: no setting, schema or manual entry.

## Further Notes

Repro project for a check after the merge: a minimal-starter project with a local tracker, `idleTimeoutSeconds: 8`, and a fake `claude` on `PATH` that prints the init line, a `result` line with a valid joke envelope, then sleeps. Before the fix: two `process-failed` iterations, no eval event, `blocked`. After: one iteration, eval passes within about five seconds of the result line.
