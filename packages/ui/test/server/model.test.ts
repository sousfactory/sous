import { foldTimeline } from "sous-factory/read";
import { describe, expect, it } from "vitest";
import { deriveFlow, deriveRun, type RunView } from "../../server/model";
import type { OutputEvent, Topology } from "sous-factory/read";
import { at, Log, record, session, taskTopology } from "../fixtures";

const statuses = (view: RunView) => Object.fromEntries(view.nodes.map((n) => [n.id, n.status]));

const derive = (log: Log, live: boolean, extra: Partial<Parameters<typeof deriveRun>[0]> = {}) =>
  deriveRun({ session: session(), timeline: foldTimeline(log.events), topology: taskTopology, live, ...extra });

describe("deriveRun: node status", () => {
  it("a finished run: visited steps succeed, unvisited ones are skipped", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, 5, true, "review").visit("review", 5, 6, true, "merge").visit("merge", 6, 7, true, "done").end(7, "done");
    const view = derive(log, false);
    expect(statuses(view)).toEqual({ init: "success", implement: "success", review: "success", fix: "skipped", merge: "success" });
    expect(view.summary).toMatchObject({ status: "success", outcome: "done", live: false, attempts: 1, runId: "r1", startedAt: at(0), endedAt: at(7) });
  });

  it("a live run: the open step is in progress and the steps ahead are queued", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined);
    const view = derive(log, true);
    expect(statuses(view)).toEqual({ init: "success", implement: "in_progress", review: "queued", fix: "queued", merge: "queued" });
    expect(view.summary).toMatchObject({ status: "in_progress", outcome: "running", live: true });
  });

  it("a run without an end whose process is gone: the open step failed and the run reads stale", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined);
    const view = derive(log, false);
    expect(statuses(view)).toMatchObject({ implement: "failure", review: "skipped" });
    expect(view.summary).toMatchObject({ status: "failure", outcome: "stale", live: false });
  });

  it("an interrupted run: the open step and the run are cancelled", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined).end(3, "interrupted");
    const view = derive(log, false);
    expect(statuses(view)["implement"]).toBe("cancelled");
    expect(view.summary).toMatchObject({ status: "cancelled", outcome: "interrupted" });
  });

  it("a crashed run: the open step failed, and its visit and the summary carry the error", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "merge").visit("merge", 1, undefined).end(2, "crashed", "merge: refusing to merge");
    const view = derive(log, false);
    expect(statuses(view)).toMatchObject({ init: "success", merge: "failure" });
    expect(view.summary).toMatchObject({ status: "failure", outcome: "crashed", crash: { error: "merge: refusing to merge", step: "merge" } });
    expect(view.details["merge"]?.visits[0]?.error).toBe("merge: refusing to merge");
    expect(view.details["init"]?.visits[0]).not.toHaveProperty("error");
  });

  it("a crash recorded without an error has no crash box", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined).end(2, "crashed");
    expect(derive(log, false).summary).not.toHaveProperty("crash");
  });

  it("a blocked run: the step that routed to blocked failed and the run failed", () => {
    const log = new Log()
      .start("r1", 0)
      .visit("init", 0, 1, true, "implement")
      .visit("implement", 1, 2, true, "review")
      .visit("review", 2, 3, false, "fix")
      .visit("fix", 3, 4, true, "review")
      .visit("review", 4, 5, false, "blocked")
      .end(5, "blocked");
    const view = derive(log, false, { session: session({ blocked: true, current: "review" }) });
    expect(statuses(view)).toMatchObject({ review: "failure", fix: "success", merge: "skipped" });
    expect(view.summary).toMatchObject({ status: "failure", outcome: "blocked" });
  });

  it("a run blocked as a decision is Waiting in the attention status; one blocked as a fix stays Blocked in the failure status", () => {
    const log = (kind: "fix" | "decision") => new Log().start("r1", 0).visit("init", 0, 1, true, "merge").visit("merge", 1, 2, true, "blocked").end(2, "blocked", undefined, kind);
    const waiting = derive(log("decision"), false, { session: session({ blocked: true, blockedKind: "decision", current: "merge" }) });
    expect(waiting.summary).toMatchObject({ status: "attention", outcome: "waiting" });
    const fix = derive(log("fix"), false, { session: session({ blocked: true, blockedKind: "fix", current: "merge" }) });
    expect(fix.summary).toMatchObject({ status: "failure", outcome: "blocked" });
    expect(derive(new Log(), false, { session: session({ blocked: true, blockedKind: "decision", current: "merge" }) }).summary).toMatchObject({ status: "attention", outcome: "waiting" });
  });

  it("the latest visit decides the colour and visits are counted", () => {
    const log = new Log()
      .start("r1", 0)
      .visit("review", 2, 3, false, "fix")
      .visit("fix", 3, 4, true, "review")
      .visit("review", 4, 5, false, "fix")
      .visit("fix", 5, 6, true, "review")
      .visit("review", 6, 7, true, "merge");
    const review = derive(log, true).nodes.find((n) => n.id === "review");
    expect(review).toMatchObject({ status: "success", visits: 3, startedAt: at(6), endedAt: at(7) });
  });

  it("without any event the session's own state decides", () => {
    const view = deriveRun({ session: session({ current: "done" }), timeline: { runs: [], spans: [] }, topology: taskTopology, live: false });
    expect(view.summary).toMatchObject({ status: "success", outcome: "done", attempts: 0 });
    expect(statuses(view)["init"]).toBe("skipped");
  });
});

