import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFileEventLog } from "../../src/adapters/eventlog.js";
import { worktreePathFor, type OpenSandbox, type OpenSandboxOptions } from "../../src/adapters/sandbox.js";
import { lockPath, locksDir } from "../../src/commands/lock.js";
import { statusCommand } from "../../src/commands/status.js";
import { createWatcher } from "../../src/commands/watch.js";
import type { Lookup } from "../../src/lookup.js";
import { entryOf, existingSpecDirName, onProcessSignal, parseRunArgs, runCommand, type RunDeps, type SignalHandler, type StopSignal } from "../../src/commands/run.js";
import { AgentProcessError } from "../../src/exec/errors.js";
import { recordVisit, type Session } from "../../src/exec/scope.js";
import type { Event } from "../../src/session/events.js";
import { eventsFile, runDir, sessionFile } from "../../src/session/paths.js";
import { loadSession, saveSession } from "../../src/session/store.js";
import { foldTimeline } from "../../src/session/timeline.js";
import { createSession, setWork } from "../../src/session/update.js";
import { answer, execRoot, fakeClock } from "../fakes/executor.js";
import { fakeGit, type FakeGit } from "../fakes/git.js";
import { fakeLogger } from "../fakes/logger.js";
import { fakeTracker, issue, type FakeTracker } from "../fakes/tracker.js";
import { shortIds } from "../helpers.js";
import { fakeSandbox, untilAborted, type AgentScript, type FakeSandbox } from "../fakes/sandbox.js";

/** The run's progress lines start with a local time stamp; the tests read what follows it. */
const unstamped = (line: string): string => line.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d /, "");

describe("parseRunArgs", () => {
  beforeEach(() => vi.stubEnv("SOUS_LOG", ""));
  afterEach(() => vi.unstubAllEnvs());

  it("takes --log, else SOUS_LOG, else info; quiet is warn; the flag is kept as typed", () => {
    expect(parseRunArgs(["7", "--log", "debug"], { SOUS_LOG: "error" })).toEqual({ issue: "7", restart: false, level: "debug", log: "debug" });
    expect(parseRunArgs(["7", "--log", "quiet"], {})).toEqual({ issue: "7", restart: false, level: "warn", log: "quiet" });
    expect(parseRunArgs(["7"], { SOUS_LOG: "trace" })).toEqual({ issue: "7", restart: false, level: "trace" });
    expect(parseRunArgs(["7"], {})).toEqual({ issue: "7", restart: false, level: "info" });
  });

  it("refuses an unknown level in the flag or the variable with the usage line and the known names, and --log without a level", () => {
    const usage = "usage: sous run <issue | name#issue> [--flow <name>] [--restart] [--log <level>]";
    expect(parseRunArgs(["7", "--log", "loud"], {})).toEqual({ error: `sous run: --log: unknown level "loud" (known: quiet, error, warn, info, debug, trace)\n${usage}` });
    expect(parseRunArgs(["7"], { SOUS_LOG: "verbose" })).toEqual({ error: `sous run: SOUS_LOG: unknown level "verbose" (known: quiet, error, warn, info, debug, trace)\n${usage}` });
    expect(parseRunArgs(["7", "--log"], {})).toEqual({ error: `--log takes a level\n${usage}` });
  });

  it("takes the issue, --flow <name> and --restart in any order", () => {
    expect(parseRunArgs(["12"])).toEqual({ issue: "12", restart: false, level: "info" });
    expect(parseRunArgs(["--restart", "3", "--flow", "feature"])).toEqual({ flow: "feature", issue: "3", restart: true, level: "info" });
  });

  it("keeps a # inside the issue as typed, dropping one leading #; name#issue is the home repository's to split", () => {
    expect(parseRunArgs(["web#42", "--flow", "task"])).toEqual({ issue: "web#42", flow: "task", restart: false, level: "info" });
    expect(parseRunArgs(["#42"])).toEqual({ issue: "42", restart: false, level: "info" });
    expect(parseRunArgs(["#"])).toMatchObject({ error: expect.stringContaining("usage:") });
  });

  it("splits a home repository's name#issue at the last #, the name being everything before it", () => {
    expect(entryOf("web#42")).toEqual({ entry: "web", issue: "42" });
    expect(entryOf("a#b#7")).toEqual({ entry: "a#b", issue: "7" });
    expect(entryOf("42")).toEqual({ issue: "42" });
    expect(entryOf("web#")).toEqual({ entry: "web", issue: "" });
  });

  it("rejects --repo, naming the qualified form that replaces it", () => {
    expect(parseRunArgs(["42", "--repo", "api"])).toEqual({ error: "sous run: --repo is gone; name the entry with the issue: sous run api#42\nusage: sous run <issue | name#issue> [--flow <name>] [--restart] [--log <level>]" });
    expect(parseRunArgs(["--repo", "api", "#42", "--restart"])).toMatchObject({ error: expect.stringContaining("sous run api#42 --restart\n") });
  });

  it("keeps anything that is not a run number as a tracker reference for the adapter to resolve", () => {
    expect(parseRunArgs(["proj-a.1"])).toEqual({ issue: "proj-a.1", restart: false, level: "info" });
    expect(parseRunArgs(["1.5", "--flow", "task"])).toEqual({ flow: "task", issue: "1.5", restart: false, level: "info" });
  });

  it("rejects the old positional form with the new one, the values as typed", () => {
    expect(parseRunArgs(["task", "42"])).toEqual({ error: "sous run: the flow is an option now: sous run 42 --flow task\nusage: sous run <issue | name#issue> [--flow <name>] [--restart] [--log <level>]" });
    expect(parseRunArgs(["task", "#42", "--restart"])).toMatchObject({ error: expect.stringContaining("sous run #42 --flow task --restart\n") });
  });

  it("rejects missing or invalid arguments and unknown options", () => {
    for (const args of [[], ["#"], ["task", "1", "extra"], ["1", "--flow"], ["1", "--flow", "--restart"]]) {
      expect(parseRunArgs(args)).toMatchObject({ error: expect.stringContaining("usage: sous run <issue | name#issue> [--flow <name>] [--restart] [--log <level>]") });
    }
    expect(parseRunArgs(["1", "--force"])).toMatchObject({ error: expect.stringContaining("unknown option --force") });
  });
});

describe("existingSpecDirName", () => {
  it("prefers the planned spec folder on main, by prefix", () => {
    expect(existingSpecDirName(["1-other", "12-planned-name", "120-no"], "12")).toBe("12-planned-name");
    expect(existingSpecDirName(["1-other"], "12")).toBeUndefined();
  });
});

