import { describe, expect, it } from "vitest";
import type { Event } from "../../src/session/events.js";
import { createRenderer, formatDuration } from "../../src/session/render.js";
import { fakeLogger } from "../fakes/logger.js";

const iso = (m: number, s = 0) => new Date(Date.UTC(2026, 9, 2, 9, m, s)).toISOString();
const start = (extra: Partial<Extract<Event, { type: "run.start" }>> = {}): Event => ({ type: "run.start", at: iso(0), runId: "r1", pid: 42, host: "box", sha: "abc1234", flow: "feature", spec: "file", ...extra });

const render = (events: readonly Event[], prefix?: string) => {
  const log = fakeLogger();
  const handle = createRenderer(log, prefix);
  for (const event of events) handle(event);
  return log.all;
};

/** One run: implement with two agent calls (the first's eval fails), then merge, a code step, then done. */
const done = (): Event[] => [
  start(),
  { type: "span.open", at: iso(1), runId: "r1", spanId: "r1-1", step: "implement", scope: "83" },
  { type: "prepare.start", at: iso(1), spanId: "r1-1" },
  { type: "prepare.end", at: iso(1), spanId: "r1-1", agent: "always" },
  { type: "iteration.agent.start", at: iso(1), spanId: "r1-1", n: 1, kind: "claude", model: "opus" },
  { type: "iteration.agent.end", at: iso(3), spanId: "r1-1", n: 1, outcome: "ok", commits: ["c1", "c2"], costUsd: 1.5 },
  { type: "iteration.eval.start", at: iso(3), spanId: "r1-1", n: 1 },
  { type: "iteration.eval.end", at: iso(3), spanId: "r1-1", n: 1, ok: false },
  { type: "output", at: iso(3), spanId: "r1-1", step: "implement", iteration: 1, scope: "83", envelope: { summary: "wrote the parser", commits: ["c1", "c2"], output: {} }, eval: { ok: false, logTail: "FAIL parser.test.ts\n1 failed" } },
  { type: "iteration.agent.start", at: iso(3), spanId: "r1-1", n: 2, kind: "claude", model: "opus", resumedSession: "s1" },
  { type: "iteration.agent.end", at: iso(5), spanId: "r1-1", n: 2, outcome: "ok", commits: ["c3"], costUsd: 0.6, stopped: "after-answer" },
  { type: "iteration.eval.start", at: iso(5), spanId: "r1-1", n: 2 },
  { type: "iteration.eval.end", at: iso(5), spanId: "r1-1", n: 2, ok: true },
  { type: "output", at: iso(5), spanId: "r1-1", step: "implement", iteration: 2, scope: "83", envelope: { summary: "fixed the test", commits: ["c3"], output: {} }, eval: { ok: true, logTail: "" } },
  { type: "span.close", at: iso(5), spanId: "r1-1", ok: true, next: "merge" },
  { type: "span.open", at: iso(5), runId: "r1", spanId: "r1-2", step: "merge", scope: "83" },
  { type: "output", at: iso(5, 12), spanId: "r1-2", step: "merge", iteration: 1, scope: "83", envelope: { summary: "squashed 3 commits as a1b2c3d, pushed main to origin", commits: [], output: {} }, eval: { ok: true, logTail: "" } },
  { type: "span.close", at: iso(5, 12), spanId: "r1-2", ok: true, next: "done" },
  { type: "run.end", at: iso(5, 12), runId: "r1", outcome: "done" },
];