describe("deriveRun: edges", () => {
  it("drops terminal and exhausted edges and marks the routes taken", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, 2, true, "review").visit("review", 2, 3, false, "fix").visit("fix", 3, 4, true, "review");
    expect(derive(log, true).edges).toEqual([
      { from: "init", to: "implement", taken: true },
      { from: "implement", to: "review", taken: true },
      { from: "review", to: "merge", taken: false },
      { from: "review", to: "fix", taken: true },
      { from: "fix", to: "review", taken: true },
    ]);
  });
});

describe("deriveRun: attempts", () => {
  const log = new Log()
    .start("r1", 0)
    .visit("init", 0, 1, true, "implement")
    .visit("implement", 1, undefined)
    .start("r2", 10, { resumedFrom: { step: "implement", iteration: 1 } })
    .visit("implement", 10, 12, true, "review")
    .visit("review", 12, undefined);

  it("defaults to the latest attempt and carries the earlier visits over", () => {
    const view = derive(log, true, { session: session({ scopes: { "84": { implement: record({ log: "built" }) } } }) });
    expect(view.attempt).toBe(2);
    expect(statuses(view)).toMatchObject({ init: "success", implement: "success", review: "in_progress", merge: "queued" });
    expect(view.attemptList.map((a) => [a.n, a.runId, a.outcome])).toEqual([
      [1, "r1", "crashed"],
      [2, "r2", "running"],
    ]);
    expect(view.attemptList[1]?.resumedFrom).toEqual({ step: "implement", iteration: 1 });
    expect(view.details["implement"]?.record?.log).toBe("built");
  });

  it("an earlier attempt shows only its own segments, its outcome, and no session record", () => {
    const view = derive(log, true, { attempt: 1, session: session({ scopes: { "84": { implement: record() } } }) });
    expect(view.attempt).toBe(1);
    expect(view.summary).toMatchObject({ outcome: "crashed", status: "failure", runId: "r1" });
    expect(statuses(view)).toMatchObject({ init: "success", implement: "failure", review: "skipped" });
    expect(view.details["implement"]?.record).toBeUndefined();
  });

  it("an attempt out of range falls back to the latest", () => {
    expect(derive(log, true, { attempt: 9 }).attempt).toBe(2);
  });
});

describe("deriveRun: work items", () => {
  // Feature run on issue 50: init in the issue's scope, then implement for sub-issue 51 (done) and 52 (running).
  const log = new Log()
    .start("r1", 0)
    .visit("init", 0, 1, true, "implement", "50", false, "50")
    .visit("implement", 1, 2, true, "review", "51")
    .visit("review", 2, 3, true, "merge", "51")
    .visit("implement", 4, undefined, true, "x", "52");
  const s = session({ issue: "50", work: "52", workProgress: { "50": { state: "open", commits: [] }, "51": { state: "done", commits: ["c1"] }, "52": { state: "open", commits: [] } } });

  it("lists the work items and selects the current one", () => {
    const view = derive(log, true, { session: s });
    expect(view.scope).toBe("52");
    expect(view.work).toEqual([
      { key: "50", id: "50", isIssue: true, state: "open", current: false },
      { key: "51", id: "51", isIssue: false, state: "done", current: false },
      { key: "52", id: "52", isIssue: false, state: "open", current: true },
    ]);
  });

  it("per-work steps show the selected item's visits; shared steps keep theirs", () => {
    expect(statuses(derive(log, true, { session: s }))).toMatchObject({ init: "success", implement: "in_progress", review: "queued" });
    expect(statuses(derive(log, true, { session: s, scope: "51" }))).toMatchObject({ init: "success", implement: "success", review: "success" });
  });
});

