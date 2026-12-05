import { describe, expect, it } from "vitest";
import { isTrackerModule, loadTracker, missingTrackerMethods, trackerModulePath } from "../src/tracker.js";
import { fakeTracker, issue } from "./fakes/index.js";
import { fixture } from "./helpers.js";

const env = (root: string) => ({ root, repoRoot: "/repo", runsDir: `${root}/runs` });
const block = (type: string, more: Record<string, unknown> = {}) => ({ tracker: { type, shared: false, labels: "sous", ...more } });

describe("loadTracker", () => {
  it("knows the built-ins by name", () => {
    expect(isTrackerModule("github")).toBe(false);
    expect(isTrackerModule("beads")).toBe(false);
    expect(isTrackerModule("local")).toBe(false);
    expect(isTrackerModule("trackers/jira.ts")).toBe(true);
  });

  it("refuses a sous.yaml without the tracker block, showing the block to write", async () => {
    await expect(loadTracker({}, env("/p"))).rejects.toThrow("/p/sous.yaml: tracker is required: tracker: { type: github, repo: owner/name, shared: false, labels: sous }");
  });

  it("requires the location of github and local, and none of beads", async () => {
    await expect(loadTracker(block("github"), env("/p"))).rejects.toThrow("/p/sous.yaml: tracker.repo is required for github");
    await expect(loadTracker(block("local"), env("/p"))).rejects.toThrow("/p/sous.yaml: tracker.dir is required for local");
    expect(missingTrackerMethods(await loadTracker(block("github", { repo: "sousfactory/planning" }), env("/p")))).toEqual([]);
    expect(missingTrackerMethods(await loadTracker(block("local", { dir: "issues" }), env("/p")))).toEqual([]);
    expect(missingTrackerMethods(await loadTracker(block("beads"), env("/p")))).toEqual([]);
  });

  it("builds a project module with the block and the environment, labels as labelPrefix", async () => {
    const root = fixture("tracker");
    const tracker = await loadTracker(block("trackers/custom.ts", { title: "Custom" }), env(root));
    expect(await tracker.getIssue("3")).toMatchObject({ id: "3", title: "Custom /repo sous" });
    expect(trackerModulePath(root, "trackers/custom.ts")).toBe(`${root}/trackers/custom.ts`);
  });

  it("names a missing module and an incomplete one", async () => {
    await expect(loadTracker(block("trackers/none.ts"), env(fixture("tracker")))).rejects.toThrow(/trackers\/none\.ts does not exist; name a built-in \(github, beads, local\)/);
    await expect(loadTracker(block("trackers/half.ts"), env(fixture("tracker-broken")))).rejects.toThrow(
      "the tracker lacks children, parent, blockers, claim, block, close, setStateLabel, comment, isClosed, list, create, createChild, setKind, setBody, addLabel, removeLabel, setBlockers, comments",
    );
    await expect(loadTracker(block("trackers/no-authoring.ts"), env(fixture("tracker-broken")))).rejects.toThrow(
      /the tracker lacks create, createChild, setKind, setBody, addLabel, removeLabel, setBlockers, comments$/,
    );
    await expect(loadTracker(block("trackers/no-list.ts"), env(fixture("tracker-broken")))).rejects.toThrow("the tracker lacks list");
  });
});

describe("fakeTracker list", () => {
  it("answers from its seeded issues: open and carrying every label, in ascending numeric id order", async () => {
    const tracker = fakeTracker({
      issues: [
        issue({ id: "10", labels: ["sous:ready", "type:task"] }),
        issue({ id: "4", labels: ["sous:ready", "type:task"] }),
        issue({ id: "2", labels: ["sous:ready", "type:task", "repo:web"] }),
        issue({ id: "3", labels: ["sous:ready"] }),
        issue({ id: "5", labels: ["sous:ready", "type:task"], state: "closed" }),
      ],
    });
    const listed = await tracker.list({ labels: ["sous:ready", "type:task"] });
    expect(listed.map((i) => i.id)).toEqual(["2", "4", "10"]);
    expect(listed[0]).toMatchObject({ labels: ["sous:ready", "type:task", "repo:web"], state: "open" });
  });
});

describe("fakeTracker authoring", () => {
  it("creates issues under the next free integer id, of their kind, open, with the body given", async () => {
    const tracker = fakeTracker({ issues: [issue({ id: "4" }), issue({ id: "bd-9" })] });
    expect(await tracker.create({ title: "Export", body: "## What\nx", kind: "feature" })).toBe("5");
    expect(await tracker.getIssue("5")).toEqual({ id: "5", ref: "#5", title: "Export", body: "## What\nx", labels: [], state: "open", kind: "feature" });
    expect(await fakeTracker().create({ title: "First", body: "", kind: "bug" })).toBe("1");
  });

  it("creates a child as a task linked to its parent, with its blockers as data", async () => {
    const tracker = fakeTracker({ issues: [issue({ id: "1" }), issue({ id: "2" })], subIssues: { "1": ["2"] } });
    const child = await tracker.createChild("1", { title: "Slice", body: "## What to build\ny", blockedBy: ["2"] });
    expect(child).toBe("3");
    expect(await tracker.getIssue("3")).toMatchObject({ title: "Slice", kind: "task", state: "open" });
    expect(await tracker.children("1")).toEqual(["2", "3"]);
    expect(await tracker.parent("3")).toBe("1");
    expect(await tracker.blockers("3")).toEqual(["2"]);
    await tracker.close("2");
    expect(await tracker.blockers("3")).toEqual([]);
  });

  it("takes blockers as an option only, never from the body, and replaces them with setBlockers", async () => {
    const tracker = fakeTracker({
      issues: [issue({ id: "1" }), issue({ id: "2" }), issue({ id: "3", body: "## Blocked by\n- #1\n" }), issue({ id: "4" })],
      blockers: { "4": ["1", "2"] },
    });
    expect(await tracker.blockers("4")).toEqual(["1", "2"]);
    expect(await tracker.blockers("3")).toEqual([]);
    await tracker.setBlockers("3", ["2"]);
    expect(await tracker.blockers("3")).toEqual(["2"]);
    await tracker.setBlockers("4", []);
    expect(await tracker.blockers("4")).toEqual([]);
  });

  it("replaces kind and body, adds and removes labels, and reads comments back with their time", async () => {
    const tracker = fakeTracker({ issues: [issue({ id: "1", labels: ["a"] })], clock: () => new Date("2026-12-05T10:00:00Z") });
    await tracker.setKind("1", "bug");
    await tracker.setBody("1", "new body");
    await tracker.addLabel("1", "repo:web");
    await tracker.addLabel("1", "repo:web");
    await tracker.removeLabel("1", "a");
    await tracker.removeLabel("1", "absent");
    expect(await tracker.getIssue("1")).toMatchObject({ kind: "bug", body: "new body", labels: ["repo:web"] });
    await tracker.comment("1", "Blocked.");
    expect(await tracker.comments("1")).toEqual([{ at: "2026-12-05T10:00:00.000Z", body: "Blocked." }]);
    expect(tracker.posted).toEqual([{ issue: "1", body: "Blocked." }]);
  });

  it("refuses every verb on an issue it does not hold", async () => {
    const tracker = fakeTracker();
    await expect(tracker.createChild("9", { title: "t", body: "", blockedBy: [] })).rejects.toThrow("no issue 9");
    await expect(tracker.setKind("9", "bug")).rejects.toThrow("no issue 9");
    await expect(tracker.setBlockers("9", [])).rejects.toThrow("no issue 9");
    await expect(tracker.comments("9")).rejects.toThrow("no issue 9");
  });
});
