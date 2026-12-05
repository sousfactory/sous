import { isIssueNotFound } from "../../src/ports/tracker.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commentsFile, createLocalTracker, issueFile } from "../../src/adapters/local-issues.js";

describe("local issues", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sous-issues-"));
    await writeFile(issueFile(dir, "7"), JSON.stringify({ id: "7", title: "Do it", body: "Body", labels: ["type:task"], state: "open", beadId: "x-1" }), "utf8");
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const stored = async (id: string) => JSON.parse(await readFile(issueFile(dir, id), "utf8")) as Record<string, unknown>;

  it("reads an issue from its file; children, parent and blockers come from the children and blockedBy keys", async () => {
    const issues = createLocalTracker({ dir });
    expect(await issues.getIssue("7")).toEqual({ id: "7", ref: "7", title: "Do it", body: "Body", labels: ["type:task"], state: "open", kind: "task" });
    expect(await issues.parent("7")).toBeUndefined();
    expect(await issues.children("7")).toEqual([]);
    expect(await issues.blockers("7")).toEqual([]);

    await writeFile(issueFile(dir, "e"), JSON.stringify({ id: "e", title: "Epic", children: ["7", "8"] }), "utf8");
    await writeFile(issueFile(dir, "8"), JSON.stringify({ id: "8", title: "Second", blockedBy: ["7", "9"] }), "utf8");
    await writeFile(issueFile(dir, "9"), JSON.stringify({ id: "9", title: "Done", state: "closed" }), "utf8");
    expect(await issues.children("e")).toEqual(["7", "8"]);
    expect(await issues.parent("8")).toBe("e");
    expect(await issues.blockers("8")).toEqual(["7"]);
  });

  it("refuses a blocker in another repository in blockedBy, naming the reference, and reads none from the body", async () => {
    await writeFile(issueFile(dir, "8"), JSON.stringify({ id: "8", title: "Second", blockedBy: ["acme/api#4"] }), "utf8");
    await writeFile(issueFile(dir, "9"), JSON.stringify({ id: "9", title: "Third", body: "## Blocked by\n- acme/web#5\n" }), "utf8");
    const issues = createLocalTracker({ dir });
    await expect(issues.blockers("8")).rejects.toThrow(/acme\/api#4/);
    expect(await issues.blockers("9")).toEqual([]);
    await expect(issues.isClosed("acme/web#5")).rejects.toThrow(/acme\/web#5/);
  });

  it("lists the open issues carrying every label from the folder's files", async () => {
    await writeFile(issueFile(dir, "10"), JSON.stringify({ id: "10", title: "Ready", labels: ["sous:ready", "type:task"] }), "utf8");
    await writeFile(issueFile(dir, "8"), JSON.stringify({ id: "8", title: "Also", labels: ["type:task", "sous:ready", "repo:x"] }), "utf8");
    await writeFile(issueFile(dir, "9"), JSON.stringify({ id: "9", title: "Done", labels: ["sous:ready", "type:task"], state: "closed" }), "utf8");
    await writeFile(commentsFile(dir, "8"), "## note\n", "utf8");
    const issues = createLocalTracker({ dir });
    const listed = await issues.list({ labels: ["sous:ready", "type:task"] });
    expect(listed.map((i) => i.id)).toEqual(["8", "10"]);
    expect(listed[0]).toEqual({ id: "8", ref: "8", title: "Also", body: "", labels: ["type:task", "sous:ready", "repo:x"], state: "open", kind: "task" });
    expect(await createLocalTracker({ dir: join(dir, "none") }).list({ labels: ["sous:ready"] })).toEqual([]);
  });

  it("names the missing file and refuses a file holding another id", async () => {
    const issues = createLocalTracker({ dir });
    await expect(issues.getIssue("8")).rejects.toThrow(`${issueFile(dir, "8")} does not exist`);
    expect(isIssueNotFound(await issues.getIssue("8").catch((e: unknown) => e))).toBe(true);
    await writeFile(issueFile(dir, "9"), JSON.stringify({ id: "7", title: "x" }), "utf8");
    await expect(issues.getIssue("9")).rejects.toThrow("holds id 7, not 9");
    // A file that is there but wrong is a broken tracker, not a missing issue.
    expect(isIssueNotFound(await issues.getIssue("9").catch((e: unknown) => e))).toBe(false);
  });

  it("swaps state labels and closes in the file, keeping unknown keys", async () => {
    const issues = createLocalTracker({ dir });
    await issues.claim("7", { branch: "feature/7-x" });
    await issues.setStateLabel("7", "sous:merged");
    await issues.close("7");
    expect(await stored("7")).toEqual({ id: "7", title: "Do it", body: "Body", labels: ["type:task", "sous:merged"], state: "closed", beadId: "x-1" });
    expect(await issues.isClosed("7")).toBe(true);
  });

  it("appends comments with a timestamp heading", async () => {
    const issues = createLocalTracker({ dir, clock: () => new Date("2026-10-07T10:00:00Z") });
    await issues.comment("7", "first");
    await issues.comment("7", "second");
    expect(await readFile(commentsFile(dir, "7"), "utf8")).toBe("## 2026-10-07T10:00:00.000Z\n\nfirst\n\n## 2026-10-07T10:00:00.000Z\n\nsecond\n\n");
  });

  it("creates an issue file under the next free integer id, open, with its kind as a type label", async () => {
    await writeFile(issueFile(dir, "12"), JSON.stringify({ id: "12", title: "Twelve" }), "utf8");
    await writeFile(issueFile(dir, "bd-40"), JSON.stringify({ id: "bd-40", title: "Not a number" }), "utf8");
    const issues = createLocalTracker({ dir });
    expect(await issues.create({ title: "Export", body: "## What\nx", kind: "feature" })).toBe("13");
    expect(await stored("13")).toEqual({ id: "13", title: "Export", body: "## What\nx", labels: ["type:feature"], state: "open" });
    expect(await issues.getIssue("13")).toMatchObject({ kind: "feature" });
    const empty = join(dir, "empty");
    expect(await createLocalTracker({ dir: empty }).create({ title: "First", body: "", kind: "bug" })).toBe("1");
  });

  it("creates a child: a task file blocked by its blockers, appended to the parent's children", async () => {
    await writeFile(issueFile(dir, "8"), JSON.stringify({ id: "8", title: "Feature", labels: ["type:feature"], children: ["7"] }), "utf8");
    const issues = createLocalTracker({ dir });
    expect(await issues.createChild("8", { title: "Slice", body: "## What to build\ny", blockedBy: ["7"] })).toBe("9");
    expect(await stored("9")).toEqual({ id: "9", title: "Slice", body: "## What to build\ny", labels: ["type:task"], state: "open", blockedBy: ["7"] });
    expect((await stored("8"))["children"]).toEqual(["7", "9"]);
    expect(await issues.parent("9")).toBe("8");
    expect(await issues.blockers("9")).toEqual(["7"]);
  });

  it("replaces the type label, the body and the blockers, adds and removes labels, keeping unknown keys", async () => {
    const issues = createLocalTracker({ dir });
    await issues.setKind("7", "bug");
    await issues.setBody("7", "New body");
    await issues.addLabel("7", "repo:web");
    await issues.addLabel("7", "repo:web");
    await issues.removeLabel("7", "absent");
    await issues.setBlockers("7", ["3", "4"]);
    expect(await stored("7")).toEqual({ id: "7", title: "Do it", body: "New body", labels: ["type:bug", "repo:web"], state: "open", beadId: "x-1", blockedBy: ["3", "4"] });
    await issues.removeLabel("7", "repo:web");
    await issues.setBlockers("7", []);
    expect(await stored("7")).toMatchObject({ labels: ["type:bug"], blockedBy: [] });
  });

  it("reads the comment file back as time and body, oldest first; none written is none", async () => {
    const issues = createLocalTracker({ dir, clock: () => new Date("2026-10-07T10:00:00Z") });
    expect(await issues.comments("7")).toEqual([]);
    await issues.comment("7", "Blocked in `fix`.\n\n## Why\nbroke");
    await issues.comment("7", "second");
    expect(await issues.comments("7")).toEqual([
      { at: "2026-10-07T10:00:00.000Z", body: "Blocked in `fix`.\n\n## Why\nbroke" },
      { at: "2026-10-07T10:00:00.000Z", body: "second" },
    ]);
  });

  it("refuses to write to an issue it does not hold", async () => {
    const issues = createLocalTracker({ dir });
    await expect(issues.createChild("99", { title: "t", body: "", blockedBy: [] })).rejects.toThrow(`${issueFile(dir, "99")} does not exist`);
    await expect(issues.setBody("99", "b")).rejects.toThrow(`${issueFile(dir, "99")} does not exist`);
  });
});
