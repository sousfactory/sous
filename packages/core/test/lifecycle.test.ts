import { describe, expect, it } from "vitest";
import { recordVisit, type Session } from "../src/exec/scope.js";
import { blockedComment, createLifecycle, divergedComment, type LifecycleMode } from "../src/lifecycle.js";
import { bumpIteration, createSession, markBlocked, setCurrent, setWork } from "../src/session/update.js";
import { fakeTracker, issue } from "./fakes/tracker.js";

const fresh = (): Session => createSession({ flow: "task", issue: "1", title: "Test issue", branch: "feature/1-test", specDir: "specs/1-test", entry: "init" });

/** Stopped in `fix` after three iterations, the last eval having failed. */
const blocked = (): Session => {
  let s = setCurrent(setWork(fresh(), "14"), "fix");
  s = bumpIteration(bumpIteration(bumpIteration(s, "fix"), "fix"), "fix");
  s = recordVisit(s, "fix", { ok: false, log: "> Task :test FAILED\nBUILD FAILED", output: {}, commits: [] });
  return markBlocked(s);
};

const WT = "/repo/.sous/worktrees/feature-1-test";

describe("blockedComment", () => {
  it("names the step, iteration, eval tail of the current scope, worktree and how to resume", () => {
    expect(blockedComment(blocked(), WT)).toBe(
      [
        "Blocked in `fix` after 3 iterations.",
        "",
        "Last eval:",
        "```",
        "> Task :test FAILED",
        "BUILD FAILED",
        "```",
        "",
        `Worktree kept at \`${WT}\` on \`feature/1-test\`.`,
        "Fix things by hand there, then run `sous run 1` again; it re-enters at this step's eval.",
      ].join("\n"),
    );
  });

  it("omits the eval block when the step has no record in the current scope", () => {
    const session = setCurrent(recordVisit(fresh(), "build", { ok: true, log: "x", output: {}, commits: [] }), "next-work");
    const text = blockedComment(session, "/wt");
    expect(text).toContain("Blocked in `next-work` after 0 iterations.");
    expect(text).not.toContain("Last eval");
    expect(blockedComment(bumpIteration(session, "next-work"), "/wt")).toContain("after 1 iteration.");
  });
  it("quotes the step's last summary when the step has no eval log, so a fix block from a module step says why", () => {
    let s = bumpIteration(setCurrent(fresh(), "pull-request"), "pull-request");
    s = markBlocked(recordVisit(s, "pull-request", { ok: true, log: "", output: {}, commits: [], summary: "PR closed without merge: https://example.test/pr/3" }), "fix");
    expect(blockedComment(s, WT)).toBe(
      [
        "Blocked in `pull-request` after 1 iteration.",
        "",
        "PR closed without merge: https://example.test/pr/3",
        "",
        `Worktree kept at \`${WT}\` on \`feature/1-test\`.`,
        "Fix things by hand there, then run `sous run 1` again; it re-enters at this step's eval.",
      ].join("\n"),
    );
  });
});

describe("the comment of a decision block", () => {
  /** Waiting in `pull-request` after it opened a PR. */
  const waiting = (): Session => {
    const s = setCurrent(fresh(), "pull-request");
    return markBlocked(recordVisit(s, "pull-request", { ok: true, log: "", output: {}, commits: [], summary: "awaiting review: https://example.test/pr/3" }), "decision");
  };

  it("quotes the step's last summary, names the worktree when nothing was pushed, and how it resumes", () => {
    expect(blockedComment(waiting(), WT)).toBe(
      [
        "Waiting in `pull-request`: awaiting review: https://example.test/pr/3",
        "",
        `Worktree kept at \`${WT}\` on \`feature/1-test\`.`,
        "`sous watch` re-checks it every 10 minutes; set `sous:ready` or run `sous run 1` to re-enter it now.",
      ].join("\n"),
    );
  });

  it("names the pushed branch in place of the worktree, the daemon's interval and the labels prefix", () => {
    expect(blockedComment(waiting(), WT, { remote: "origin", branch: "feature/1-test" }, { recheckMinutes: 1, labels: "bot" })).toBe(
      ["Waiting in `pull-request`: awaiting review: https://example.test/pr/3", "", "Branch pushed to `origin/feature/1-test`.", "`sous watch` re-checks it every 1 minute; set `bot:ready` or run `sous run 1` to re-enter it now."].join("\n"),
    );
  });

  it("keeps the worktree and the push error when the push failed; without a re-check it says only how to re-enter", () => {
    const text = blockedComment(waiting(), WT, { remote: "origin", branch: "feature/1-test", error: "denied" }, { recheckMinutes: 0, labels: "sous" });
    expect(text).toContain(`Worktree kept at \`${WT}\``);
    expect(text).toContain("Pushing the branch to `origin` failed");
    expect(text.split("\n").at(-1)).toBe("Set `sous:ready` or run `sous run 1` to re-enter it now.");
  });

  it("reads Waiting in the step alone when the step left no summary", () => {
    expect(blockedComment(markBlocked(setCurrent(fresh(), "wait"), "decision"), WT).split("\n")[0]).toBe("Waiting in `wait`.");
  });

  it("keeps the fix shape for a block of kind fix", () => {
    expect(blockedComment(markBlocked(blocked(), "fix"), WT)).toBe(blockedComment(blocked(), WT));
    expect(blockedComment(blocked(), WT)).toMatch(/^Blocked in `fix` after 3 iterations\./);
  });
});

