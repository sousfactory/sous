import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/config/settings.js";
import { recordVisit, type Session } from "../../src/exec/scope.js";
import { branchName, eventsFile, runDir, runsRoot, sessionFile, slugify, specDir, specDirName } from "../../src/session/paths.js";
import { checker } from "../../src/config/schema.js";
import { backupFile, filePersist, loadSession, parseSession, saveSession, SESSION_SCHEMA, UnreadableSessionError } from "../../src/session/store.js";
import {
  appendHistory,
  bumpIteration,
  clearBlocked,
  createSession,
  iterationOf,
  logTail,
  markBlocked,
  recordBlockComment,
  markClosed,
  markWorkDone,
  resetIteration,
  setCurrent,
  setSpecDir,
  setWork,
  transition,
} from "../../src/session/update.js";

const fresh = (): Session =>
  createSession({ flow: "feature", issue: "12", title: "Some slug", branch: "feature/12-some-slug", specDir: "specs/12-some-slug", entry: "init" });

describe("paths", () => {
  it("slugifies to lowercase dash-separated words, keeping the first four", () => {
    expect(slugify("Add Portfolio Export (CSV) for users!")).toBe("add-portfolio-export-csv");
    expect(slugify("  Fix   flaky   test ")).toBe("fix-flaky-test");
    expect(slugify("Ünïcode & symbols --- here")).toBe("n-code-symbols-here");
    expect(slugify("")).toBe("");
  });

  it("derives the spec dir from the settings specsDir, issue and title", () => {
    expect(specDirName("12", "Some slug for this")).toBe("12-some-slug-for-this");
    expect(specDir("specs", "12", "Some slug")).toBe("specs/12-some-slug");
    expect(specDir("docs/specs", "12", "Some slug")).toBe("docs/specs/12-some-slug");
  });

  it("renders the branch from the settings template over issue and slug", () => {
    const issue = { id: "12", ref: "#12", title: "Some slug" };
    expect(branchName(DEFAULT_SETTINGS.branch, issue)).toBe("feature/12-some-slug");
    expect(branchName("sous/${{ issue.id }}", issue)).toBe("sous/12");
    expect(branchName("sous/${{ issue.id }}", { id: "proj/a 1", title: "t" })).toBe("sous/proj-a-1");
    expect(branchName('${{ issue.title.includes("slug") ? "x" : "y" }}-${{ slug.length }}', issue)).toBe("x-9");
    expect(branchName("plain", issue)).toBe("plain");
    expect(() => branchName("feature/${{ issue. }}", issue)).toThrow(/cannot compile expression/);
  });

  it("puts the run record under runsDir/<issue>, resolved against the project root", () => {
    expect(runsRoot("/repo/.sous", DEFAULT_SETTINGS)).toBe("/repo/.sous/runs");
    expect(runsRoot("/repo/.sous", { runsDir: "/elsewhere/runs" })).toBe("/elsewhere/runs");
    expect(runDir("/repo/.sous/runs", "12")).toBe("/repo/.sous/runs/12");
    expect(sessionFile("/repo/.sous/runs", "12")).toBe("/repo/.sous/runs/12/session.json");
    expect(eventsFile("/repo/.sous/runs", "12")).toBe("/repo/.sous/runs/12/events.jsonl");
  });
});