describe("runCommand", () => {
  const BRANCH = "feature/7-cap-asset-slug-length";
  let repoRoot: string;
  let root: string;
  let worktree: string;
  let git: FakeGit;
  let tracker: FakeTracker;
  let sandbox: FakeSandbox | undefined;
  /** What the next opened sandbox's agent answers; a full walk by default. */
  let agent: AgentScript[];
  let opened: OpenSandboxOptions[];
  let out: string[];
  let err: string[];
  let confirmed: boolean;

  beforeEach(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), "sous-run-"));
    root = join(repoRoot, ".sous");
    await cp(execRoot, root, { recursive: true });
    // As the workspace root: without it tsx would load the copied step modules as CommonJS.
    await writeFile(join(repoRoot, "package.json"), '{ "type": "module" }\n');
    worktree = join(repoRoot, "wt");
    git = fakeGit();
    tracker = fakeTracker({ issues: [issue({ id: "7", title: "Cap asset slug length", labels: ["type:task"] })] });
    sandbox = undefined;
    agent = [answer("w1")];
    opened = [];
    out = [];
    err = [];
    confirmed = true;
    vi.stubEnv("SOUS_LOG", "");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(repoRoot, { recursive: true, force: true });
  });

  /** Like the real one: creates the branch when missing, reuses it otherwise. */
  const openSandbox: OpenSandbox = async (options) => {
    opened.push(options);
    git.existing.add(options.branch);
    sandbox = fakeSandbox({ worktreePath: worktree, branch: options.branch, agent, ...(options.signal !== undefined ? { signal: options.signal } : {}) });
    return sandbox;
  };

  const deps = (overrides: Partial<RunDeps> = {}): RunDeps => ({
    root,
    repoRoot,
    git,
    tracker,
    openSandbox,
    confirm: async () => confirmed,
    out: (l) => out.push(unstamped(l)),
    err: (l) => err.push(unstamped(l)),
    clock: fakeClock(),
    pid: 4242,
    isAlive: () => false,
    host: "box",
    sha: async () => "abc1234",
    newId: () => "r1",
    engineVersion: "0.9.1",
    ...overrides,
  });

  const runs = () => join(repoRoot, ".sous", "runs");
  const lockExists = (issue = "7") =>
    stat(lockPath(root, issue)).then(
      () => true,
      () => false,
    );
  const savedSession = async (): Promise<Session> => {
    const session = await loadSession(sessionFile(runs(), "7"));
    if (session === undefined) throw new Error("no session saved");
    return session;
  };
  const savedEvents = (): Promise<Event[]> => createFileEventLog(eventsFile(runs(), "7")).readAll();

  it("takes the issue id as the tracker spells it, and drops a leading #", async () => {
    tracker.issues.set("proj-a.1", issue({ id: "proj-a.1", ref: "proj-a.1", title: "A bead", labels: ["type:task"] }));
    expect(await runCommand(["proj-a.1", "--flow", "walk"], deps())).toBe(0);
    expect(out[0]).toBe(`starting proj-a.1 at start in ${worktree}`);
    expect(await loadSession(sessionFile(runs(), "proj-a.1"))).toMatchObject({ issue: "proj-a.1", work: "proj-a.1" });
    out.length = 0;
    expect(await runCommand(["#7", "--flow", "walk"], deps())).toBe(0);
    expect(out[0]).toBe(`starting #7 at start in ${worktree}`);
  });

  it("passes an id containing # to the tracker unchanged", async () => {
    tracker.issues.set("abc#7", issue({ id: "abc#7", ref: "abc#7", title: "A hashed id", labels: ["type:task"] }));
    expect(await runCommand(["abc#7", "--flow", "walk"], deps())).toBe(0);
    expect(err).toEqual([]);
    expect(out[0]).toBe(`starting abc#7 at start in ${worktree}`);
  });

  it("walks the flow end to end: validate, lock, sandbox, run record outside git, exit 0", async () => {
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);

    expect(err).toEqual([]);
    expect(opened).toEqual([{ repoRoot, branch: BRANCH, settings: expect.objectContaining({ baseBranch: "main", idleTimeoutSeconds: 60 }), signal: expect.any(AbortSignal) }]);
    expect(opened[0]?.signal?.aborted).toBe(false);
    expect(out[0]).toBe(`starting #7 at start in ${worktree}`);
    expect(out.at(-1)).toBe("#7: done");
    expect(git.calls.filter((c) => c.includes("session.json") || c.includes("events.jsonl"))).toEqual([]);

    const session = await savedSession();
    expect(session).toMatchObject({
      schemaVersion: 10,
      closed: true,
      flow: "walk",
      issue: "7",
      title: "Cap asset slug length",
      branch: BRANCH,
      specDir: "specs/7-cap-asset-slug-length",
      current: "done",
      previous: "finish",
      work: "7",
      blocked: false,
    });
    expect(session.history.map((h) => [h.step, h.next])).toEqual([
      ["start", "work"],
      ["work", "finish"],
      ["finish", "done"],
    ]);
    expect(session.scopes["7"]?.["finish"]?.output).toMatchObject({ inputs: { a: "c-w1" } });
    expect(sandbox?.requests.map((r) => r.prompt.split("\n")[0])).toEqual([`Do Cap asset slug length in ${worktree} for #7.`]);
    expect(sandbox?.requests[0]?.logPath).toBe(join(root, "logs", "7", "r1-2-7-work-1.log"));

    const { runs: segments, spans } = foldTimeline(await savedEvents());
    expect(segments).toEqual([{ id: "r1", startedAt: expect.any(String), endedAt: expect.any(String), outcome: "done", pid: 4242, host: "box", sha: "abc1234", flow: "walk", spec: "issue", costUnknown: 1 }]);
    expect(spans.map((s) => [s.step, s.scope, s.next])).toEqual([
      ["start", "7", "work"],
      ["work", "7", "finish"],
      ["finish", "7", "done"],
    ]);
    // The lifecycle claimed the issue at the start and closed it on done.
    expect(tracker.claims).toEqual([{ issue: "7", branch: BRANCH }]);
    expect(tracker.issues.get("7")).toMatchObject({ state: "closed", labels: ["type:task", "sous:running"] });
    expect(await lockExists()).toBe(false);
  });

  it("writes nothing to the tracker under lifecycle: steps, from the settings or from the flow", async () => {
    await writeFile(join(root, "sous.yaml"), "engine: ^0.9.0\nlifecycle: steps\n");
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);
    expect(tracker.claims).toEqual([]);
    expect(tracker.issues.get("7")).toMatchObject({ state: "open", labels: ["type:task"] });

    await writeFile(join(root, "sous.yaml"), "engine: ^0.9.0\n");
    const flowFile = join(root, "flows", "walk.yaml");
    await writeFile(flowFile, `lifecycle: steps\n${await readFile(flowFile, "utf8")}`);
    expect(await runCommand(["7", "--flow", "walk", "--restart"], deps())).toBe(0);
    expect(tracker.claims).toEqual([]);
    expect(tracker.issues.get("7")).toMatchObject({ state: "open", labels: ["type:task"] });
  });

  it("prints the run's progress rendered from its events at info, each line stamped with the local time", async () => {
    const raw: string[] = [];
    expect(await runCommand(["7", "--flow", "walk"], deps({ out: (l) => raw.push(l), stamp: () => new Date(2026, 11, 14, 14, 2, 31) }))).toBe(0);

    expect(raw.every((l) => l.startsWith("2026-12-14T14:02:31 "))).toBe(true);
    expect(raw.map(unstamped)).toEqual([
      `starting #7 at start in ${worktree}`,
      "spec: no specs/7-cap-asset-slug-length/spec.md; the issue is the spec",
      "start: start",
      expect.stringMatching(/^start -> work \(\d+ s\)/),
      "work: start",
      expect.stringMatching(/^work -> finish \(\d+ s\)$/),
      "finish: start",
      expect.stringMatching(/^finish -> done \(\d+ s\)/),
      expect.stringMatching(/^done in \d+ s$/),
      "#7: done",
    ]);
  });

  it("prints the iterations at debug and nothing on stdout at quiet, where a blocked run still warns on stderr", async () => {
    expect(await runCommand(["7", "--flow", "walk", "--log", "debug"], deps())).toBe(0);
    expect(out).toContain("work: iteration 1 (claude claude-x)");

    out.length = 0;
    agent = [answer("w1", false, "red"), answer("w2", false, "red"), answer("w3", false, "red")];
    expect(await runCommand(["7", "--flow", "walk", "--log", "quiet", "--restart"], deps())).toBe(1);
    expect(out).toEqual(["restart: removed " + runDir(runs(), "7") + ", the worktree and branch " + BRANCH]);
    expect(err).toEqual([expect.stringMatching(/^blocked in work after \d+ s$/)]);
  });

  it("refuses an unknown level with the usage line before anything runs", async () => {
    expect(await runCommand(["7", "--log", "loud"], deps())).toBe(2);
    expect(err).toEqual([expect.stringContaining('unknown level "loud"')]);
    expect(opened).toEqual([]);
  });

  it("exits 1, mirrors blocked and closes the run as blocked when the agent exhausts its iterations", async () => {
    agent = [answer("w1", false, "red"), answer("w2", false, "red"), answer("w3", false, "red")];

    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(1);

    expect(out.at(-1)).toBe("#7 blocked in work; see the issue comment");
    expect(tracker.issues.get("7")?.labels).toEqual(["type:task", "sous:blocked"]);
    expect(tracker.posted[0]?.body).toContain("Blocked in `work` after 3 iterations.");
    expect(tracker.posted[0]?.body).toContain("`sous run 7`");
    expect((await savedEvents()).at(-1)).toMatchObject({ type: "run.end", outcome: "blocked", kind: "fix" });
    expect(await savedSession()).toMatchObject({ current: "work", blocked: true, blockedKind: "fix" });
    expect(await lockExists()).toBe(false);
  });

  describe("a decision block", () => {
    const WAIT = "entry: start\nsteps:\n  - id: start\n    uses: echo\n    routes:\n      - to: wait\n  - id: wait\n    uses: echo\n    routes:\n      - to: blocked\n        when: \"true\"\n        kind: decision\n      - to: done\n";
    beforeEach(async () => {
      await writeFile(join(root, "flows", "wait.yaml"), WAIT);
    });

    it("exits 0 with the waiting line at info, ends the run blocked as a decision and comments what is awaited and how it resumes", async () => {
      expect(await runCommand(["7", "--flow", "wait"], deps())).toBe(0);

      expect(out).toContainEqual(expect.stringMatching(/^waiting in wait after \d+ s$/));
      expect(out.at(-1)).toBe("#7 waiting in wait; see the issue comment");
      expect(err).toEqual([]);
      expect((await savedEvents()).at(-1)).toMatchObject({ type: "run.end", outcome: "blocked", kind: "decision" });
      expect(await savedSession()).toMatchObject({ current: "wait", blocked: true, blockedKind: "decision" });
      expect(tracker.issues.get("7")?.labels).toEqual(["type:task", "sous:blocked"]);
      expect(tracker.posted).toEqual([
        {
          issue: "7",
          body: ["Waiting in `wait`: echo", "", `Worktree kept at \`${worktree}\` on \`${BRANCH}\`.`, "`sous watch` re-checks it every 10 minutes; set `sous:ready` or run `sous run 7` to re-enter it now."].join("\n"),
        },
      ]);
    });

    it("posts no second comment when a re-entry blocks again with the same kind and text, and still sets the blocked label", async () => {
      expect(await runCommand(["7", "--flow", "wait"], deps())).toBe(0);
      expect(await runCommand(["7", "--flow", "wait"], deps({ newId: () => "r2" }))).toBe(0);

      expect(tracker.posted).toHaveLength(1);
      expect(tracker.issues.get("7")?.labels).toEqual(["type:task", "sous:blocked"]);
      expect((await savedSession()).lastBlock).toEqual({ kind: "decision", comment: tracker.posted[0]?.body });
    });

    it("names the pushed branch and the configured interval, and says how to resume when the daemon does not re-check", async () => {
      await writeFile(join(root, "sous.yaml"), `${await readFile(join(root, "sous.yaml"), "utf8")}remote: origin\nrecheckMinutes: 0\n`);
      expect(await runCommand(["7", "--flow", "wait"], deps())).toBe(0);

      expect(tracker.posted[0]?.body).toBe(["Waiting in `wait`: echo", "", `Branch pushed to \`origin/${BRANCH}\`.`, "Set `sous:ready` or run `sous run 7` to re-enter it now."].join("\n"));
    });
  });

  describe("with a remote", () => {
    const red = () => [answer("w1", false, "red"), answer("w2", false, "red"), answer("w3", false, "red")];
    const remoteCalls = () => git.calls.filter((c) => /^(push|fastForward|remoteHead)\(/.test(c));
    /** Blocks the run in `work`, pushing the branch, then forgets the calls so the re-entry's are the ones read. */
    const blockFirst = async () => {
      agent = red();
      expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(1);
      git.calls.length = 0;
      tracker.posted.length = 0;
      agent = [answer("w4")];
    };
    const segment = async (runId: string): Promise<Event[]> => (await savedEvents()).filter((e) => ("runId" in e && e.runId === runId) || ("spanId" in e && e.spanId.startsWith(`${runId}-`)));

    beforeEach(async () => {
      await writeFile(join(root, "sous.yaml"), `${await readFile(join(root, "sous.yaml"), "utf8")}remote: origin\n`);
    });

    it("pushes the branch once on the way into blocked, before the comment, which names the remote branch", async () => {
      agent = red();
      expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(1);

      expect(remoteCalls()).toEqual([`push(${worktree}, ${BRANCH}, origin)`]);
      expect(git.pushed).toEqual([{ remote: "origin", branch: BRANCH, sha: "sha0" }]);
      expect(tracker.posted).toHaveLength(1);
      expect(tracker.posted[0]?.body).toContain(`Branch pushed to \`origin/${BRANCH}\``);
      const events = await savedEvents();
      expect(events.filter((e) => e.type === "branch.push")).toEqual([{ type: "branch.push", at: expect.any(String), runId: "r1", remote: "origin", branch: BRANCH, sha: "sha0" }]);
      expect(events.at(-1)).toMatchObject({ type: "run.end", outcome: "blocked" });
      expect(out).toContain(`pushed ${BRANCH} to origin`);
    });

    it("pushes under lifecycle: steps too, where nothing is commented", async () => {
      await writeFile(join(root, "sous.yaml"), `${await readFile(join(root, "sous.yaml"), "utf8")}lifecycle: steps\n`);
      agent = red();
      expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(1);
      expect(remoteCalls()).toEqual([`push(${worktree}, ${BRANCH}, origin)`]);
      expect(tracker.posted).toEqual([]);
    });

    it("keeps a run whose push failed blocked, with the push error in the comment and the event", async () => {
      git.state.pushError = "! [rejected] fetch first";
      agent = red();
      expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(1);

      expect(await savedSession()).toMatchObject({ current: "work", blocked: true });
      expect(tracker.issues.get("7")?.labels).toEqual(["type:task", "sous:blocked"]);
      expect(tracker.posted[0]?.body).toContain("Pushing the branch to `origin` failed");
      expect(tracker.posted[0]?.body).toContain("! [rejected] fetch first");
      expect(tracker.posted[0]?.body).not.toContain("Branch pushed to");
      expect((await savedEvents()).find((e) => e.type === "branch.push")).toMatchObject({ remote: "origin", branch: BRANCH, error: "! [rejected] fetch first" });
      expect(err).toContain(`could not push ${BRANCH} to origin: ! [rejected] fetch first`);
    });

    it("fast-forwards a re-entry from the remote before the first visit and goes on from there", async () => {
      await blockFirst();
      git.state.remoteHeads[BRANCH] = "remote1";
      git.state.remoteAhead = true;

      expect(await runCommand(["7", "--flow", "walk"], deps({ newId: () => "r2" }))).toBe(0);

      expect(remoteCalls()).toEqual([`remoteHead(${worktree}, ${BRANCH}, origin)`, `fastForward(${worktree}, ${BRANCH}, origin)`]);
      const events = await segment("r2");
      expect(events.map((e) => e.type).slice(0, 3)).toEqual(["run.start", "branch.sync", "span.open"]);
      expect(events[1]).toMatchObject({ remote: "origin", branch: BRANCH, outcome: "fast-forwarded", heads: { local: "sha0", remote: "remote1" } });
      expect(out).toContain(`fast-forwarded ${BRANCH} from origin`);
      expect((await savedSession()).current).toBe("done");
    });

    it.each([
      ["level", { [BRANCH]: "sha0" }],
      ["missing", {}],
    ] as const)("changes nothing and goes on when the remote branch is %s", async (outcome, remoteHeads) => {
      await blockFirst();
      git.state.remoteHeads = { ...remoteHeads };

      expect(await runCommand(["7", "--flow", "walk"], deps({ newId: () => "r2" }))).toBe(0);

      expect((await segment("r2")).find((e) => e.type === "branch.sync")).toMatchObject({ outcome });
      expect(remoteCalls()).toEqual(outcome === "missing" ? [`remoteHead(${worktree}, ${BRANCH}, origin)`] : [`remoteHead(${worktree}, ${BRANCH}, origin)`, `fastForward(${worktree}, ${BRANCH}, origin)`]);
      expect((await savedSession()).current).toBe("done");
    });

    it("ends a re-entry whose branch diverged blocked, without a visit, naming both heads in the comment", async () => {
      await blockFirst();
      git.state.remoteHeads[BRANCH] = "remote1";
      git.state.diverged = true;

      expect(await runCommand(["7", "--flow", "walk"], deps({ newId: () => "r2" }))).toBe(1);

      const events = await segment("r2");
      expect(events.map((e) => e.type)).toEqual(["run.start", "branch.sync", "run.end"]);
      expect(events[1]).toMatchObject({ outcome: "diverged", heads: { local: "sha0", remote: "remote1" } });
      expect(events[2]).toMatchObject({ outcome: "blocked" });
      expect(sandbox?.requests).toEqual([]);
      expect(remoteCalls()).not.toContain(`push(${worktree}, ${BRANCH}, origin)`);
      expect(await savedSession()).toMatchObject({ current: "work", blocked: true });
      expect(tracker.issues.get("7")?.labels).toEqual(["type:task", "sous:blocked"]);
      expect(tracker.posted).toHaveLength(1);
      expect(tracker.posted[0]?.body).toContain(`\`${BRANCH}\` diverged from \`origin/${BRANCH}\``);
      expect(tracker.posted[0]?.body).toContain("`sha0`");
      expect(tracker.posted[0]?.body).toContain("`remote1`");
      expect(err).toContain(`${BRANCH} diverged from origin: local sha0, remote remote1`);
    });

    it("neither pushes nor fetches on a first start or on the rerun of a crashed run", async () => {
      expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);
      expect(remoteCalls()).toEqual([]);

      agent = [new Error("agent exploded")];
      await expect(runCommand(["7", "--flow", "walk", "--restart"], deps())).rejects.toThrow("agent exploded");
      agent = [answer("w2")];
      expect(await runCommand(["7", "--flow", "walk"], deps({ newId: () => "r2" }))).toBe(0);
      expect(remoteCalls()).toEqual([]);
      expect((await savedEvents()).some((e) => e.type === "branch.push" || e.type === "branch.sync")).toBe(false);
    });
  });

  it("resumes an existing session at its current step, resolving the work item for ctx, and refuses another flow", async () => {
    let resumed = setWork(createSession({ flow: "walk", issue: "7", title: "t", branch: BRANCH, specDir: "specs/7-x", entry: "finish" }), "14");
    resumed = recordVisit(resumed, "work", { ok: true, log: "", output: { ok: true }, commits: ["w0"], session: "w0" });
    await saveSession(sessionFile(runs(), "7"), { ...resumed, previous: "work" });
    tracker.issues.set("14", issue({ id: "14", title: "Work 14" }));

    expect(await runCommand(["7", "--flow", "walk"], deps({ newId: () => "r2" }))).toBe(0);
    expect(out[0]).toBe(`resuming #7 at finish in ${worktree}`);
    expect(opened[0]?.branch).toBe(BRANCH);
    const session = await savedSession();
    expect(session.history.map((h) => h.step)).toEqual(["finish"]);
    expect(session.scopes["14"]?.["finish"]?.output).toMatchObject({ inputs: { a: "w0" }, work: { id: "14", ref: "#14", title: "Work 14" }, previous: "work" });
    expect(foldTimeline(await savedEvents()).runs[0]).toMatchObject({ id: "r2", outcome: "done", resumedFrom: { step: "finish", iteration: 0 } });

    await saveSession(sessionFile(runs(), "7"), createSession({ flow: "other", issue: "7", title: "t", branch: "x", specDir: "s", entry: "start" }));
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(1);
    expect(err).toEqual(['sous run: #7 was started with flow "other"; run `sous run 7 --flow other` or pass --restart']);
  });

  it("refuses a run record of another schema version in one sentence, the validator list at debug, without claiming the issue", async () => {
    const file = sessionFile(runs(), "7");
    await mkdir(runDir(runs(), "7"), { recursive: true });
    await writeFile(file, JSON.stringify({ ...createSession({ flow: "walk", issue: "7", title: "t", branch: BRANCH, specDir: "s", entry: "start" }), schemaVersion: 9 }));
    expect(await runCommand(["7", "--flow", "walk", "--log", "debug"], deps())).toBe(1);
    expect(err).toEqual([`sous run: ${file}: this run record has schema version 9 and this engine reads version 10; start the run over with --restart`]);
    expect(out).toContain(`${file}: /schemaVersion must be equal to constant`);
    expect(tracker.claims).toEqual([]);
    expect(opened).toEqual([]);
    expect(await lockExists()).toBe(false);
  });

  it("refuses a current-version run record that fails the schema with its first problem, the list only at debug", async () => {
    const file = sessionFile(runs(), "7");
    await mkdir(runDir(runs(), "7"), { recursive: true });
    const old = createSession({ flow: "walk", issue: "7", title: "t", branch: BRANCH, specDir: "s", entry: "start" });
    await writeFile(file, JSON.stringify({ ...old, scopes: { "7": { "hello-world": { visits: 1, ok: true, log: "", commits: [] } } } }));
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(1);
    expect(err).toEqual([`sous run: ${file}: this run record does not fit this engine: step hello-world of scope 7 lacks costUnknown; start the run over with --restart`]);
    expect(out.some((l) => l.includes("must have required property"))).toBe(false);
    expect(tracker.claims).toEqual([]);
  });

  it("reports a finished session without opening a sandbox", async () => {
    await saveSession(sessionFile(runs(), "7"), { ...createSession({ flow: "walk", issue: "7", title: "t", branch: "b", specDir: "s", entry: "done" }), closed: true });
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);
    expect(out).toEqual(["#7 is already done (pass --restart to run it again)"]);
    expect(opened).toEqual([]);
    expect(tracker.issues.get("7")?.state).toBe("open");
  });

  it("retries the issue close of a finished run on the next invocation when the close failed, and only until it succeeds", async () => {
    const close = tracker.close.bind(tracker);
    let closes = 0;
    tracker.close = async (id, text) => {
      closes++;
      if (closes === 1) throw new Error("gh: 502 Bad Gateway");
      await close(id, text);
    };

    await expect(runCommand(["7", "--flow", "walk"], deps())).rejects.toThrow("gh: 502 Bad Gateway");
    expect(await savedSession()).toMatchObject({ current: "done", closed: false });
    expect((await savedEvents()).at(-1)).toMatchObject({ type: "run.end", outcome: "crashed", error: "gh: 502 Bad Gateway" });
    expect(tracker.issues.get("7")?.state).toBe("open");
    expect(await lockExists()).toBe(false);

    out.length = 0;
    expect(await runCommand(["7", "--flow", "walk"], deps({ newId: () => "r2" }))).toBe(0);
    expect(out).toEqual(["#7: closed the issue the finished run had left open", "#7 is already done (pass --restart to run it again)"]);
    // No sandbox beyond the first run's: the retry is the tracker call alone.
    expect(opened).toHaveLength(1);
    expect(tracker.issues.get("7")?.state).toBe("closed");
    expect(await savedSession()).toMatchObject({ current: "done", closed: true });

    out.length = 0;
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);
    expect(out).toEqual(["#7 is already done (pass --restart to run it again)"]);
    expect(closes).toBe(2);
  });

  it("closes the segment as crashed when the run throws, keeping the session where it was", async () => {
    agent = [new Error("agent exploded")];

    await expect(runCommand(["7", "--flow", "walk"], deps())).rejects.toThrow("agent exploded");

    expect((await savedEvents()).at(-1)).toMatchObject({ type: "run.end", runId: "r1", outcome: "crashed", error: "agent exploded" });
    expect((await savedSession()).current).toBe("work");
    expect(await lockExists()).toBe(false);
  });

  /** An `onSignal` dep that hands the installed handler to the test. */
  const signalTrap = () => {
    const trap: { handler?: SignalHandler; uninstalled: boolean; fire: (signal: StopSignal) => Promise<void> } = {
      uninstalled: false,
      fire: (signal) => trap.handler?.(signal) ?? Promise.reject(new Error("no handler installed")),
    };
    const onSignal = (handler: SignalHandler) => {
      trap.handler = handler;
      return () => {
        trap.uninstalled = true;
      };
    };
    return { trap, onSignal };
  };

  it("records an interrupted run, releases the lock and exits 130 when SIGINT arrives", async () => {
    const { trap, onSignal } = signalTrap();
    agent = [
      async () => {
        await trap.fire("SIGINT");
        throw new Error("process exited");
      },
    ] as unknown as AgentScript[];

    expect(await runCommand(["7", "--flow", "walk"], deps({ onSignal }))).toBe(130);

    const events = await savedEvents();
    expect(events.map((e) => e.type).slice(0, 2)).toEqual(["run.start", "span.open"]);
    expect(events.filter((e) => e.type === "run.end")).toEqual([expect.objectContaining({ runId: "r1", outcome: "interrupted" })]);
    expect(trap.uninstalled).toBe(true);
    expect(await lockExists()).toBe(false);
  });

  it("lets the interrupt own the segment's end when the run loop sees the agent the signal killed", async () => {
    // The agent dies with the signal but the fake ignores the abort, so the
    // executor walks on to done; the signal must still win: no `done` or
    // `crashed` recorded, and the signal's exit code.
    const { trap, onSignal } = signalTrap();
    let handled: Promise<void> | undefined;
    agent = [
      () => {
        handled = trap.fire("SIGTERM");
        throw new AgentProcessError("claude exited with code 143", { exitCode: 143 });
      },
      answer("w1"),
    ] as unknown as AgentScript[];

    expect(await runCommand(["7", "--flow", "walk"], deps({ onSignal }))).toBe(143);
    await handled;

    const ends = (await savedEvents()).filter((e) => e.type === "run.end");
    expect(ends).toEqual([expect.objectContaining({ outcome: "interrupted" })]);
    expect(await lockExists()).toBe(false);
  });

  it("terminates the agent call in flight: no failed iteration, the budget kept, run.end interrupted, the lock released", async () => {
    const { trap, onSignal } = signalTrap();
    let handled: Promise<void> | undefined;
    agent = [
      untilAborted(() => {
        handled = trap.fire("SIGTERM");
      }),
      answer("w1"),
    ];

    expect(await runCommand(["7", "--flow", "walk"], deps({ onSignal }))).toBe(143);
    await handled;

    expect(opened[0]?.signal?.aborted).toBe(true);
    expect(sandbox?.abortedCalls).toBe(1);
    // The run ended at the abort: no retry, no second call.
    expect(sandbox?.requests).toHaveLength(1);
    // The aborted call is no iteration: announced, never ended, no eval, no output.
    const events = await savedEvents();
    const work = events.filter((e) => e.type !== "run.start" && e.type !== "run.end").slice(-2);
    expect(work).toEqual([expect.objectContaining({ type: "span.open", step: "work" }), expect.objectContaining({ type: "iteration.agent.start", n: 1 })]);
    expect(events.at(-1)).toMatchObject({ type: "run.end", runId: "r1", outcome: "interrupted" });
    expect(events.filter((e) => e.type === "run.end")).toHaveLength(1);
    const session = await savedSession();
    expect(session.current).toBe("work");
    expect(session.iterations["work"] ?? 0).toBe(0);
    expect(await lockExists()).toBe(false);
  });

  it("opens no segment when the signal arrives before the sandbox is open, and still releases the lock", async () => {
    const { trap, onSignal } = signalTrap();
    const interrupted: OpenSandbox = async (options) => {
      await trap.fire("SIGINT");
      return openSandbox(options);
    };

    expect(await runCommand(["7", "--flow", "walk"], deps({ onSignal, openSandbox: interrupted }))).toBe(130);

    expect(await savedEvents()).toEqual([]);
    expect(await lockExists()).toBe(false);
  });

  it("drops the lock and stops the agent from a synchronous exit listener for as long as the lock is held", async () => {
    let onExitListener: (() => void) | undefined;
    let removed = false;
    const onExit = (listener: () => void) => {
      onExitListener = listener;
      return () => {
        removed = true;
      };
    };
    const probing: OpenSandbox = async (options) => {
      expect(await lockExists()).toBe(true);
      expect(options.signal?.aborted).toBe(false);
      onExitListener?.();
      // The process is on its way out: the lock is gone and the agent is stopped.
      expect(await lockExists()).toBe(false);
      expect(options.signal?.aborted).toBe(true);
      throw new Error("exiting");
    };

    await expect(runCommand(["7", "--flow", "walk"], deps({ onExit, openSandbox: probing }))).rejects.toThrow("exiting");
    expect(removed).toBe(true);
  });

  it("removes the exit listener after a normal run without aborting the sandbox", async () => {
    let removed = false;
    const onExit = () => () => {
      removed = true;
    };

    expect(await runCommand(["7", "--flow", "walk"], deps({ onExit }))).toBe(0);
    expect(removed).toBe(true);
    expect(opened[0]?.signal?.aborted).toBe(false);
  });

  it("uses the spec folder already planned on the checkout and reads the spec from the worktree; the branch follows the settings template", async () => {
    await mkdir(join(repoRoot, "specs", "7-planned-slug"), { recursive: true });
    await writeFile(join(repoRoot, "specs", "7-planned-slug", "spec.md"), "# Planned\n");
    await mkdir(join(worktree, "specs", "7-planned-slug"), { recursive: true });
    await writeFile(join(worktree, "specs", "7-planned-slug", "spec.md"), "# Planned\n");
    await runCommand(["7", "--flow", "walk"], deps());
    expect((await savedSession()).specDir).toBe("specs/7-planned-slug");
    expect(opened[0]?.branch).toBe(BRANCH);
    expect(out).toContain("spec: specs/7-planned-slug/spec.md");
    expect((await savedEvents())[0]).toMatchObject({ type: "run.start", spec: "file" });
  });

  it("finds a spec folder that exists only on the branch", async () => {
    await mkdir(join(worktree, "specs", "7-on-branch"), { recursive: true });
    await writeFile(join(worktree, "specs", "7-on-branch", "spec.md"), "# On the branch\n");
    await runCommand(["7", "--flow", "walk"], deps());
    expect((await savedSession()).specDir).toBe("specs/7-on-branch");
    expect(out).toContain("spec: specs/7-on-branch/spec.md");
    expect((await savedEvents())[0]).toMatchObject({ type: "run.start", spec: "file" });
  });

  it("does not read a spec the checkout has but the branch does not carry", async () => {
    await mkdir(join(repoRoot, "specs", "7-planned-slug"), { recursive: true });
    await writeFile(join(repoRoot, "specs", "7-planned-slug", "spec.md"), "# Planned\n");
    await runCommand(["7", "--flow", "walk"], deps());
    expect((await savedSession()).specDir).toBe("specs/7-planned-slug");
    expect(out).toContain("spec: no specs/7-planned-slug/spec.md; the issue is the spec");
    expect((await savedEvents())[0]).toMatchObject({ type: "run.start", spec: "issue" });
  });

  it("is the issue's own spec when planning wrote none, and says so", async () => {
    await runCommand(["7", "--flow", "walk"], deps());
    expect(out).toContain("spec: no specs/7-cap-asset-slug-length/spec.md; the issue is the spec");
    expect((await savedEvents())[0]).toMatchObject({ type: "run.start", spec: "issue" });
  });

  it("validates the project first and exits 2 on errors, before taking the lock", async () => {
    await writeFile(join(root, "flows", "broken.yaml"), "entry: nowhere\nsteps:\n  - id: a\n    uses: void\n    routes:\n      - to: done\n");
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(2);
    expect(err[0]).toBe('flows/broken.yaml: entry: entry "nowhere" names no step id');
    expect(err.at(-1)).toBe("sous run: 1 validation error(s)");
    expect(opened).toEqual([]);
    expect(await lockExists()).toBe(false);
  });

  /** The project's sous.yaml with its `engine:` line replaced by `line`, or dropped for "". */
  const withEngine = async (line: string): Promise<void> => {
    const file = join(root, "sous.yaml");
    await writeFile(file, (await readFile(file, "utf8")).replace(/^engine:.*\n/m, line));
  };

  it("refuses a repository whose engine: range this engine does not satisfy with exit 2, before taking the lock", async () => {
    await withEngine("engine: ^0.8.0\n");
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(2);
    expect(err).toEqual([`sous run: engine 0.9.1 does not satisfy engine: ^0.8.0 of ${repoRoot}; run it with an engine in that range or widen the range`]);
    expect(opened).toEqual([]);
    expect(await lockExists()).toBe(false);
  });

  it("refuses a repository without engine: with exit 2, before taking the lock, naming the key and the line to add", async () => {
    await withEngine("");
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(2);
    expect(err).toEqual([`sous run: ${repoRoot} states no engine: range in sous.yaml; add engine: ^0.9.1`]);
    expect(opened).toEqual([]);
    expect(await lockExists()).toBe(false);
  });

  it("refuses an engine: that is no semver range with exit 2, naming the value, before taking the lock", async () => {
    await withEngine("engine: nonsense\n");
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(2);
    expect(err).toEqual(['sous run: engine: "nonsense" is not a semver range']);
    expect(await lockExists()).toBe(false);
  });

  it("refuses by its range a repository written for a newer engine, before settings keys this engine does not know fail validation", async () => {
    await withEngine("engine: ^0.10.0\nfromTheFuture: true\n");
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(2);
    expect(err).toEqual([`sous run: engine 0.9.1 does not satisfy engine: ^0.10.0 of ${repoRoot}; run it with an engine in that range or widen the range`]);
    expect(await lockExists()).toBe(false);
  });

  it("runs a repository whose engine: range this engine satisfies, recording the engine in the session", async () => {
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);
    expect((await savedSession()).engine).toBe("0.9.1");
    await withEngine("engine: ^0.9.0\n");
    expect(await runCommand(["7", "--flow", "walk", "--restart"], deps({ engineVersion: "0.9.4" }))).toBe(0);
    expect((await savedSession()).engine).toBe("0.9.4");
  });

  it("refuses an issue without one of the flow's allowedLabels with exit 2, before opening a sandbox", async () => {
    const flowFile = join(root, "flows", "walk.yaml");
    await writeFile(flowFile, `allowedLabels: [type:feature]\n${await readFile(flowFile, "utf8")}`);

    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(2);
    expect(err).toEqual(['sous run: #7 has none of the labels flow "walk" accepts (type:feature); label the issue or run another flow']);
    expect(opened).toEqual([]);
    expect(await lockExists()).toBe(false);

    await writeFile(flowFile, (await readFile(flowFile, "utf8")).replace("[type:feature]", "[type:feature, type:task]"));
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);
  });

  describe("without --flow, the issue's labels pick the flow", () => {
    const declare = async (name: string, labels: string) => {
      const walk = await readFile(join(root, "flows", "walk.yaml"), "utf8");
      await writeFile(join(root, "flows", `${name}.yaml`), `allowedLabels: [${labels}]\n${walk}`);
    };

    it("starts the one flow declaring the issue's kind; the run record names it", async () => {
      await declare("task", "type:task, type:bug");
      await declare("feature", "type:feature");
      expect(await runCommand(["7"], deps())).toBe(0);
      expect(err).toEqual([]);
      expect((await savedSession()).flow).toBe("task");
      expect((await savedEvents())[0]).toMatchObject({ type: "run.start", flow: "task" });
    });

    it("resolves to and loads a flow kept in a .yml file, named or not", async () => {
      const walk = await readFile(join(root, "flows", "walk.yaml"), "utf8");
      await writeFile(join(root, "flows", "hop.yml"), `allowedLabels: [type:task]\n${walk}`);
      expect(await runCommand(["7"], deps())).toBe(0);
      expect((await savedSession()).flow).toBe("hop");
      expect(await runCommand(["7", "--flow", "hop"], deps())).toBe(0);
      expect(err).toEqual([]);
    });

    it("exits 2 naming the labels when no flow accepts them, never picking a flow without allowedLabels", async () => {
      await declare("feature", "type:feature");
      tracker.issues.set("8", issue({ id: "8", labels: ["sous:ready"] }));
      expect(await runCommand(["8"], deps())).toBe(2);
      expect(err).toEqual(["sous run: #8: no flow accepts its labels (sous:ready); give it the type:* label of one flow's allowedLabels"]);
      expect(opened).toEqual([]);
      expect(await lockExists("8")).toBe(false);
    });

    it("exits 2 naming both flows when the issue carries two kinds", async () => {
      await declare("task", "type:task");
      await declare("feature", "type:feature");
      tracker.issues.set("8", issue({ id: "8", labels: ["type:task", "type:feature"] }));
      expect(await runCommand(["8"], deps())).toBe(2);
      expect(err).toEqual(["sous run: #8: flows feature, task all accept it: the issue carries labels of several flows (type:task, type:feature); keep one"]);
      expect(opened).toEqual([]);
    });

    it("exits 2 naming both flows when they declare the issue's one kind", async () => {
      await declare("task", "type:task");
      await declare("chore", "type:task");
      expect(await runCommand(["7"], deps())).toBe(2);
      expect(err).toEqual(["sous run: #7: flows chore, task all accept it: several flows declare type:task in allowedLabels; keep it in one"]);
      expect(opened).toEqual([]);
    });
  });

  it("runs a flow without allowedLabels only when --flow names it", async () => {
    expect(await runCommand(["7"], deps())).toBe(2);
    expect(err[0]).toMatch(/^sous run: #7: no flow accepts its labels \(type:task\)/);
    expect(await runCommand(["7", "--flow", "walk"], deps())).toBe(0);
    expect((await savedSession()).flow).toBe("walk");
  });

  it("rejects the old positional form with the new one and starts nothing", async () => {
    expect(await runCommand(["walk", "7"], deps())).toBe(2);
    expect(err).toEqual(["sous run: the flow is an option now: sous run 7 --flow walk\nusage: sous run <issue | name#issue> [--flow <name>] [--restart] [--log <level>]"]);
    expect(opened).toEqual([]);
    expect(await loadSession(sessionFile(runs(), "7"))).toBeUndefined();
    expect(await lockExists()).toBe(false);
  });

  it("refuses an unknown flow and bad arguments with exit 2", async () => {
    expect(await runCommand(["7", "--flow", "nope"], deps())).toBe(2);
    expect(err[0]).toBe('sous run: unknown flow "nope" (known: walk)');
    expect(await runCommand([], deps())).toBe(2);
    expect(opened).toEqual([]);
  });

  it("refuses while another run holds the issue's lock and reports a stale one", async () => {
    await mkdir(locksDir(root), { recursive: true });
    await writeFile(lockPath(root, "7"), '{"pid":99,"issue":"7"}\n');

    expect(await runCommand(["7", "--flow", "walk"], deps({ isAlive: () => true }))).toBe(1);
    expect(err).toEqual([`sous run: another sous run holds ${lockPath(root, "7")} (pid 99, issue 7)`]);

    expect(await runCommand(["#7", "--flow", "walk"], deps({ isAlive: () => false }))).toBe(1);
    expect(err[1]).toBe(`sous run: stale lock ${lockPath(root, "7")}: pid 99 (issue 7) is not running; remove the file and retry`);
    expect(opened).toEqual([]);
    expect(await lockExists()).toBe(true);
  });

  it("runs beside a live run on another issue and leaves that run's lock alone", async () => {
    await mkdir(locksDir(root), { recursive: true });
    await writeFile(lockPath(root, "3"), '{"pid":99,"issue":"3"}\n');

    expect(await runCommand(["7", "--flow", "walk"], deps({ isAlive: () => true }))).toBe(0);
    expect(err).toEqual([]);
    expect(await lockExists()).toBe(false);
    expect(await lockExists("3")).toBe(true);
  });

  describe("with a short id the tracker resolves to a prefixed one", () => {
    const FULL = "proj-abc.1";
    beforeEach(() => {
      tracker = shortIds(tracker, "proj-");
      tracker.issues.set(FULL, issue({ id: FULL, ref: FULL, title: "A bead", labels: ["type:task"] }));
    });

    it("takes the lock under the resolved id, naming it as the lock's issue", async () => {
      let held: { full?: string; short: boolean } | undefined;
      const probing: OpenSandbox = async (options) => {
        held = { full: await readFile(lockPath(root, FULL), "utf8"), short: await lockExists("abc.1") };
        return openSandbox(options);
      };
      expect(await runCommand(["abc.1", "--flow", "walk"], deps({ openSandbox: probing }))).toBe(0);
      expect(held).toEqual({ full: '{"pid":4242,"issue":"proj-abc.1"}\n', short: false });
      expect(await lockExists(FULL)).toBe(false);
    });

    it("shows in sous status as one running row under the resolved id, with its step, branch and worktree, found by the short id too", async () => {
      const lookup = async (): Promise<Lookup> => ({
        repos: [{ name: "web", shared: false, location: { type: "local", at: "issues" }, root, repoRoot, tracker }],
        listed: false,
        unrunnable: [],
      });
      const status = async (args: string[]) => {
        const lines: string[] = [];
        const code = await statusCommand(args, { root, out: (l) => lines.push(l), err: (l) => lines.push(l), lookup, isAlive: (pid) => pid === 4242, probe: async () => false, engineVersion: "0.9.1" });
        return { code, text: lines.join("\n") };
      };
      let seen: { rows: unknown; single: { code: number; text: string } } | undefined;
      agent = [
        (async () => {
          const overview = JSON.parse((await status(["--json"])).text) as { entries: { runs: unknown }[] };
          seen = { rows: overview.entries[0]?.runs, single: await status(["abc.1"]) };
          return answer("w1");
        }) as unknown as AgentScript,
      ];
      // The overview reads the tracker block; the run itself takes the injected tracker.
      await writeFile(join(root, "sous.yaml"), `${await readFile(join(root, "sous.yaml"), "utf8")}tracker: { type: local, dir: issues, shared: false, labels: sous }\n`);
      expect(await runCommand(["abc.1", "--flow", "walk"], deps())).toBe(0);
      const branch = (await loadSession(sessionFile(runs(), FULL)))?.branch;
      expect(seen?.rows).toEqual([
        { issue: FULL, title: "A bead", state: "running", step: "work", since: expect.any(String), branch, worktree: worktreePathFor(repoRoot, branch!) },
      ]);
      expect(seen?.single.code).toBe(0);
      expect(seen?.single.text).toContain("issue        proj-abc.1\n");
    });

    it("is seen by sous watch as holding the issue's lock: the daemon neither starts the issue nor removes the lock", async () => {
      // Still ready until the run claims it: the window in which the daemon lists the issue as one to start.
      tracker.issues.set(FULL, { ...tracker.issues.get(FULL)!, labels: ["type:task", "sous:ready"] });
      await writeFile(join(root, "sous.yaml"), `${await readFile(join(root, "sous.yaml"), "utf8")}tracker: { type: local, dir: issues, shared: false, labels: sous }\n`);
      const said: string[] = [];
      const log = fakeLogger();
      const started: string[][] = [];
      let lockKept = false;
      const watching: OpenSandbox = async (options) => {
        const watcher = createWatcher({
          root,
          repos: [{ name: "web", root, repoRoot, tracker, shared: false, location: { type: "local", at: join(root, "issues") } }],
          listed: false,
          engine: ["/usr/bin/node", "/engine/cli.js"],
          engineVersion: "0.9.1",
          spawn: (_command, args) => (started.push([...args]), { pid: 1, exited: new Promise(() => undefined), kill: () => undefined }),
          isAlive: (pid) => pid === 4242,
          out: (l) => said.push(l),
          err: (l) => said.push(l),
          log,
        });
        await watcher.pass();
        lockKept = await lockExists(FULL);
        return openSandbox(options);
      };
      expect(await runCommand(["abc.1", "--flow", "walk"], deps({ openSandbox: watching }))).toBe(0);
      expect(started).toEqual([]);
      expect(said).toEqual([]);
      expect(log.all).toEqual([["info", `${FULL} skipped: a run holds its lock (pid 4242)`], ["debug", expect.stringMatching(/: started nothing$/)]]);
      expect(lockKept).toBe(true);
    });

    for (const [first, second] of [
      ["abc.1", FULL],
      [FULL, "abc.1"],
    ] as const) {
      it(`refuses \`sous run ${second}\` as a running issue while \`sous run ${first}\` holds the lock`, async () => {
        let refused: { code: number; err: string[]; opened: number } | undefined;
        const contending: OpenSandbox = async (options) => {
          const secondErr: string[] = [];
          const before = opened.length;
          const code = await runCommand([second, "--flow", "walk"], deps({ isAlive: () => true, err: (l) => secondErr.push(l) }));
          refused = { code, err: secondErr, opened: opened.length - before };
          return openSandbox(options);
        };
        expect(await runCommand([first, "--flow", "walk"], deps({ openSandbox: contending }))).toBe(0);
        expect(refused).toEqual({ code: 1, err: [`sous run: another sous run holds ${lockPath(root, FULL)} (pid 4242, issue ${FULL})`], opened: 0 });
      });
    }
  });

  it("takes no lock when the tracker does not know the issue", async () => {
    await expect(runCommand(["999", "--flow", "walk"], deps())).rejects.toThrow("fakeTracker: no issue 999");
    expect(await lockExists("999")).toBe(false);
    expect(opened).toEqual([]);
  });

  it("--restart asks first, then removes the run folder, worktree and branch before running", async () => {
    git.existing.add(BRANCH);
    await saveSession(sessionFile(runs(), "7"), createSession({ flow: "walk", issue: "7", title: "t", branch: BRANCH, specDir: "s", entry: "finish" }));
    await createFileEventLog(eventsFile(runs(), "7")).append({ type: "run.end", at: "t", runId: "r0", outcome: "crashed" });
    confirmed = false;
    expect(await runCommand(["7", "--flow", "walk", "--restart"], deps())).toBe(1);
    expect(err).toEqual(["sous run: restart cancelled"]);
    // Only the lookup of where the branch is checked out, to name the worktree in the question.
    expect(git.calls).toEqual([`worktreeOf(${repoRoot}, ${BRANCH})`]);
    expect((await savedSession()).current).toBe("finish");

    confirmed = true;
    git.calls.length = 0;
    expect(await runCommand(["7", "--flow", "walk", "--restart"], deps())).toBe(0);
    expect(git.calls.slice(0, 4)).toEqual([
      `worktreeOf(${repoRoot}, ${BRANCH})`,
      `removeWorktree(${repoRoot}, ${worktreePathFor(repoRoot, BRANCH)})`,
      `branchExists(${repoRoot}, ${BRANCH})`,
      `deleteBranch(${repoRoot}, ${BRANCH}, true)`,
    ]);
    expect(out[0]).toBe(`restart: removed ${runDir(runs(), "7")}, the worktree and branch ${BRANCH}`);
    expect(out[1]).toBe(`starting #7 at start in ${worktree}`);
    expect(out.at(-1)).toBe("#7: done");
    expect((await savedEvents())[0]).toMatchObject({ type: "run.start", runId: "r1" });
    expect((await savedSession()).history[0]?.step).toBe("start");
  });

  it("--restart with nothing recorded yet behaves like a first run", async () => {
    expect(await runCommand(["7", "--flow", "walk", "--restart"], deps())).toBe(0);
    expect((await savedSession()).current).toBe("done");
  });
});