describe("the remote branch in the comments", () => {
  it("names the remote branch a pushed block went to, before how to resume", () => {
    const lines = blockedComment(blocked(), WT, { remote: "origin", branch: "feature/1-test" }).split("\n");
    expect(lines.slice(-3)).toEqual([
      `Worktree kept at \`${WT}\` on \`feature/1-test\`.`,
      "Branch pushed to `origin/feature/1-test`; work on it from anywhere, the re-entry fast-forwards to it.",
      "Fix things by hand there, then run `sous run 1` again; it re-enters at this step's eval.",
    ]);
  });

  it("carries the push's error when the push failed, and no pushed-branch line", () => {
    const text = blockedComment(blocked(), WT, { remote: "origin", branch: "feature/1-test", error: "! [rejected] fetch first\n" });
    expect(text).toContain(["Pushing the branch to `origin` failed, so it is on this machine only:", "```", "! [rejected] fetch first", "```"].join("\n"));
    expect(text).not.toContain("Branch pushed");
  });

  it("names both heads of a diverged branch and asks for a hand reconciliation", () => {
    expect(divergedComment(blocked(), WT, { remote: "origin", branch: "feature/1-test", local: "aaa111", remoteHead: "bbb222" })).toBe(
      [
        "Blocked before re-entering `fix`: `feature/1-test` diverged from `origin/feature/1-test`.",
        "",
        `- local (\`${WT}\`): \`aaa111\``,
        "- remote (`origin/feature/1-test`): `bbb222`",
        "",
        "Each holds commits the other lacks, and sous changes neither. Reconcile them by hand (merge or rebase in the worktree and push, or reset one side to the other),",
        "then run `sous run 1` again.",
      ].join("\n"),
    );
  });
});

describe("createLifecycle", () => {
  const setup = (mode: LifecycleMode = "core") => {
    const tracker = fakeTracker({ issues: [issue({ id: "1", labels: ["type:task"] })] });
    return { tracker, lifecycle: createLifecycle({ tracker, issue: "1", mode }) };
  };

  it("core: claims for the branch, blocks with the comment, closes", async () => {
    const { tracker, lifecycle } = setup();
    await lifecycle.claim("feature/1-test");
    expect(tracker.claims).toEqual([{ issue: "1", branch: "feature/1-test" }]);
    expect(tracker.issues.get("1")?.labels).toEqual(["type:task", "sous:running"]);

    await lifecycle.block(blocked(), WT);
    expect(tracker.issues.get("1")?.labels).toEqual(["type:task", "sous:blocked"]);
    expect(tracker.posted).toEqual([{ issue: "1", body: expect.stringContaining("Blocked in `fix`") }]);

    await lifecycle.claim("feature/1-test");
    expect(tracker.issues.get("1")?.labels).toEqual(["type:task", "sous:running"]);

    await lifecycle.close();
    expect(tracker.issues.get("1")?.state).toBe("closed");
    expect(tracker.posted).toHaveLength(1);
  });

  it("core: posts a block comment once per kind and text, recording it; a repeat sets the blocked label alone", async () => {
    const { tracker, lifecycle } = setup();
    const first = await lifecycle.block(markBlocked(blocked(), "decision"), WT);
    expect(tracker.posted).toHaveLength(1);
    expect(first.lastBlock).toEqual({ kind: "decision", comment: tracker.posted[0]?.body });

    await lifecycle.claim("feature/1-test");
    const again = await lifecycle.block(first, WT);
    expect(tracker.posted).toHaveLength(1);
    expect(again).toBe(first);
    expect(tracker.issues.get("1")?.labels).toEqual(["type:task", "sous:blocked"]);

    const fix = await lifecycle.block({ ...first, blockedKind: "fix" }, WT);
    expect(tracker.posted).toHaveLength(2);
    expect(fix.lastBlock?.kind).toBe("fix");
  });

  it("core: a diverged re-entry blocks as a fix", async () => {
    const { lifecycle } = setup();
    const after = await lifecycle.diverged(markBlocked(blocked(), "decision"), WT, { remote: "origin", branch: "feature/1-test", local: "a", remoteHead: "b" });
    expect(after.blockedKind).toBe("fix");
  });

  it("steps: writes nothing at all", async () => {
    const { tracker, lifecycle } = setup("steps");
    await lifecycle.claim("feature/1-test");
    await lifecycle.block(blocked(), WT);
    await lifecycle.diverged(blocked(), WT, { remote: "origin", branch: "feature/1-test", local: "a", remoteHead: "b" });
    await lifecycle.close();
    expect(tracker.claims).toEqual([]);
    expect(tracker.posted).toEqual([]);
    expect(tracker.issues.get("1")).toMatchObject({ state: "open", labels: ["type:task"] });
  });
});