describe("store", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sous-store-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("round-trips a session through save and load, creating parent directories", async () => {
    const path = join(dir, "runs", "12", "session.json");
    let session = setWork(fresh(), "14");
    session = recordVisit(session, "build", { ok: true, log: "", output: { filesTouched: ["a.kt"] }, commits: ["c1"], session: "s1" });
    session = recordVisit(session, "review", { ok: false, log: "major: x", output: { verdict: "findings", findings: [] }, commits: [], summary: "two findings" });
    session = markWorkDone(session, "14", ["c1"]);
    session = transition(session, "init", "next-work", new Date(Date.UTC(2026, 9, 2, 9)), true);
    session = bumpIteration(session, "next-work");
    session = recordBlockComment(markBlocked(session, "decision"), "decision", "Waiting in `next-work`.");

    await saveSession(path, session);

    expect(await loadSession(path)).toEqual(session);
    expect((await readFile(path, "utf8")).endsWith("}\n")).toBe(true);
  });

  it("returns undefined for a missing file", async () => {
    expect(await loadSession(join(dir, "missing.json"))).toBeUndefined();
  });

  it("never writes the session in place: the new state arrives by rename, the previous checkpoint stays as .bak, no temp file is left", async () => {
    const path = join(dir, "session.json");
    const first = fresh();
    const second = bumpIteration(first, "init");
    await saveSession(path, first);
    expect(await readdir(dir)).toEqual(["session.json"]);

    await saveSession(path, second);
    expect((await readdir(dir)).sort()).toEqual(["session.json", "session.json.bak"]);
    expect(await loadSession(path)).toEqual(second);
    expect(JSON.parse(await readFile(backupFile(path), "utf8"))).toEqual(first);
  });

  it("loads the previous checkpoint when only .bak is left, as after a crash between the two renames", async () => {
    const path = join(dir, "session.json");
    await saveSession(path, fresh());
    await saveSession(path, bumpIteration(fresh(), "init"));
    await rm(path);
    expect(await loadSession(path)).toEqual(fresh());
  });

  it("does not fall back to .bak over a present but broken session file", async () => {
    const path = join(dir, "session.json");
    await saveSession(path, fresh());
    await saveSession(path, bumpIteration(fresh(), "init"));
    await writeFile(path, "{ not json");
    await expect(loadSession(path)).rejects.toThrow(/JSON/);
  });

  it("rejects a file of another schema version in one sentence: the file, both versions and --restart, the validator list as detail", async () => {
    const path = join(dir, "session.json");
    await saveSession(path, { ...fresh(), schemaVersion: 3 } as unknown as Session);
    const error = await loadSession(path).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnreadableSessionError);
    expect((error as Error).message).toBe(`${path}: this run record has schema version 3 and this engine reads version 10; start the run over with --restart`);
    expect((error as UnreadableSessionError).detail).toMatch(/session\.json: \/schemaVersion must be equal to constant/);
  });

  it("accepts schema 9's step cost and rejects a schema 8 file with the another-schema sentence", async () => {
    const costed: Session = { ...fresh(), scopes: { "12": { fix: { visits: 2, ok: true, log: "", output: undefined, commits: [], costUsd: 3, costUnknown: 1 } } } };
    expect(parseSession(JSON.parse(JSON.stringify(costed)), "f")).toEqual(costed);
    expect(() => parseSession({ ...costed, scopes: { "12": { fix: { visits: 1, ok: true, log: "", commits: [], costUsd: -1, costUnknown: 0 } } } }, "f")).toThrow(/costUsd must be >= 0/);

    const path = join(dir, "session.json");
    const { scopes: _s, ...rest } = fresh();
    await writeFile(path, JSON.stringify({ ...rest, schemaVersion: 8, scopes: { "12": { fix: { visits: 1, ok: true, log: "", commits: [] } } } }));
    await expect(loadSession(path)).rejects.toThrow(`${path}: this run record has schema version 8 and this engine reads version 10; start the run over with --restart`);
  });

  it("rejects a current-version file that fails the schema with its first problem in plain words, the validator list as detail", async () => {
    const path = join(dir, "session.json");
    await writeFile(path, JSON.stringify({ ...fresh(), scopes: { "7": { "hello-world": { visits: 1, ok: true, log: "", commits: [] } } } }));
    const error = await loadSession(path).catch((e: unknown) => e);
    expect((error as Error).message).toBe(`${path}: this run record does not fit this engine: step hello-world of scope 7 lacks costUnknown; start the run over with --restart`);
    expect((error as UnreadableSessionError).detail).toBe(`${path}: /scopes/7/hello-world must have required property 'costUnknown'`);
  });

  it("names the .bak file when the unreadable record is the previous checkpoint", async () => {
    const path = join(dir, "session.json");
    await writeFile(backupFile(path), JSON.stringify({ ...fresh(), schemaVersion: 9 }));
    await expect(loadSession(path)).rejects.toThrow(`${backupFile(path)}: this run record has schema version 9 and this engine reads version 10; start the run over with --restart`);
    await writeFile(backupFile(path), JSON.stringify({ ...fresh(), extra: 1 }));
    await expect(loadSession(path)).rejects.toThrow(`${backupFile(path)}: this run record does not fit this engine: the record has the unknown field extra; start the run over with --restart`);
  });

  it("is read by the previous engine (schema 9, no engine property) as another schema version, not as an extra property", () => {
    const { engine: _engine, ...properties } = SESSION_SCHEMA.properties;
    const schema9 = checker<Session>({ ...SESSION_SCHEMA, properties: { ...properties, schemaVersion: { const: 9 } } });
    expect(() => schema9({ ...fresh(), engine: "0.9.1" }, "session.json")).toThrow(/\/schemaVersion must be equal to constant/);
  });

  it("parseSession checks the shape, not only the version", () => {
    expect(parseSession(fresh(), "f")).toEqual(fresh());
    expect(() => parseSession({ ...fresh(), extra: 1 }, "f")).toThrow(/additional properties \(extra\)/);
    expect(() => parseSession({ ...fresh(), work: 14 }, "f")).toThrow(/\/work must be/);
    expect(() => parseSession({ ...fresh(), scopes: { "14": { build: { visits: 0, ok: true, log: "", commits: [], costUnknown: 0 } } } }, "f")).toThrow(/visits must be >= 1/);
    const { blocked: _b, ...withoutBlocked } = fresh();
    expect(() => parseSession(withoutBlocked, "f")).toThrow(/required property 'blocked'/);
  });

  it("filePersist writes the session to the given path", async () => {
    const path = join(dir, "session.json");
    await filePersist(path)(fresh());
    expect(await loadSession(path)).toEqual(fresh());
  });
});