describe("deriveRun: lanes of a feature run", () => {
  // The span trail of run #89: next-work picks 90 and 91, sync puts the issue back on the bench.
  const trail: [step: string, scope: string, next: string, scopeAfter: string][] = [
    ["init", "89", "next-work", "89"],
    ["next-work", "89", "implement", "90"],
    ["implement", "90", "review", "90"],
    ["review", "90", "close-work", "90"],
    ["close-work", "90", "next-work", "90"],
    ["next-work", "90", "implement", "91"],
    ["implement", "91", "review", "91"],
    ["review", "91", "close-work", "91"],
    ["close-work", "91", "next-work", "91"],
    ["next-work", "91", "sync", "91"],
    ["sync", "91", "review-full", "89"],
    ["review-full", "89", "merge", "89"],
    ["merge", "89", "done", "89"],
  ];
  /** The first `count` visits closed; `withScopeAfter: false` is a log written before span.close carried it. */
  const logOf = (count: number, withScopeAfter = true, end = false): Log => {
    const log = new Log().start("r1", 0, { flow: "feature" });
    trail.slice(0, count).forEach(([step, scope, next, after], i) => log.visit(step, i, i + 1, true, next, scope, false, withScopeAfter ? after : undefined));
    return end ? log.end(count, "done") : log;
  };
  const ids = ["init", "next-work", "implement", "review", "fix", "close-work", "sync", "verify", "review-full", "fix-review-full", "merge"];
  const featureTopology: Topology = {
    entry: "init",
    nodes: ids.map((id) => ({ id, uses: id })),
    edges: [
      { from: "init", to: "next-work" },
      { from: "next-work", to: "implement" },
      { from: "next-work", to: "sync" },
      { from: "implement", to: "review" },
      { from: "review", to: "close-work" },
      { from: "review", to: "fix" },
      { from: "fix", to: "review" },
      { from: "close-work", to: "next-work" },
      { from: "sync", to: "verify" },
      { from: "sync", to: "review-full" },
      { from: "verify", to: "review-full" },
      { from: "review-full", to: "merge" },
      { from: "review-full", to: "fix-review-full" },
      { from: "fix-review-full", to: "review-full" },
      { from: "merge", to: "done" },
    ],
  };
  const progress = { "89": { state: "open" as const, commits: [] }, "90": { state: "done" as const, commits: ["c1"] }, "91": { state: "done" as const, commits: ["c2"] } };
  const view = (log: Log, live: boolean, scope: string, work = "89") =>
    deriveRun({ session: session({ issue: "89", flow: "feature", work, current: live ? "merge" : "done", workProgress: progress }), timeline: foldTimeline(log.events), topology: featureTopology, live, scope });

  for (const withScopeAfter of [true, false]) {
    describe(withScopeAfter ? "with scopeAfter on span.close" : "an older log without scopeAfter", () => {
      it("an ended run: the issue's lane carries init, next-work and the full-branch steps; sub-issue lanes their own work", () => {
        const log = logOf(trail.length, withScopeAfter, true);
        expect(statuses(view(log, false, "89"))).toEqual({
          init: "success", "next-work": "success", implement: "skipped", review: "skipped", fix: "skipped", "close-work": "skipped",
          sync: "success", verify: "skipped", "review-full": "success", "fix-review-full": "skipped", merge: "success",
        });
        for (const sub of ["90", "91"]) {
          expect(statuses(view(log, false, sub))).toEqual({
            init: "success", "next-work": "success", implement: "success", review: "success", fix: "skipped", "close-work": "success",
            sync: "skipped", verify: "skipped", "review-full": "skipped", "fix-review-full": "skipped", merge: "skipped",
          });
        }
        expect(view(log, false, "89").nodes.find((n) => n.id === "next-work")?.visits).toBe(3);
        expect(view(log, false, "90").nodes.find((n) => n.id === "next-work")?.visits).toBe(1);
        expect(view(log, false, "91").nodes.find((n) => n.id === "next-work")?.visits).toBe(2);
      });

      it("a live run: next-work keeps its status after its second visit, and steps ahead are queued in every lane", () => {
        // Seven visits closed, review of 91 open: next-work ran in 89 (picking 90) and in 90 (picking 91).
        const log = logOf(6, withScopeAfter).visit("implement", 6, undefined, true, "x", "91");
        const s = (scope: string) => statuses(view(log, true, scope, "91"));
        expect(s("89")).toMatchObject({ init: "success", "next-work": "success", implement: "queued", sync: "queued", "review-full": "queued", merge: "queued" });
        expect(s("90")).toMatchObject({ init: "success", "next-work": "success", implement: "success", "close-work": "success", sync: "queued", merge: "queued" });
        expect(s("91")).toMatchObject({ init: "success", "next-work": "success", implement: "in_progress", review: "queued", "close-work": "queued", "review-full": "queued", merge: "queued" });
      });

      it("a live run at merge: review-full and merge are not drawn in the sub-issue lanes", () => {
        const log = logOf(12, withScopeAfter).visit("merge", 12, undefined, true, "x", "89");
        expect(statuses(view(log, true, "89"))).toMatchObject({ sync: "success", "review-full": "success", merge: "in_progress", "next-work": "success" });
        for (const sub of ["90", "91"]) expect(statuses(view(log, true, sub))).toMatchObject({ sync: "queued", "review-full": "queued", merge: "queued" });
      });
    });
  }

  it("marks a route taken only where its target was visited in the same lane", () => {
    const log = logOf(trail.length, true, true);
    const taken = (scope: string) => view(log, false, scope).edges.filter((e) => e.taken).map((e) => `${e.from}>${e.to}`);
    expect(taken("89")).toEqual(["init>next-work", "next-work>sync", "sync>review-full", "review-full>merge"]);
    expect(taken("90")).toEqual(["init>next-work", "next-work>implement", "implement>review", "review>close-work", "close-work>next-work"]);
  });
});

