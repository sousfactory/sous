import { isIssueNotFound } from "../../src/ports/tracker.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Exec, ExecResult } from "../../src/adapters/exec.js";
import { createBeadsTracker, labelsOf } from "../../src/adapters/beads.js";
import { fakeLogger } from "../fakes/logger.js";

const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: "" });
const fail = (stderr: string): ExecResult => ({ code: 1, stdout: "", stderr });

const A = "proj-a.1";
const B = "proj-b.2";
const bead = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `Title of ${id}`,
  description: "What to do.",
  design: "How.",
  acceptance_criteria: "- it works",
  notes: "",
  issue_type: "bug",
  status: "open",
  ...overrides,
});

describe("beads adapter", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sous-beads-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  /** Scripts `bd show <id> --json` from `beads`; records every call. */
  const bdOf = (beads: Record<string, unknown>, extra: (args: readonly string[]) => ExecResult | undefined = () => undefined) => {
    const calls: string[][] = [];
    const exec: Exec = async (command, args, options) => {
      expect(options?.cwd).toBe("/repo");
      if (command === "git") return ok("Ada\n");
      expect(command).toBe("bd");
      calls.push([...args]);
      const scripted = extra(args);
      if (scripted !== undefined) return scripted;
      const [verb, id, flag] = args;
      if (verb !== "show" || flag !== "--json" || id === undefined) return fail(`unexpected: ${args.join(" ")}`);
      const found = beads[id];
      return found === undefined ? ok(JSON.stringify({ error: `no issue found matching "${id}"` })) : ok(JSON.stringify([found]));
    };
    return { beads: createBeadsTracker({ dir, cwd: "/repo", exec, clock: () => new Date("2026-10-08T12:00:00Z") }), calls };
  };

  it("reads the issue live from bd: title, the bead's text as the body, its type and id as labels, its state", async () => {
    const { beads } = bdOf({ [A]: bead(A) });
    expect(await beads.getIssue(A)).toEqual({
      id: A,
      ref: A,
      title: `Title of ${A}`,
      body: "What to do.\n\n## Design\n\nHow.\n\n## Acceptance Criteria\n\n- it works",
      labels: ["type:bug", `bead:${A}`],
      state: "open",
      kind: "bug",
    });
    expect((await bdOf({ [B]: bead(B, { issue_type: "epic" }) }).beads.getIssue(B)).kind).toBe("feature");
  });

  it("keeps bd's own labels and adds the flows' type label and the bead id", () => {
    expect(labelsOf(bead(A, { issue_type: "task", labels: ["jira:ONE-1", "needs-planning"] }))).toEqual(["jira:ONE-1", "needs-planning", "type:task", `bead:${A}`]);
    expect(labelsOf(bead(A, { issue_type: "task" }))).toEqual(["type:task", `bead:${A}`]);
    expect(labelsOf(bead(A, { issue_type: "chore" }))).toEqual(["type:task", `bead:${A}`]);
    expect(labelsOf(bead(A, { issue_type: "feature" }))).toEqual(["type:feature", `bead:${A}`]);
    expect(labelsOf(bead(A, { issue_type: "epic" }))).toEqual(["type:feature", `bead:${A}`]);
  });

  it("sees a bead closed in bd as closed, and reading never writes", async () => {
    const { beads, calls } = bdOf({ [A]: bead(A, { status: "closed" }) });
    expect(await beads.isClosed(A)).toBe(true);
    expect(calls).toEqual([["show", A, "--json"]]);
  });

  it("lists the open beads carrying every label, asking bd for its own labels and matching the type label itself", async () => {
    const rows = [
      bead(A, { issue_type: "task", labels: ["sous:ready"] }),
      bead(B, { issue_type: "bug", labels: ["sous:ready"] }),
      bead("proj-c.3", { issue_type: "task", labels: ["sous:ready"], status: "closed" }),
    ];
    const { beads, calls } = bdOf({}, (args) => (args[0] === "list" ? ok(JSON.stringify(rows)) : undefined));
    const listed = await beads.list({ labels: ["sous:ready", "type:task"] });
    expect(calls).toEqual([["list", "--label", "sous:ready", "-n", "0", "--json"]]);
    expect(listed.map((i) => i.id)).toEqual([A]);
    expect(listed[0]).toMatchObject({ labels: ["sous:ready", "type:task", `bead:${A}`], state: "open", title: `Title of ${A}` });
  });

  it("lists beads in ascending id order, numbers compared as numbers", async () => {
    const rows = ["proj-a.10", "proj-a.9", "proj-a.1"].map((id) => bead(id, { issue_type: "task", labels: ["sous:ready"] }));
    const { beads } = bdOf({}, (args) => (args[0] === "list" ? ok(JSON.stringify(rows)) : undefined));
    expect((await beads.list({ labels: ["sous:ready"] })).map((i) => i.id)).toEqual(["proj-a.1", "proj-a.9", "proj-a.10"]);
  });

  it("claims under the git user and the run's branch, blocks with the label and a comment, closes with the reason", async () => {
    const { beads, calls } = bdOf({ [A]: bead(A) }, (args) => (args[0] === "update" || args[0] === "--actor" || args[0] === "close" ? ok("") : undefined));
    await beads.claim(A, { branch: "sous/a-1" });
    expect(calls.at(-1)).toEqual(["--actor", "Ada (sous:sous/a-1)", "update", A, "--claim"]);
    await beads.block(A, "Blocked in `fix`.");
    expect(calls.at(-1)).toEqual(["update", A, "--add-label", "sous:blocked"]);
    expect(await readFile(join(dir, A, "comments.md"), "utf8")).toContain("Blocked in `fix`.");
    await beads.close(A, "Merged.");
    expect(calls.at(-1)).toEqual(["close", A, "--reason", "Merged."]);
    await beads.close(A);
    expect(calls.at(-1)).toEqual(["close", A, "--reason", "closed by sous"]);
  });

  it("setStateLabel swaps the prefixed label in bd and skips a label already in place", async () => {
    const { beads, calls } = bdOf({ [A]: bead(A) }, (args) => (args[0] === "update" ? ok("") : undefined));
    await beads.setStateLabel(A, "sous:merged");
    expect(calls.at(-1)).toEqual(["update", A, "--add-label", "sous:merged"]);
    calls.length = 0;
    await beads.setStateLabel(A, "type:bug");
    expect(calls).toEqual([["show", A, "--json"]]);
  });

  it("writes comments into the run folder, never to bd", async () => {
    const { beads, calls } = bdOf({ [A]: bead(A) });
    calls.length = 0;
    await beads.comment(A, "Merged.");
    expect(await readFile(join(dir, A, "comments.md"), "utf8")).toBe("## 2026-10-08T12:00:00.000Z\n\nMerged.\n\n");
    expect(calls).toEqual([]);
  });

  it("lists an epic's beads as children by priority then age, names a bead's parent, and reads open blocks edges as blockers", async () => {
    const epic = "proj-e.1";
    const kids = [
      bead("proj-e.1.2", { priority: 1, created_at: "2026-10-07T19:55:48Z" }),
      bead("proj-e.1.1", { priority: 1, created_at: "2026-10-07T19:55:42Z", parent: epic }),
      bead("proj-e.1.3", { priority: 0, created_at: "2026-10-07T19:55:55Z" }),
    ];
    const deps = [
      { id: epic, dependency_type: "parent-child", status: "open" },
      { id: "proj-e.1.1", dependency_type: "blocks", status: "closed" },
      { id: "proj-e.1.2", dependency_type: "blocks", status: "open" },
    ];
    const { beads, calls } = bdOf({ [epic]: bead(epic, { issue_type: "epic" }), "proj-e.1.1": kids[1], "proj-e.1.3": bead("proj-e.1.3", { dependencies: deps }) }, (args) =>
      args[0] === "list" ? ok(JSON.stringify(kids)) : undefined,
    );
    expect(await beads.children(epic)).toEqual(["proj-e.1.3", "proj-e.1.1", "proj-e.1.2"]);
    expect(calls.at(-1)).toEqual(["list", "--parent", epic, "--all", "-n", "0", "--json"]);
    expect(await beads.parent("proj-e.1.1")).toBe(epic);
    expect(await beads.parent(epic)).toBeUndefined();
    expect(await beads.blockers("proj-e.1.3")).toEqual(["proj-e.1.2"]);
    expect(await beads.blockers(epic)).toEqual([]);
  });

  it("reads no blocker from a description's Blocked by section, and refuses an issue in another repository, naming the reference", async () => {
    const { beads } = bdOf({ [A]: bead(A, { description: "Do it.\n\n## Blocked by\n- acme/api#4\n" }) });
    expect(await beads.blockers(A)).toEqual([]);
    await expect(beads.isClosed("acme/api#4")).rejects.toThrow(/acme\/api#4/);
  });

  it("reads the comments it wrote back from the run folder, oldest first, as time and body", async () => {
    const { beads, calls } = bdOf({ [A]: bead(A) });
    expect(await beads.comments(A)).toEqual([]);
    await beads.comment(A, "Blocked in `fix`.\n\n## Why\nIt broke.");
    await beads.comment(A, "Merged.");
    expect(await beads.comments(A)).toEqual([
      { at: "2026-10-08T12:00:00.000Z", body: "Blocked in `fix`.\n\n## Why\nIt broke." },
      { at: "2026-10-08T12:00:00.000Z", body: "Merged." },
    ]);
    expect(calls).toEqual([]);
  });

  it("creates a bead of the kind's issue type, a feature as an epic, and returns bd's id", async () => {
    const { beads, calls } = bdOf({}, (args) => (args[0] === "create" ? ok(JSON.stringify({ id: "proj-n.1", issue_type: args[4] })) : undefined));
    expect(await beads.create({ title: "Draw the line", body: "## What\n\nIt.", kind: "feature" })).toBe("proj-n.1");
    expect(calls).toEqual([["create", "--title", "Draw the line", "--type", "epic", "--description", "## What\n\nIt.", "--json"]]);
    await beads.create({ title: "Fix it", body: "", kind: "bug" });
    await beads.create({ title: "Do it", body: "", kind: "task" });
    expect(calls.slice(1).map((c) => c[4])).toEqual(["bug", "task"]);
  });

  it("creates a child as a task under the parent, without the parent's labels, then a blocks dependency per blocker", async () => {
    const { beads, calls } = bdOf({}, (args) => (args[0] === "create" ? ok(JSON.stringify({ id: "proj-e.1.4" })) : args[0] === "dep" ? ok("") : undefined));
    expect(await beads.createChild("proj-e.1", { title: "Slice", body: "## What to build\n\nA.", blockedBy: [A, B] })).toBe("proj-e.1.4");
    expect(calls).toEqual([
      ["create", "--title", "Slice", "--type", "task", "--parent", "proj-e.1", "--no-inherit-labels", "--description", "## What to build\n\nA.", "--json"],
      ["dep", "add", "proj-e.1.4", A],
      ["dep", "add", "proj-e.1.4", B],
    ]);
  });

  it("changes the issue type for the kind, which getIssue reads back as the type label", async () => {
    const { beads, calls } = bdOf({ [A]: bead(A, { issue_type: "feature" }) }, (args) => (args[0] === "update" ? ok("") : undefined));
    await beads.setKind(A, "feature");
    await beads.setKind(A, "task");
    expect(calls).toEqual([
      ["update", A, "--type", "epic"],
      ["update", A, "--type", "task"],
    ]);
    expect((await beads.getIssue(A)).labels).toContain("type:feature");
  });

  it("writes the body as the description and clears the other text fields, so getIssue reads back the same text", async () => {
    const stored: Record<string, ReturnType<typeof bead>> = { [A]: bead(A) };
    const { beads, calls } = bdOf(stored, (args) => {
      if (args[0] !== "update") return undefined;
      stored[A] = bead(A, { description: args[3], design: args[5], acceptance_criteria: args[7], notes: args[9] });
      return ok("");
    });
    const body = "## What to build\n\nA.\n\n## Acceptance criteria\n\n- [ ] it works";
    await beads.setBody(A, body);
    expect(calls).toEqual([["update", A, "--description", body, "--design", "", "--acceptance", "", "--notes", ""]]);
    expect((await beads.getIssue(A)).body).toBe(body);
  });

  it("adds and removes bd labels, leaving a label already there, or not there, alone", async () => {
    const { beads, calls } = bdOf({ [A]: bead(A, { labels: ["repo:api"] }) }, (args) => (args[0] === "update" ? ok("") : undefined));
    await beads.addLabel(A, "repo:web");
    await beads.addLabel(A, "repo:api");
    await beads.removeLabel(A, "repo:api");
    await beads.removeLabel(A, "repo:web");
    expect(calls.filter((c) => c[0] === "update")).toEqual([
      ["update", A, "--add-label", "repo:web"],
      ["update", A, "--remove-label", "repo:api"],
    ]);
  });

  it("makes the blocks dependencies equal to the given ids, open or closed, leaving the parent link alone", async () => {
    const deps = [
      { id: "proj-e.1", dependency_type: "parent-child", status: "open" },
      { id: A, dependency_type: "blocks", status: "closed" },
      { id: B, dependency_type: "blocks", status: "open" },
    ];
    const { beads, calls } = bdOf({ "proj-e.1.3": bead("proj-e.1.3", { dependencies: deps }) }, (args) => (args[0] === "dep" ? ok("") : undefined));
    await beads.setBlockers("proj-e.1.3", [A, "proj-c.3"]);
    expect(calls.filter((c) => c[0] === "dep")).toEqual([
      ["dep", "remove", "proj-e.1.3", B],
      ["dep", "add", "proj-e.1.3", "proj-c.3"],
    ]);
  });

  it("refuses an id bd does not know", async () => {
    const { beads } = bdOf({});
    await expect(beads.getIssue(A)).rejects.toThrow(`beads: no bead ${A}`);
    expect(isIssueNotFound(await beads.getIssue(A).catch((e: unknown) => e))).toBe(true);
  });

  it("fails loudly when bd itself fails", async () => {
    const { beads } = bdOf({}, () => fail("connection refused"));
    await expect(beads.getIssue(A)).rejects.toThrow(/bd show proj-a\.1 failed \(exit 1\): connection refused/);
    expect(isIssueNotFound(await beads.getIssue(A).catch((e: unknown) => e))).toBe(false);
  });
});

describe("beads tracker logging", () => {
  it("logs one debug line per bd request, naming the verb and the issue, leaving global flags out", async () => {
    const log = fakeLogger();
    const exec: Exec = async (command) => (command === "git" ? ok("Ada\n") : ok(JSON.stringify([bead(A)])));
    const beads = createBeadsTracker({ dir: "/runs", cwd: "/repo", exec, log });
    await beads.getIssue(A);
    expect(log.all).toEqual([["debug", `bd show ${A}`]]);
    await beads.claim(A, { branch: "feature/a" });
    expect(log.all.slice(1)).toEqual([["debug", `bd update ${A}`]]);
  });
});
