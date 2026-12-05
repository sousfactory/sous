import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { issueCommand, type IssueDeps } from "../../src/commands/issue.js";
import { runEngineRefusal } from "../../src/commands/run.js";
import { lookupOf, type Lookup } from "../../src/lookup.js";
import { fakeTracker, issue, type FakeTracker } from "../fakes/tracker.js";

const OWN = "tracker: { type: local, dir: issues, shared: false, labels: sous }";
const SHARED = "tracker: { type: local, dir: ../../planning, shared: true, labels: sous }";

describe("sous issue", () => {
  let dir: string;
  /** The project root `sous issue` runs on: the single repository's, or the home's. */
  let root: string;
  /** The fake behind each tracker location, so entries on one location share it. */
  let trackers: Map<string, FakeTracker>;
  let out: string[];
  let err: string[];
  let stdin: string;

  const trackerAt = (at: string): FakeTracker => {
    if (!trackers.has(at)) trackers.set(at, fakeTracker({ clock: () => new Date("2026-12-05T10:00:00Z") }));
    return trackers.get(at)!;
  };

  /** A repository `name` under the temp folder with its `.sous/sous.yaml`. */
  const project = async (name: string, yaml: string): Promise<string> => {
    const projectRoot = join(dir, name, ".sous");
    await mkdir(projectRoot, { recursive: true });
    await writeFile(join(projectRoot, "sous.yaml"), yaml);
    return projectRoot;
  };

  /** The lookup `sous run` would build here, each tracker the fake at its location. */
  const lookup = async (only?: string): Promise<Lookup> => {
    const built = await lookupOf(root, undefined, "0.9.1", only);
    return { ...built, repos: built.repos.map((r) => ({ ...r, tracker: trackerAt(r.location.at) })) };
  };

  const sous = (args: string[], overrides: Partial<IssueDeps> = {}): Promise<number> =>
    issueCommand(args, {
      root,
      lookup,
      engineVersion: "0.9.1",
      readStdin: async () => stdin,
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      ...overrides,
    });

  /** A body file under the temp folder. */
  const bodyFile = async (text: string): Promise<string> => {
    const file = join(dir, `body-${Math.random().toString(36).slice(2)}.md`);
    await writeFile(file, text);
    return file;
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sous-issue-"));
    trackers = new Map();
    out = [];
    err = [];
    stdin = "";
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  describe("in a single repository", () => {
    let tracker: FakeTracker;
    beforeEach(async () => {
      root = await project("app", `engine: ^0.9.0\n${OWN}\n`);
      tracker = trackerAt(join(root, "issues"));
      tracker.issues.set("1", issue({ id: "1", title: "Export", body: "## Problem\nslow", labels: ["type:feature", "sous:ready"], kind: "feature" }));
      tracker.issues.set("2", issue({ id: "2", title: "Schema", body: "", kind: "task" }));
      tracker.issues.set("3", issue({ id: "3", title: "Writer", body: "", kind: "task" }));
      tracker.issues.set("4", issue({ id: "4", title: "Done before", body: "", state: "closed" }));
      tracker.subIssues.set("1", ["2", "3"]);
      tracker.blockedBy.set("3", ["2", "4"]);
      await tracker.comment("3", "Blocked in `fix`.\n\nsee log");
    });

    it("view prints ref, title, state, kind, labels, parent, children, open blockers, comments and the body", async () => {
      expect(await sous(["view", "1"])).toBe(0);
      expect(out).toEqual([
        "ref:      #1",
        "title:    Export",
        "state:    open",
        "kind:     feature",
        "labels:   type:feature, sous:ready",
        "parent:   none",
        "children:",
        "  #2  open  Schema",
        "  #3  open  Writer",
        "blockers: none",
        "comments: none",
        "body:",
        "  ## Problem",
        "  slow",
      ]);
      out.length = 0;
      expect(await sous(["view", "#3"])).toBe(0);
      expect(out).toEqual([
        "ref:      #3",
        "title:    Writer",
        "state:    open",
        "kind:     task",
        "labels:   none",
        "parent:   #1  open  Export",
        "children: none",
        "blockers:",
        "  #2  open  Schema",
        "comments:",
        "  2026-12-05T10:00:00.000Z",
        "    Blocked in `fix`.",
        "    ",
        "    see log",
        "body:     none",
      ]);
      expect(err).toEqual([]);
    });

    it("view --json prints the same facts as one object", async () => {
      expect(await sous(["view", "3", "--json"])).toBe(0);
      expect(JSON.parse(out.join("\n"))).toEqual({
        ref: "#3",
        id: "3",
        title: "Writer",
        state: "open",
        kind: "task",
        labels: [],
        parent: { ref: "#1", title: "Export", state: "open" },
        children: [],
        blockers: [{ ref: "#2", title: "Schema", state: "open" }],
        comments: [{ at: "2026-12-05T10:00:00.000Z", body: "Blocked in `fix`.\n\nsee log" }],
        body: "",
      });
      out.length = 0;
      await sous(["view", "4", "--json"]);
      expect(JSON.parse(out.join("\n"))).toMatchObject({ kind: null, parent: null, state: "closed" });
    });

    it("create writes an issue of the kind with the body file and prints its ref alone", async () => {
      expect(await sous(["create", "--title", "Search", "--kind", "bug", "--body-file", await bodyFile("## What\nfind")])).toBe(0);
      expect(out).toEqual(["#5"]);
      expect(await tracker.getIssue("5")).toMatchObject({ title: "Search", kind: "bug", body: "## What\nfind", labels: [], state: "open" });
    });

    it("reads the body from stdin with -, and leaves it empty without --body-file", async () => {
      stdin = "from stdin\n";
      expect(await sous(["create", "--title", "A", "--kind", "task", "--body-file", "-"])).toBe(0);
      expect(await sous(["create", "--title", "B", "--kind", "task"])).toBe(0);
      expect(out).toEqual(["#5", "#6"]);
      expect((await tracker.getIssue("5")).body).toBe("from stdin\n");
      expect((await tracker.getIssue("6")).body).toBe("");
    });

    it("child creates a task under the parent with its blockers and prints its ref", async () => {
      expect(await sous(["child", "#1", "--title", "Reader", "--body-file", await bodyFile("## What to build\nr"), "--blocked-by", "2", "--blocked-by", "#3"])).toBe(0);
      expect(out).toEqual(["#5"]);
      expect(await tracker.getIssue("5")).toMatchObject({ title: "Reader", kind: "task", body: "## What to build\nr" });
      expect(await tracker.children("1")).toEqual(["2", "3", "5"]);
      expect(tracker.blockedBy.get("5")).toEqual(["2", "3"]);
    });

    it("edit replaces only the parts its flags name", async () => {
      expect(await sous(["edit", "3", "--kind", "bug"])).toBe(0);
      expect(await tracker.getIssue("3")).toMatchObject({ kind: "bug", body: "" });
      expect(tracker.blockedBy.get("3")).toEqual(["2", "4"]);
      expect(await sous(["edit", "3", "--body-file", await bodyFile("new"), "--blocked-by", "1"])).toBe(0);
      expect(await tracker.getIssue("3")).toMatchObject({ kind: "bug", body: "new" });
      expect(tracker.blockedBy.get("3")).toEqual(["1"]);
      expect(out).toEqual([]);
    });

    it("label adds and removes labels", async () => {
      expect(await sous(["label", "1", "--add", "area:io", "--add", "p1", "--remove", "sous:ready"])).toBe(0);
      expect((await tracker.getIssue("1")).labels).toEqual(["type:feature", "area:io", "p1"]);
    });

    it("ready sets <labels>:ready through the tracker, replacing the other state labels", async () => {
      await tracker.setStateLabel("2", "sous:blocked");
      expect(await sous(["ready", "2"])).toBe(0);
      expect((await tracker.getIssue("2")).labels).toEqual(["sous:ready"]);
    });

    it.each([
      [["view", "99"], "sous issue: issue 99 is not in the tracker (local "],
      [["create", "--kind", "task"], "sous issue: create needs --title <title>"],
      [["create", "--title", "x"], "sous issue: create needs --kind feature|task|bug"],
      [["create", "--title", "x", "--kind", "epic"], "sous issue: --kind takes feature, task or bug, not epic"],
      [["create", "--title", "x", "--kind", "task", "--repo", "app"], "sous issue: --repo names an entry of a home repository; this repository has no repos:"],
      [["create", "--title", "x", "--kind", "task", "--body", "inline"], "sous issue: unknown option --body"],
      [["child", "1", "--title", "x", "--blocked-by", "99"], "sous issue: --blocked-by 99: issue 99 is not in the tracker (local "],
      [["child", "99", "--title", "x"], "sous issue: issue 99 is not in the tracker (local "],
      [["child", "1"], "sous issue: child needs --title <title>"],
      [["edit", "3", "--kind", "chore"], "sous issue: --kind takes feature, task or bug, not chore"],
      [["edit", "3", "--blocked-by", "99"], "sous issue: --blocked-by 99: issue 99 is not in the tracker (local "],
      [["edit", "3"], "sous issue: edit needs --body-file, --kind or --blocked-by"],
      [["label", "3"], "sous issue: label needs --add <label> or --remove <label>"],
      [["ready"], "sous issue: ready needs an issue"],
      [["view", "web#1"], "sous issue: web#1 names an entry, but this repository has no repos:"],
      [["edit", "3", "--body-file", "/nowhere/body.md"], "sous issue: --body-file /nowhere/body.md cannot be read"],
      [["close", "3"], "sous issue: unknown verb close; one of view, create, child, edit, label, ready"],
    ])("%j exits 1 with one line on stderr and writes nothing", async (args, message) => {
      const before = JSON.stringify([...tracker.issues.entries(), ...tracker.subIssues.entries(), ...tracker.blockedBy.entries()]);
      expect(await sous(args)).toBe(1);
      expect(err).toHaveLength(1);
      expect(err[0]).toContain(message);
      expect(out).toEqual([]);
      expect(JSON.stringify([...tracker.issues.entries(), ...tracker.subIssues.entries(), ...tracker.blockedBy.entries()])).toBe(before);
    });

    it("refuses a project whose engine range excludes the running engine, with the message sous run gives", async () => {
      await writeFile(join(root, "sous.yaml"), `engine: ^2.0.0\n${OWN}\n`);
      expect(await sous(["view", "1"])).toBe(1);
      const run = runEngineRefusal(root, join(dir, "app"), "0.9.1")!;
      expect(run).toContain("does not satisfy engine: ^2.0.0");
      expect(err).toEqual([run.replace(/^sous run: /, "sous issue: ")]);
    });

    it("tells a tracker that does not support a verb yet in one line", async () => {
      const refusing = { ...tracker, create: async () => Promise.reject(new Error("github: the tracker does not support create yet")) };
      const only = async (): Promise<Lookup> => ({ ...(await lookup()), repos: (await lookup()).repos.map((r) => ({ ...r, tracker: refusing })) });
      expect(await sous(["create", "--title", "x", "--kind", "task"], { lookup: only })).toBe(1);
      expect(err).toEqual(["sous issue: github: the tracker does not support create yet"]);
    });
  });

  describe("in a home repository", () => {
    let web: FakeTracker;
    let planning: FakeTracker;
    beforeEach(async () => {
      root = await project("home", "engine: ^0.9.0\nrepos: { web: ../web, api: ../api, cli: ../cli }\n");
      const webRoot = await project("web", `engine: ^0.9.0\n${OWN}\n`);
      await project("api", `engine: ^0.9.0\n${SHARED}\n`);
      await project("cli", `engine: ^0.9.0\n${SHARED}\n`);
      web = trackerAt(join(webRoot, "issues"));
      planning = trackerAt(join(dir, "planning"));
      web.issues.set("1", issue({ id: "1", title: "Web feature", body: "" }));
      planning.issues.set("7", issue({ id: "7", title: "API feature", body: "", labels: ["type:feature", "repo:api"], kind: "feature" }));
      planning.issues.set("8", issue({ id: "8", title: "Other", body: "", labels: ["repo:cli"] }));
    });

    it("finds a bare id or #id across the entries' trackers, and name#id in that entry's tracker alone", async () => {
      expect(await sous(["view", "7", "--json"])).toBe(0);
      expect(JSON.parse(out.join("\n"))).toMatchObject({ ref: "api#7", title: "API feature" });
      out.length = 0;
      expect(await sous(["view", "#1", "--json"])).toBe(0);
      expect(JSON.parse(out.join("\n"))).toMatchObject({ ref: "web#1" });
      out.length = 0;
      expect(await sous(["view", "cli#8", "--json"])).toBe(0);
      expect(JSON.parse(out.join("\n"))).toMatchObject({ ref: "cli#8", title: "Other" });
    });

    it("names the entry when a bare id is in several trackers", async () => {
      web.issues.set("7", issue({ id: "7" }));
      expect(await sous(["view", "7"])).toBe(1);
      expect(err).toEqual(["sous issue: issue 7 is in several trackers; name the entry: web#7, api#7"]);
    });

    it("refuses name#id naming no entry", async () => {
      expect(await sous(["view", "nope#7"])).toBe(1);
      expect(err).toEqual(["sous issue: nope#7: nope names no entry of repos: (web, api, cli)"]);
    });

    it("create requires --repo, creates on that entry's tracker and labels repo:<name> on a shared one", async () => {
      expect(await sous(["create", "--title", "x", "--kind", "task"])).toBe(1);
      expect(err).toEqual(["sous issue: create in a home repository needs --repo <name> (web, api, cli)"]);
      err.length = 0;
      expect(await sous(["create", "--title", "Rate limit", "--kind", "feature", "--repo", "api"])).toBe(0);
      expect(await sous(["create", "--title", "Dark mode", "--kind", "task", "--repo", "web"])).toBe(0);
      expect(out).toEqual(["api#9", "web#2"]);
      expect(await planning.getIssue("9")).toMatchObject({ title: "Rate limit", kind: "feature", labels: ["repo:api"] });
      expect(await web.getIssue("2")).toMatchObject({ title: "Dark mode", labels: [] });
      expect(await sous(["create", "--title", "x", "--kind", "task", "--repo", "nope"])).toBe(1);
      expect(err).toEqual(["sous issue: --repo nope names no entry of repos: (web, api, cli)"]);
    });

    it("child creates on the parent's entry and copies the parent's repo label", async () => {
      expect(await sous(["child", "api#7", "--title", "Slice", "--blocked-by", "8"])).toBe(0);
      expect(out).toEqual(["api#9"]);
      expect(await planning.getIssue("9")).toMatchObject({ title: "Slice", kind: "task", labels: ["repo:api"] });
      expect(await planning.children("7")).toEqual(["9"]);
      expect(planning.blockedBy.get("9")).toEqual(["8"]);
    });

    it("refuses a blocker on another entry's tracker", async () => {
      expect(await sous(["child", "api#7", "--title", "Slice", "--blocked-by", "web#1"])).toBe(1);
      expect(err).toEqual(["sous issue: --blocked-by web#1: web keeps its issues in another tracker than api#7"]);
      expect(await planning.children("7")).toEqual([]);
    });

    it("ready sets the ready label on the issue found", async () => {
      expect(await sous(["ready", "web#1"])).toBe(0);
      expect((await web.getIssue("1")).labels).toEqual(["sous:ready"]);
    });
  });
});