describe("createRenderer", () => {
  it("renders a run at info as step starts, transitions with duration and cost, and the end line; a step without an agent carries its summary", () => {
    expect(render(done()).filter(([level]) => level === "info")).toEqual([
      ["info", "implement: start"],
      ["info", "implement -> merge (4 min, $2.10)"],
      ["info", "merge: start"],
      ["info", "merge -> done (12 s): squashed 3 commits as a1b2c3d, pushed main to origin"],
      ["info", "done in 5 min, $2.10"],
    ]);
  });

  it("renders the run start, prepare verdicts, iterations, eval verdicts and summaries with the failed eval's tail at debug", () => {
    expect(render(done()).filter(([level]) => level === "debug")).toEqual([
      ["debug", "run r1: flow feature at abc1234, pid 42 on box, spec from the file"],
      ["debug", "implement: agent runs"],
      ["debug", "implement: iteration 1 (claude opus)"],
      ["debug", "implement: iteration 1 ok, 2 commits, $1.50"],
      ["debug", "implement: eval 1 failed"],
      ["debug", "implement: wrote the parser"],
      ["debug", "  FAIL parser.test.ts"],
      ["debug", "  1 failed"],
      ["debug", "implement: iteration 2 (claude opus), resumed"],
      ["debug", "implement: iteration 2 ok, 1 commit, $0.60, stopped after its answer"],
      ["debug", "implement: eval 2 passed"],
      ["debug", "implement: fixed the test"],
      ["debug", "merge: squashed 3 commits as a1b2c3d, pushed main to origin"],
    ]);
  });

  it("prefixes every line when given a prefix", () => {
    for (const [, line] of render(done(), "#83 ")) expect(line.startsWith("#83 ")).toBe(true);
  });

  it("names a resumed run's point, and the skipped and eval-first prepare verdicts with their reasons", () => {
    expect(
      render([
        start({ resumedFrom: { step: "review", iteration: 2 }, spec: "issue" }),
        { type: "span.open", at: iso(1), runId: "r1", spanId: "r1-1", step: "review", scope: "83" },
        { type: "prepare.end", at: iso(1), spanId: "r1-1", agent: "never", reason: "nothing changed" },
        { type: "prepare.end", at: iso(1), spanId: "r1-1", agent: "on-fail" },
      ]).filter(([level]) => level === "debug"),
    ).toEqual([
      ["debug", "run r1: flow feature at abc1234, pid 42 on box, spec from the issue, resumed at review iteration 2"],
      ["debug", "review: agent skipped (nothing changed)"],
      ["debug", "review: eval first, agent only if it fails"],
    ]);
  });

  it("warns about an iteration whose output did not validate or whose process failed; an unknown cost marks the total as a lower bound", () => {
    expect(
      render([
        start(),
        { type: "span.open", at: iso(1), runId: "r1", spanId: "r1-1", step: "build", scope: "83" },
        { type: "iteration.agent.start", at: iso(1), spanId: "r1-1", n: 1, kind: "codex", model: "gpt" },
        { type: "iteration.agent.end", at: iso(2), spanId: "r1-1", n: 1, outcome: "invalid-output", commits: [] },
        { type: "iteration.agent.start", at: iso(2), spanId: "r1-1", n: 2, kind: "codex", model: "gpt" },
        { type: "iteration.agent.end", at: iso(3), spanId: "r1-1", n: 2, outcome: "process-failed", commits: [] },
        { type: "iteration.agent.start", at: iso(3), spanId: "r1-1", n: 3, kind: "codex", model: "gpt" },
        { type: "iteration.agent.end", at: iso(4), spanId: "r1-1", n: 3, outcome: "ok", commits: [], costUsd: 0.25 },
        { type: "output", at: iso(4), spanId: "r1-1", step: "build", iteration: 3, scope: "83", envelope: { summary: "built", commits: [], output: {} }, eval: { ok: true, logTail: "" } },
        { type: "span.close", at: iso(4), spanId: "r1-1", ok: true, next: "done" },
      ]).filter(([level]) => level !== "debug"),
    ).toEqual([
      ["info", "build: start"],
      ["warn", "build: iteration 1: the agent's output did not validate"],
      ["warn", "build: iteration 2: the agent process failed"],
      ["info", "build -> done (3 min, $0.25+)"],
    ]);
  });

  it("omits the cost of a span without agent cost and the summary of a step that ran an agent", () => {
    expect(
      render([
        start(),
        { type: "span.open", at: iso(1), runId: "r1", spanId: "r1-1", step: "check", scope: "83" },
        { type: "span.close", at: iso(1, 3), spanId: "r1-1", ok: true, next: "review" },
        { type: "span.open", at: iso(1, 3), runId: "r1", spanId: "r1-2", step: "review", scope: "83" },
        { type: "iteration.agent.start", at: iso(1, 3), spanId: "r1-2", n: 1, kind: "claude", model: "opus" },
        { type: "iteration.agent.end", at: iso(1, 30), spanId: "r1-2", n: 1, outcome: "ok", commits: [] },
        { type: "output", at: iso(1, 30), spanId: "r1-2", step: "review", iteration: 1, scope: "83", envelope: { summary: "looks good", commits: [], output: {} }, eval: { ok: true, logTail: "" } },
        { type: "span.close", at: iso(1, 30), spanId: "r1-2", ok: true, next: "done" },
      ]).filter(([level]) => level === "info"),
    ).toEqual([
      ["info", "check: start"],
      ["info", "check -> review (3 s)"],
      ["info", "review: start"],
      ["info", "review -> done (27 s)"],
    ]);
  });

  it("ends a blocked run with a warning naming the step that blocked, an interrupted one with the open step, a crashed one with an error", () => {
    const opened: Event[] = [start(), { type: "span.open", at: iso(1), runId: "r1", spanId: "r1-1", step: "review", scope: "83" }];
    const closed: Event[] = [
      ...opened,
      { type: "iteration.agent.start", at: iso(1), spanId: "r1-1", n: 1, kind: "claude", model: "opus" },
      { type: "iteration.agent.end", at: iso(9), spanId: "r1-1", n: 1, outcome: "ok", commits: [], costUsd: 3 },
      { type: "span.close", at: iso(10), spanId: "r1-1", ok: false, next: "blocked" },
    ];
    expect(render([...closed, { type: "run.end", at: iso(10), runId: "r1", outcome: "blocked" }]).at(-1)).toEqual(["warn", "blocked in review after 10 min, $3.00"]);
    expect(render([...closed, { type: "run.end", at: iso(10), runId: "r1", outcome: "blocked", kind: "fix" }]).at(-1)).toEqual(["warn", "blocked in review after 10 min, $3.00"]);
    expect(render([...closed, { type: "run.end", at: iso(10), runId: "r1", outcome: "blocked", kind: "decision" }]).at(-1)).toEqual(["info", "waiting in review after 10 min, $3.00"]);
    expect(render([...opened, { type: "run.end", at: iso(2), runId: "r1", outcome: "interrupted" }]).at(-1)).toEqual(["warn", "interrupted in review"]);
    expect(render([...opened, { type: "run.end", at: iso(2), runId: "r1", outcome: "crashed", error: "git exploded" }]).at(-1)).toEqual(["error", "crashed in review: git exploded"]);
  });
});