describe("deriveRun: flow drift", () => {
  it("a visited step missing from the flow file becomes an unknown node", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "build").visit("build", 1, 2, true, "merge");
    const build = derive(log, false).nodes.find((n) => n.id === "build");
    expect(build).toMatchObject({ status: "success", unknown: true, visits: 1 });
  });

  it("an unreadable flow keeps the visited steps and reports the error", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement");
    const view = derive(log, false, { topology: { error: "task.yaml: invalid YAML" } });
    expect(view.flowError).toBe("task.yaml: invalid YAML");
    expect(view.nodes.map((n) => n.id)).toEqual(["init"]);
    expect(view.edges).toEqual([]);
  });
});

describe("deriveRun: details", () => {
  it("lists routes with full conditions, visits with iterations and the agent log name", () => {
    const log = new Log().start("r1", 0).visit("review", 0, 3, true, "merge", "84", true);
    const detail = derive(log, false).details["review"];
    expect(detail?.routes).toEqual([
      { to: "merge", when: "res.ok" },
      { to: "blocked", when: "steps.review.visits >= 3" },
      { to: "fix" },
      { to: "blocked", exhausted: true },
    ]);
    expect(detail?.visits).toHaveLength(1);
    expect(detail?.visits[0]).toMatchObject({ status: "success", next: "merge", startedAt: at(0), endedAt: at(3) });
    expect(detail?.visits[0]?.iterations[0]?.agent).toMatchObject({ log: "r1-1-84-review-1.log", outcome: "ok" });
  });

  it("names the log an agent is still writing after the path its start event recorded", () => {
    const log = new Log().start("r1", 0).visit("implement", 0, undefined, true, "x", "84", true);
    expect(derive(log, true).details["implement"]?.visits[0]?.iterations[0]?.agent?.log).toBe("r1-1-84-implement-1.log");
  });

  it("gives each work item's and each re-visit's agent call its own log", () => {
    const log = new Log()
      .start("r1", 0)
      .visit("implement", 0, 1, true, "review", "90", true)
      .visit("review", 1, 2, false, "fix", "90", true)
      .visit("fix", 2, 3, true, "review", "90", true)
      .visit("review", 3, 4, true, "implement", "90", true, "90")
      .visit("implement", 4, 5, true, "review", "91", true);
    const logs = (scope: string, step: string) => derive(log, false, { scope }).details[step]?.visits.map((v) => v.iterations[0]?.agent?.log);
    expect(logs("90", "implement")).toEqual(["r1-1-90-implement-1.log"]);
    expect(logs("91", "implement")).toEqual(["r1-5-91-implement-1.log"]);
    expect(logs("90", "review")).toEqual(["r1-2-90-review-1.log", "r1-4-90-review-1.log"]);
  });

  it("renders a run written before span-scoped log names: the recorded flat names, the step and iteration while unrecorded", () => {
    const log = new Log().start("r1", 0);
    log.events.push(
      { type: "span.open", at: at(0), runId: "r1", spanId: "r1-1", step: "implement", scope: "84" },
      { type: "iteration.agent.start", at: at(0), spanId: "r1-1", n: 1, kind: "claude", model: "m" },
      { type: "iteration.agent.end", at: at(1), spanId: "r1-1", n: 1, outcome: "invalid-output", commits: [], logPath: "/x/logs/84/implement-1.2.log" },
      { type: "iteration.agent.start", at: at(1), spanId: "r1-1", n: 2, kind: "claude", model: "m" },
      { type: "iteration.agent.end", at: at(2), spanId: "r1-1", n: 2, outcome: "ok", commits: [], logPath: "/x/logs/84/implement-2.log" },
      { type: "span.close", at: at(2), spanId: "r1-1", ok: true, next: "review" },
      { type: "span.open", at: at(2), runId: "r1", spanId: "r1-2", step: "review", scope: "84" },
      { type: "iteration.agent.start", at: at(2), spanId: "r1-2", n: 1, kind: "codex", model: "m" },
    );
    const details = derive(log, true).details;
    expect(details["implement"]?.visits[0]?.iterations.map((it) => it.agent?.log)).toEqual(["implement-1.2.log", "implement-2.log"]);
    expect(details["review"]?.visits[0]?.iterations[0]?.agent?.log).toBe("review-1.log");
  });
});