describe("update", () => {
  it("createSession has the session shape: schema 10, the issue on the bench, entry counter at 0, neither blocked nor closed", () => {
    expect(fresh()).toEqual({
      schemaVersion: 10,
      flow: "feature",
      issue: "12",
      title: "Some slug",
      branch: "feature/12-some-slug",
      specDir: "specs/12-some-slug",
      current: "init",
      previous: null,
      work: "12",
      scopes: { "12": {} },
      workProgress: { "12": { state: "open", commits: [] } },
      history: [],
      iterations: { init: 0 },
      blocked: false,
      closed: false,
    });
    expect(markClosed(fresh()).closed).toBe(true);
    expect(() => parseSession({ ...fresh(), closed: undefined }, "f")).toThrow(/required property 'closed'/);
  });

  it("setCurrent moves, remembers the step left and starts the target's counter fresh", () => {
    const s = setCurrent({ ...fresh(), iterations: { init: 1, build: 2 } }, "build");
    expect(s).toMatchObject({ current: "build", previous: "init", iterations: { init: 1, build: 0 } });
  });

  it("bumpIteration counts per step; resetIteration zeroes it", () => {
    let s = bumpIteration(fresh(), "build");
    s = bumpIteration(s, "build");
    expect(iterationOf(s, "build")).toBe(2);
    expect(iterationOf(s, "review")).toBe(0);
    expect(resetIteration(s, "build").iterations).toEqual({ init: 0, build: 0 });
  });

  it("markBlocked / clearBlocked: re-entry resets the current step's counter and drops the block's kind, a fix unless named", () => {
    const blocked = markBlocked(bumpIteration(setCurrent(fresh(), "build"), "build"));
    expect(blocked).toMatchObject({ current: "build", blocked: true, blockedKind: "fix", iterations: { build: 1 } });
    expect(clearBlocked(blocked)).toMatchObject({ current: "build", blocked: false, iterations: { build: 0 } });
    expect(clearBlocked(markBlocked(blocked, "decision"))).not.toHaveProperty("blockedKind");
    expect(() => parseSession({ ...blocked, blockedKind: "review" }, "f")).toThrow(/blockedKind must be equal to one of the allowed values/);
  });

  it("setWork opens the work's scope and registers it as open; the issue's own id is the full-branch scope", () => {
    const s = setWork(fresh(), "14");
    expect(s.work).toBe("14");
    expect(s.scopes).toEqual({ "12": {}, "14": {} });
    expect(s.workProgress["14"]).toEqual({ state: "open", commits: [] });

    const back = setWork(s, "12");
    expect(back.work).toBe("12");
    expect(back.scopes).toEqual({ "12": {}, "14": {} });
    expect(back.workProgress).toEqual({ "12": { state: "open", commits: [] }, "14": { state: "open", commits: [] } });

    const visited = recordVisit(s, "build", { ok: true, log: "", output: {}, commits: [] });
    expect(setWork(visited, "14").scopes["14"]?.["build"]?.visits).toBe(1);
  });

  it("markWorkDone closes the work and appends commits", () => {
    const s = markWorkDone(markWorkDone(setWork(fresh(), "14"), "14", ["a"]), "14", ["b"]);
    expect(s.workProgress["14"]).toMatchObject({ state: "done", commits: ["a", "b"] });
  });

  it("appendHistory and setSpecDir", () => {
    const s = setSpecDir(appendHistory(fresh(), { step: "init", at: "t", ok: true, next: "build" }), "specs/12-planned");
    expect(s.history).toEqual([{ step: "init", at: "t", ok: true, next: "build" }]);
    expect(s.specDir).toBe("specs/12-planned");
  });

  it("transition records where it went; blocked keeps current on the step", () => {
    const at = new Date(Date.UTC(2026, 9, 2, 9));
    const moved = transition(fresh(), "init", "build", at, true);
    expect(moved).toMatchObject({ current: "build", previous: "init", blocked: false, iterations: { init: 0, build: 0 } });
    expect(moved.history).toEqual([{ step: "init", at: at.toISOString(), ok: true, next: "build" }]);

    const stuck = transition(bumpIteration(setCurrent(fresh(), "build"), "build"), "build", "blocked", at, false);
    expect(stuck).toMatchObject({ current: "build", previous: "init", blocked: true, iterations: { build: 1 } });
    expect(stuck.history[0]?.next).toBe("blocked");
  });

  it("logTail keeps the last lines", () => {
    const log = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(logTail(log, 3)).toBe("line 48\nline 49\nline 50");
    expect(logTail("short", 3)).toBe("short");
    expect(logTail(log).split("\n")).toHaveLength(40);
  });

  it("mutations do not touch the input", () => {
    const original = fresh();
    const snapshot = structuredClone(original);
    setCurrent(bumpIteration(markWorkDone(recordVisit(setWork(original, "14"), "build", { ok: true, log: "", output: {}, commits: [] }), "14", ["a"]), "build"), "review");
    expect(original).toEqual(snapshot);
  });
});