describe("the branch's push and sync", () => {
  const branch = "feature/83-x";
  const push = (error?: string): Event => ({ type: "branch.push", at: iso(1), runId: "r1", remote: "origin", branch, sha: "c1", ...(error !== undefined ? { error } : {}) });
  const sync = (outcome: "fast-forwarded" | "level" | "missing" | "diverged"): Event => ({
    type: "branch.sync",
    at: iso(1),
    runId: "r1",
    remote: "origin",
    branch,
    outcome,
    heads: { local: "aaaaaaa1111", ...(outcome === "missing" ? {} : { remote: "bbbbbbb2222" }) },
  });

  it("prints a push and a fast-forward at info, a level or missing remote branch at debug, a failed push and a diverged branch at warn", () => {
    expect(render([push(), push("! [rejected] (fetch first)"), sync("fast-forwarded"), sync("level"), sync("missing"), sync("diverged")])).toEqual([
      ["info", `pushed ${branch} to origin`],
      ["warn", `could not push ${branch} to origin: ! [rejected] (fetch first)`],
      ["info", `fast-forwarded ${branch} from origin`],
      ["debug", `${branch} is level with origin or ahead; nothing to fast-forward`],
      ["debug", `origin has no ${branch}; nothing to fast-forward`],
      ["warn", `${branch} diverged from origin: local aaaaaaa, remote bbbbbbb`],
    ]);
  });
});

describe("formatDuration", () => {
  it("is whole seconds under a minute and whole minutes from there", () => {
    expect(formatDuration(0)).toBe("0 s");
    expect(formatDuration(59_400)).toBe("59 s");
    expect(formatDuration(60_000)).toBe("1 min");
    expect(formatDuration(4 * 60_000 + 20_000)).toBe("4 min");
  });
});