describe("deriveRun: the running phase of an in-progress step", () => {
  // init a module, implement a prompt with an eval gate, review eval-only.
  const kinds: Topology = {
    ...taskTopology,
    nodes: taskTopology.nodes.map((n) =>
      n.id === "init" ? { ...n, kind: "module" as const, evalGate: true as const } : n.id === "implement" ? { ...n, kind: "prompt" as const, evalGate: true as const } : n.id === "review" ? { ...n, kind: "eval" as const } : n,
    ),
  };
  const phases = (log: Log, live = true) =>
    Object.fromEntries(deriveRun({ session: session(), timeline: foldTimeline(log.events), topology: kinds, live }).nodes.map((n) => [n.id, n.phase]));
  const evalStart = (log: Log, spanId: string, minute: number) => log.events.push({ type: "iteration.eval.start", at: at(minute), spanId, n: 1 });
  const evalEnd = (log: Log, spanId: string, minute: number) => log.events.push({ type: "iteration.eval.end", at: at(minute), spanId, n: 1, ok: true });
  const agentEnd = (log: Log, spanId: string, minute: number) => log.events.push({ type: "iteration.agent.end", at: at(minute), spanId, n: 1, outcome: "ok", commits: [] });

  it("a prompt step is in its work while the agent call is open, then in nothing, then in its eval until the eval ends", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined, true, "x", "84", true);
    expect(phases(log)).toEqual({ init: undefined, implement: "work", review: undefined, fix: undefined, merge: undefined });
    agentEnd(log, "r1-2", 3);
    expect(phases(log).implement).toBeUndefined();
    evalStart(log, "r1-2", 3);
    expect(phases(log).implement).toBe("eval");
    evalEnd(log, "r1-2", 4);
    expect(phases(log).implement).toBeUndefined();
  });

  it("a module step is in its work until its eval starts", () => {
    const log = new Log().start("r1", 0).visit("init", 0, undefined);
    expect(phases(log).init).toBe("work");
    evalStart(log, "r1-1", 1);
    expect(phases(log).init).toBe("eval");
  });

  it("a shell step is in its work while the command runs, until its eval starts", () => {
    const shell: Topology = { ...kinds, nodes: kinds.nodes.map((n) => (n.id === "init" ? { ...n, kind: "shell" as const } : n)) };
    const log = new Log().start("r1", 0).visit("init", 0, undefined);
    const phase = () => deriveRun({ session: session(), timeline: foldTimeline(log.events), topology: shell, live: true }).nodes.find((n) => n.id === "init")?.phase;
    expect(phase()).toBe("work");
    evalStart(log, "r1-1", 1);
    expect(phase()).toBe("eval");
  });

  it("an eval-only step is in its eval only while eval() runs", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "review").visit("review", 1, undefined);
    expect(phases(log).review).toBeUndefined();
    evalStart(log, "r1-2", 2);
    expect(phases(log).review).toBe("eval");
    evalEnd(log, "r1-2", 3);
    expect(phases(log).review).toBeUndefined();
  });

  it("a step with a prepare is in its prepare until prepare returns, then in its work once the agent starts", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined);
    log.events.push({ type: "prepare.start", at: at(1), spanId: "r1-2" });
    expect(phases(log).implement).toBe("prepare");
    log.events.push({ type: "prepare.end", at: at(2), spanId: "r1-2", agent: "always" });
    expect(phases(log).implement).toBeUndefined();
    log.events.push({ type: "iteration.agent.start", at: at(2), spanId: "r1-2", n: 1, kind: "claude", model: "m" });
    expect(phases(log).implement).toBe("work");
  });

  it("marks a step whose latest visit's prepare skipped the agent, and keeps the prepare on the visit", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined);
    log.events.push({ type: "prepare.start", at: at(1), spanId: "r1-2" }, { type: "prepare.end", at: at(2), spanId: "r1-2", agent: "never", reason: "nothing came in" });
    const view = deriveRun({ session: session(), timeline: foldTimeline(log.events), topology: kinds, live: true });
    expect(view.nodes.find((n) => n.id === "implement")?.agentSkipped).toEqual({ reason: "nothing came in" });
    expect(view.nodes.find((n) => n.id === "init")).not.toHaveProperty("agentSkipped");
    expect(view.details["implement"]?.visits[0]?.prepare).toEqual({ startedAt: at(1), endedAt: at(2), agent: "never", reason: "nothing came in" });
  });

  it("an on-fail prepare marks the agent skipped only once the visit ended without an agent call", () => {
    const open = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined);
    open.events.push({ type: "prepare.start", at: at(1), spanId: "r1-2" }, { type: "prepare.end", at: at(2), spanId: "r1-2", agent: "on-fail", reason: "merged main" });
    open.events.push({ type: "iteration.eval.start", at: at(2), spanId: "r1-2", n: 0 });
    const checking = deriveRun({ session: session(), timeline: foldTimeline(open.events), topology: kinds, live: true });
    expect(checking.nodes.find((n) => n.id === "implement")).not.toHaveProperty("agentSkipped");

    const passed = new Log();
    passed.events.push(...open.events, { type: "iteration.eval.end", at: at(3), spanId: "r1-2", n: 0, ok: true }, { type: "span.close", at: at(3), spanId: "r1-2", ok: true, next: "review" });
    const settled = deriveRun({ session: session(), timeline: foldTimeline(passed.events), topology: kinds, live: true });
    expect(settled.nodes.find((n) => n.id === "implement")?.agentSkipped).toEqual({ reason: "merged main" });
    expect(settled.trace.find((r) => r.step === "implement")?.agentSkipped).toEqual({ reason: "merged main" });

    const repaired = new Log();
    repaired.events.push(
      ...open.events,
      { type: "iteration.eval.end", at: at(3), spanId: "r1-2", n: 0, ok: false },
      { type: "iteration.agent.start", at: at(3), spanId: "r1-2", n: 1, kind: "claude", model: "m", logPath: "/x/logs/84/r1-2-84-implement-1.log" },
      { type: "iteration.agent.end", at: at(4), spanId: "r1-2", n: 1, outcome: "ok", commits: [], logPath: "/x/logs/84/r1-2-84-implement-1.log" },
      { type: "span.close", at: at(4), spanId: "r1-2", ok: true, next: "review" },
    );
    const withAgent = deriveRun({ session: session(), timeline: foldTimeline(repaired.events), topology: kinds, live: true });
    expect(withAgent.nodes.find((n) => n.id === "implement")).not.toHaveProperty("agentSkipped");
    expect(withAgent.trace.find((r) => r.step === "implement")).not.toHaveProperty("agentSkipped");
  });

  it("a step that is not in progress has no phase: a cancelled visit with an open agent call", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined, true, "x", "84", true);
    expect(phases(log, false).implement).toBeUndefined();
  });
});