describe("onProcessSignal", () => {
  const SIGNALS = ["SIGINT", "SIGTERM"] as const;
  let uninstall: (() => void) | undefined;
  afterEach(() => {
    uninstall?.();
    uninstall = undefined;
  });

  /** Like Node's own delivery: the signal name is the listener's argument. */
  const deliver = (signal: StopSignal) => process.emit(signal, signal);

  it("runs the handler, then exits with 130/143; the uninstaller takes both listeners off", async () => {
    const exits: number[] = [];
    let release!: () => void;
    const handled: StopSignal[] = [];
    const listenersBefore = SIGNALS.map((s) => process.listeners(s).length);
    uninstall = onProcessSignal(
      (signal) => {
        handled.push(signal);
        return new Promise<void>((resolve) => (release = resolve));
      },
      { exit: (code) => exits.push(code) },
    );
    for (const [i, signal] of SIGNALS.entries()) expect(process.listeners(signal)).toHaveLength((listenersBefore[i] ?? 0) + 1);

    deliver("SIGTERM");
    await new Promise((r) => setTimeout(r, 5));
    expect(handled).toEqual(["SIGTERM"]);
    expect(exits).toEqual([]);
    release();
    await vi.waitFor(() => expect(exits).toEqual([143]));

    uninstall();
    uninstall = undefined;
    for (const [i, signal] of SIGNALS.entries()) expect(process.listeners(signal)).toHaveLength(listenersBefore[i] ?? 0);
  });

  it("exits after the grace period when the handler does not settle, and at once on a second signal", async () => {
    const exits: number[] = [];
    uninstall = onProcessSignal(() => new Promise<void>(() => undefined), { exit: (code) => exits.push(code), graceMs: 20 });

    deliver("SIGINT");
    deliver("SIGINT");
    expect(exits).toEqual([130]);
    await vi.waitFor(() => expect(exits).toEqual([130, 130]));
  });
});