describe("deriveFlow", () => {
  it("draws the flow file alone: every step queued with its shape, no route taken, terminal routes only in the details", () => {
    const view = deriveFlow("task", { ...taskTopology, nodes: taskTopology.nodes.map((n) => (n.id === "review" ? { ...n, kind: "prompt" as const, evalGate: true as const, description: "Judge the diff" } : n)) });
    expect(view.entry).toBe("init");
    expect(view.nodes.every((n) => n.status === "queued" && n.visits === 0)).toBe(true);
    expect(view.nodes.find((n) => n.id === "review")).toMatchObject({ uses: "review", kind: "prompt", evalGate: true, agent: { kind: "codex", model: "gpt-5.5" } });
    expect(view.edges.every((e) => !e.taken)).toBe(true);
    expect(view.edges.some((e) => e.to === "blocked" || e.to === "done")).toBe(false);
    expect(view.details["review"]).toMatchObject({ uses: "review", description: "Judge the diff" });
    expect(view.details["review"]?.routes.map((r) => r.to)).toEqual(taskTopology.edges.filter((e) => e.from === "review").map((e) => e.to));
  });

  it("carries the error of a flow file that does not load, and draws nothing", () => {
    expect(deriveFlow("task", { error: "bad yaml" })).toEqual({ name: "task", nodes: [], edges: [], details: {}, error: "bad yaml" });
  });
});

describe("deriveRun: trace", () => {
  const output = (spanId: string, step: string, iteration: number, out: unknown, ok = true, summary = "s"): OutputEvent => ({
    type: "output",
    at: at(0),
    spanId,
    step,
    iteration,
    scope: "84",
    envelope: { summary, commits: [], output: out },
    eval: { ok, logTail: ok ? "" : "1 failed" },
  });

  it("lists every visit oldest first, numbers repeated visits and attaches each visit's own outputs in iteration order", () => {
    const log = new Log()
      .start("r1", 0)
      .visit("init", 0, 1, true, "implement")
      .visit("review", 1, 3, false, "fix", "84", true)
      .visit("fix", 3, 5, true, "review", "84", true)
      .visit("review", 5, 6, true, "merge", "84", true)
      .visit("merge", 6, undefined);
    const outputs = [
      output("r1-2", "review", 1, { verdict: "findings" }, false, "one blocker"),
      output("r1-3", "fix", 2, { filesTouched: ["b"] }),
      output("r1-3", "fix", 1, { filesTouched: ["a"] }, false),
      output("r1-4", "review", 1, { verdict: "clean" }),
    ];
    const view = derive(log, true, { outputs });
    expect(view.trace.map((r) => [r.step, r.visit, r.status, r.next ?? null])).toEqual([
      ["init", 1, "success", "implement"],
      ["review", 1, "failure", "fix"],
      ["fix", 1, "success", "review"],
      ["review", 2, "success", "merge"],
      ["merge", 1, "in_progress", null],
    ]);
    expect(view.trace[1]?.outputs).toEqual([{ iteration: 1, summary: "one blocker", output: { verdict: "findings" }, commits: [], eval: { ok: false, logTail: "1 failed" } }]);
    expect(view.trace[2]?.outputs.map((o) => o.output)).toEqual([{ filesTouched: ["a"] }, { filesTouched: ["b"] }]);
    expect(view.trace[3]?.outputs.map((o) => o.output)).toEqual([{ verdict: "clean" }]);
    expect(view.trace[4]).toMatchObject({ outputs: [] });
    expect(view.trace[4]).not.toHaveProperty("endedAt");
  });

  it("shows only the selected attempt's runs and carries a crash onto the visit it left open", () => {
    const log = new Log().start("r1", 0).visit("init", 0, 1, true, "implement").visit("implement", 1, undefined).end(2, "crashed", "boom").start("r2", 3).visit("implement", 3, 4, true, "review");
    expect(derive(log, false, { attempt: 1 }).trace.map((r) => [r.step, r.error ?? null])).toEqual([
      ["init", null],
      ["implement", "boom"],
    ]);
    expect(derive(log, false).trace.map((r) => [r.runId, r.step, r.visit])).toEqual([
      ["r1", "init", 1],
      ["r1", "implement", 1],
      ["r2", "implement", 2],
    ]);
  });
});

describe("deriveRun: cost", () => {
  /** implement: a call costing 1.25 and one costing 2.25; review: one Codex call without a cost. */
  const costed = () => {
    const log = new Log().start("r1", 0);
    log.events.push(
      { type: "span.open", at: at(0), runId: "r1", spanId: "r1-1", step: "implement", scope: "84" },
      { type: "iteration.agent.start", at: at(0), spanId: "r1-1", n: 1, kind: "claude", model: "m" },
      { type: "iteration.agent.end", at: at(1), spanId: "r1-1", n: 1, outcome: "ok", commits: [], costUsd: 1.25 },
      { type: "iteration.agent.start", at: at(1), spanId: "r1-1", n: 2, kind: "claude", model: "m" },
      { type: "iteration.agent.end", at: at(2), spanId: "r1-1", n: 2, outcome: "ok", commits: [], costUsd: 2.25 },
      { type: "span.close", at: at(2), spanId: "r1-1", ok: true, next: "review" },
      { type: "span.open", at: at(2), runId: "r1", spanId: "r1-2", step: "review", scope: "84" },
      { type: "iteration.agent.start", at: at(2), spanId: "r1-2", n: 1, kind: "codex", model: "m" },
      { type: "iteration.agent.end", at: at(3), spanId: "r1-2", n: 1, outcome: "ok", commits: [] },
      { type: "span.close", at: at(3), spanId: "r1-2", ok: true, next: "merge" },
    );
    return log.end(3, "done");
  };

  it("carries each agent call's cost, and none for a call that reported none", () => {
    const details = derive(costed(), false).details;
    expect(details["implement"]?.visits[0]?.iterations.map((it) => [it.agent?.costUsd, it.agent?.cost])).toEqual([
      [1.25, "$1.25"],
      [2.25, "$2.25"],
    ]);
    expect(details["review"]?.visits[0]?.iterations[0]?.agent).not.toHaveProperty("costUsd");
    expect(details["review"]?.visits[0]?.iterations[0]?.agent?.cost).toBe("");
  });

  it("carries each visit's sum and count of uncosted calls, on the step's visits and in the trace", () => {
    const view = derive(costed(), false);
    expect(view.details["implement"]?.visits[0]).toMatchObject({ costUsd: 3.5, costUnknown: 0 });
    expect(view.details["review"]?.visits[0]).toMatchObject({ costUnknown: 1 });
    expect(view.details["review"]?.visits[0]).not.toHaveProperty("costUsd");
    expect(view.trace.map((r) => [r.step, r.costUsd, r.costUnknown, r.cost])).toEqual([
      ["implement", 3.5, 0, "$3.50"],
      ["review", undefined, 1, ""],
    ]);
  });

  it("carries the run's total and its uncosted calls in the summary, and no total for a run without a costed call", () => {
    expect(derive(costed(), false).summary).toMatchObject({ costUsd: 3.5, costUnknown: 1, cost: "$3.50+" });
    const uncosted = derive(new Log().start("r1", 0).visit("implement", 0, 1, true, "review", "84", true).end(1, "done"), false).summary;
    expect(uncosted).toMatchObject({ costUnknown: 1, cost: "" });
    expect(uncosted).not.toHaveProperty("costUsd");
  });

  it("renders a full, partial, tiny and empty cost as the string sous status prints for the same fold", () => {
    const run = (calls: (number | undefined)[]) => {
      const log = new Log().start("r1", 0);
      log.events.push({ type: "span.open", at: at(0), runId: "r1", spanId: "r1-1", step: "implement", scope: "84" });
      calls.forEach((costUsd, i) =>
        log.events.push(
          { type: "iteration.agent.start", at: at(i), spanId: "r1-1", n: i + 1, kind: "claude", model: "m" },
          { type: "iteration.agent.end", at: at(i + 1), spanId: "r1-1", n: i + 1, outcome: "ok", commits: [], ...(costUsd !== undefined ? { costUsd } : {}) },
        ),
      );
      log.events.push({ type: "span.close", at: at(calls.length), spanId: "r1-1", ok: true, next: "review" });
      const view = derive(log.end(calls.length, "done"), false);
      return [view.summary.cost, view.trace[0]?.cost];
    };
    // The literals are the ones test/commands/status.test.ts asserts for `sous status`.
    const cases: [(number | undefined)[], string][] = [
      [[1, 2.5], "$3.50"],
      [[1, undefined], "$1.00+"],
      [[0.004], "<$0.01"],
      [[undefined, undefined], ""],
    ];
    for (const [calls, expected] of cases) {
      expect(run(calls)).toEqual([expected, expected]);
    }
  });
});
