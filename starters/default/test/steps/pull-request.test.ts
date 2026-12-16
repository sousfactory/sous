import { describe, expect, it } from "vitest";
import type { Event, ExecResult } from "sous-factory";
import { BRANCH, ctxOf, fail, fakeGit, fakeSandbox, ok, REPO, type FakeGitState } from "sous-factory/testing";
import pullRequest, { autoMergeCommand, createCommand, fetchPullHeadCommand, listCommand, mergeCommand, reviewCommentsCommand, reviewsCommand, reviewText, shellQuote } from "../../steps/pull-request/run.js";

const URL = "https://github.com/acme/app/pull/7";
const MESSAGE = "feat(#1): Test issue";
const LIST = listCommand(BRANCH, "main");
const WORKTREE = "/tmp/worktree";

type Pr = Record<string, unknown>;
const pr = (fields: Pr = {}): Pr => ({ number: 7, url: URL, state: "OPEN", mergedAt: null, mergeCommit: null, reviewDecision: "", autoMergeRequest: null, mergeStateStatus: "CLEAN", headRefOid: "sha0", ...fields });
const listed = (...prs: Pr[]): ExecResult => ok(JSON.stringify(prs));

const minor: Event = {
  type: "output",
  at: "2026-10-02T09:00:00.000Z",
  spanId: "r1-1",
  step: "review-full",
  iteration: 1,
  scope: "1",
  envelope: { summary: "s", commits: [], output: { verdict: "findings", findings: [{ severity: "minor", file: "src/a.ts", line: 3, message: "small thing" }] } },
  eval: { ok: true, logTail: "" },
};

/** The remote holds the branch at the worktree's head unless told otherwise: nothing to push. */
const setup = (exec: Record<string, ExecResult | ExecResult[]>, git: Partial<FakeGitState> = {}, remote: string | null = "origin") => {
  const sandbox = fakeSandbox({ worktreePath: WORKTREE, branch: BRANCH, exec });
  return ctxOf({
    sandbox,
    git: fakeGit({ existing: ["main", BRANCH], branches: { [WORKTREE]: BRANCH }, remoteHeads: { [BRANCH]: "sha0" }, ...git }),
    workProgress: { "1": { state: "open", commits: [] }, "14": { state: "done", commits: ["a", "b"] } },
    events: [minor],
    ...(remote !== null ? { remote } : {}),
  });
};

describe("pull-request", () => {
  it("refuses without ctx.remote, naming the setting, before touching anything", async () => {
    const f = setup({}, {}, null);
    await expect(pullRequest(f.ctx, { baseBranch: "main" })).rejects.toThrow(/remote: in sous\.yaml/);
    expect(f.sandbox.execs).toEqual([]);
    expect(f.git.calls).toEqual([]);
  });

  it("first visit: pushes the branch, opens a squash PR with the merge message and comment details, enables auto-merge, comments the URL and answers open", async () => {
    const body = ["For #1.", "", "Sub-issues:", "- 14: done, 2 commits", "", "Minor review findings (logged, not fixed):", "- minor src/a.ts:3 small thing"].join("\n");
    const create = createCommand(BRANCH, "main", MESSAGE, body);
    const f = setup({ [LIST]: listed(), [create]: ok(`Creating pull request\n${URL}\n`) }, { remoteHeads: {} });

    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });

    expect(out).toEqual({ summary: `awaiting review: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7, autoMerge: true } });
    expect(f.git.calls).toEqual([`push(${WORKTREE}, ${BRANCH}, origin)`]);
    expect(f.git.pushed).toEqual([{ remote: "origin", branch: BRANCH, sha: "sha0" }]);
    expect(f.sandbox.execs).toEqual([LIST, create, autoMergeCommand(7, MESSAGE)]);
    expect(LIST).toBe(`gh pr list --head '${BRANCH}' --base 'main' --state all --limit 1 --json number,url,state,mergedAt,mergeCommit,reviewDecision,autoMergeRequest,mergeStateStatus,headRefOid`);
    expect(create).toBe(`gh pr create --head '${BRANCH}' --base 'main' --title 'feat(#1): Test issue' --body ${shellQuote(body)}`);
    expect(create).not.toMatch(/close[sd]?\b|fix(e[sd])?\s+#|resolve[sd]?\b/i);
    expect(autoMergeCommand(7, MESSAGE)).toBe("gh pr merge 7 --auto --squash --subject 'feat(#1): Test issue'");
    expect(f.tracker.posted).toEqual([{ issue: "1", body: `Pull request opened: ${URL} (squash auto-merge on)` }]);
    expect(f.tracker.issues.get("1")?.labels).toEqual([]);
  });

  it("first visit on a repository that refuses auto-merge records it and goes on", async () => {
    const f = setup({ [LIST]: listed(), [autoMergeCommand(7, MESSAGE)]: fail("auto-merge is not allowed for this repository") }, { remoteHeads: {} });
    const sandbox = f.sandbox;
    // Any gh pr create answers the URL: the body is pinned in the test above.
    const exec = sandbox.exec.bind(sandbox);
    sandbox.exec = async (command, options) => (command.startsWith("gh pr create") ? (await exec(command, options), ok(URL)) : exec(command, options));

    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out.output).toEqual({ state: "open", url: URL, number: 7, autoMerge: false });
    expect(f.tracker.posted).toEqual([{ issue: "1", body: `Pull request opened: ${URL}` }]);
  });

  it("fails naming gh when the PR cannot be read", async () => {
    const f = setup({ [LIST]: fail("gh: not logged in") });
    await expect(pullRequest(f.ctx, { baseBranch: "main" })).rejects.toThrow("pull-request: gh pr list failed (exit 1): gh: not logged in");
  });

  it("merged: fast-forwards the local base from the remote and cleans up under the lock, labels, comments and answers merged", async () => {
    const f = setup({ [LIST]: listed(pr({ state: "MERGED", mergedAt: "2026-12-16T10:00:00Z", mergeCommit: { oid: "m123456789" } })) });

    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });

    expect(out).toEqual({ summary: `merged ${URL} into main as m123456`, commits: ["m123456789"], output: { state: "merged", url: URL, number: 7 } });
    expect(f.locked).toEqual([
      `currentBranch(${REPO})`,
      `isDirty(${REPO})`,
      `fastForward(${REPO}, main, origin)`,
      `removeWorktree(${REPO}, ${WORKTREE})`,
      `branchExists(${REPO}, ${BRANCH})`,
      `deleteBranch(${REPO}, ${BRANCH}, true)`,
    ]);
    // The worktree's head is the one GitHub merged: nothing local is lost by the clean-up.
    expect(f.git.calls).toEqual([`headSha(${WORKTREE})`, ...f.locked]);
    expect(f.sandbox.closed).toBe(true);
    expect(f.tracker.issues.get("1")).toMatchObject({ state: "open", labels: ["sous:merged"] });
    expect(f.tracker.posted).toEqual([
      { issue: "1", body: [`Merged ${URL} into \`main\` as m123456: \`feat(#1): Test issue\``, "", "Sub-issues:", "- 14: done, 2 commits", "", "Minor review findings (logged, not fixed):", "- minor src/a.ts:3 small thing"].join("\n") },
    ]);
    expect(f.done).toEqual([{ work: "1", commits: ["m123456789"] }]);
    expect(f.sandbox.execs).toEqual([LIST]);
  });

  it.each([
    [{ diverged: true }, "pull-request: refusing to merge: main has diverged from origin/main; reconcile them in /repo and run again"],
    [{ dirty: new Set([REPO]) }, `pull-request: refusing to merge: the main checkout at ${REPO} has uncommitted changes`],
    [{ branches: { [REPO]: "feature/other", [WORKTREE]: BRANCH } }, `pull-request: refusing to merge: ${REPO} has feature/other checked out, not main`],
  ] as [Partial<FakeGitState>, string][])("merged on a base the checkout cannot take refuses as merge does and cleans nothing up", async (git, message) => {
    const f = setup({ [LIST]: listed(pr({ state: "MERGED", mergeCommit: { oid: "m1" } })) }, git);
    await expect(pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" })).rejects.toThrow(message);
    expect(f.sandbox.closed).toBe(false);
    expect(f.git.removedWorktrees).toEqual([]);
    expect(f.tracker.issues.get("1")?.labels).toEqual([]);
    expect(f.tracker.posted).toEqual([]);
  });

  it("approved without an auto-merge request: squash-merges through gh, then does the merged bookkeeping", async () => {
    const f = setup({ [LIST]: [listed(pr({ reviewDecision: "APPROVED" })), listed(pr({ state: "MERGED", reviewDecision: "APPROVED", mergeCommit: { oid: "m2" } }))] });

    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });

    expect(f.sandbox.execs).toEqual([LIST, mergeCommand(7, MESSAGE), LIST]);
    expect(mergeCommand(7, MESSAGE)).toBe("gh pr merge 7 --squash --subject 'feat(#1): Test issue'");
    expect(out.output).toEqual({ state: "merged", url: URL, number: 7 });
    expect(f.git.calls).toContain(`fastForward(${REPO}, main, origin)`);
    expect(f.tracker.issues.get("1")?.labels).toEqual(["sous:merged"]);
  });

  it("approved with auto-merge pending answers open and merges nothing", async () => {
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "APPROVED", autoMergeRequest: { mergeMethod: "SQUASH" } })) });
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out).toEqual({ summary: `approved, auto-merge pending: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7 } });
    expect(f.sandbox.execs).toEqual([LIST]);
    expect(f.git.pushed).toEqual([]);
  });

  it("changes requested against the current head: answers changes with the latest such review's body and one path:line line per comment", async () => {
    const reviews = [
      { id: 1, state: "CHANGES_REQUESTED", body: "old", commit_id: "sha0" },
      { id: 2, state: "COMMENTED", body: "a thought", commit_id: "sha0" },
      { id: 3, state: "CHANGES_REQUESTED", body: "Please rename.\n", commit_id: "sha0" },
    ];
    const comments = [
      { path: "src/a.ts", line: 4, body: "call it total" },
      { path: "src/b.ts", line: null, original_line: 9, body: "outdated but meant" },
    ];
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "CHANGES_REQUESTED" })), [reviewsCommand(7)]: ok(JSON.stringify(reviews)), [reviewCommentsCommand(7, 3)]: ok(JSON.stringify(comments)) });

    const out = await pullRequest(f.ctx, { baseBranch: "main" });

    const review = "Please rename.\nsrc/a.ts:4 call it total\nsrc/b.ts:9 outdated but meant";
    expect(out).toEqual({ summary: `changes requested on ${URL}`, commits: [], output: { state: "changes", url: URL, number: 7, review } });
    expect(f.sandbox.execs).toEqual([LIST, "gh api 'repos/{owner}/{repo}/pulls/7/reviews?per_page=100'", "gh api 'repos/{owner}/{repo}/pulls/7/reviews/3/comments?per_page=100'"]);
  });

  it("a changes-requested review written against an older head waits for the reviewer: open", async () => {
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "CHANGES_REQUESTED" })), [reviewsCommand(7)]: ok(JSON.stringify([{ id: 3, state: "CHANGES_REQUESTED", body: "x", commit_id: "older" }])) });
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out).toEqual({ summary: `awaiting review: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7 } });
  });

  it("plain comments without a review decision answer open and start no fix round", async () => {
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "REVIEW_REQUIRED" })) });
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out.output).toEqual({ state: "open", url: URL, number: 7 });
    expect(f.sandbox.execs).toEqual([LIST]);
  });

  it("a PR that conflicts with the base fast-forwards the local base from the remote under the lock, so sync merges what moved there, and answers stale", async () => {
    const f = setup({ [LIST]: listed(pr({ mergeStateStatus: "DIRTY" })) });
    expect(await pullRequest(f.ctx, { baseBranch: "main" })).toEqual({ summary: `${URL} conflicts with main; syncing`, commits: [], output: { state: "stale", url: URL, number: 7 } });
    expect(f.locked).toEqual([`currentBranch(${REPO})`, `isDirty(${REPO})`, `fastForward(${REPO}, main, origin)`, `isAncestor(${REPO}, main, ${BRANCH})`]);
  });

  it("a PR GitHub still reports conflicting while the branch already holds the remote base answers open: syncing again would change nothing", async () => {
    const f = setup({ [LIST]: listed(pr({ mergeStateStatus: "DIRTY" })) }, { ancestors: new Set([`main..${BRANCH}`]) });
    expect(await pullRequest(f.ctx, { baseBranch: "main" })).toEqual({ summary: `awaiting review: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7 } });
    expect(f.git.calls).toContain(`fastForward(${REPO}, main, origin)`);
  });

  it("a stale answer refuses as merge does when the local base diverged from the remote", async () => {
    const f = setup({ [LIST]: listed(pr({ mergeStateStatus: "DIRTY" })) }, { diverged: true });
    await expect(pullRequest(f.ctx, { baseBranch: "main" })).rejects.toThrow("pull-request: refusing to merge: main has diverged from origin/main");
  });

  it("a PR merged without commits the branch holds locally cleans nothing up and answers unlanded, naming both heads", async () => {
    const f = setup({ [LIST]: listed(pr({ state: "MERGED", mergeCommit: { oid: "m1" }, headRefOid: "before-fix" })) });
    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });
    expect(out).toEqual({
      summary: `${URL} was merged at before-fix, but ${BRANCH} is at sha0 with commits the PR never had; open a new PR for them or drop them`,
      commits: [],
      output: { state: "unlanded", url: URL, number: 7 },
    });
    expect(f.sandbox.closed).toBe(false);
    expect(f.git.calls.some((c) => /removeWorktree|deleteBranch|fastForward/.test(c))).toBe(false);
    expect(f.tracker.issues.get("1")?.labels).toEqual([]);
    expect(f.tracker.posted).toEqual([]);
    expect(f.done).toEqual([]);
  });

  it("a PR merged with commits a human added on GitHub, the worktree behind them, is landed: fetches the PR head and does the merged bookkeeping", async () => {
    const fetch = fetchPullHeadCommand("origin", 7);
    const f = setup({ [LIST]: listed(pr({ state: "MERGED", mergeCommit: { oid: "m1" }, headRefOid: "suggestion" })) }, { ancestors: new Set(["sha0..suggestion"]) });
    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });
    expect(out.output).toEqual({ state: "merged", url: URL, number: 7 });
    expect(fetch).toBe("git fetch --quiet 'origin' 'refs/pull/7/head'");
    expect(f.sandbox.execs).toEqual([LIST, fetch]);
    expect(f.git.calls.slice(0, 2)).toEqual([`headSha(${WORKTREE})`, `isAncestor(${WORKTREE}, sha0, suggestion)`]);
    expect(f.git.removedWorktrees).toEqual([WORKTREE]);
    expect(f.tracker.issues.get("1")?.labels).toEqual(["sous:merged"]);
  });

  it("a PR closed without merge answers closed", async () => {
    const f = setup({ [LIST]: listed(pr({ state: "CLOSED" })) });
    expect(await pullRequest(f.ctx, { baseBranch: "main" })).toEqual({ summary: `PR closed without merge: ${URL}`, commits: [], output: { state: "closed", url: URL, number: 7 } });
    expect(f.git.calls).toEqual([]);
    expect(f.tracker.posted).toEqual([]);
  });

  it("after a fix round, pushes the branch ahead of the remote so the same PR updates, and answers open even under the old changes request", async () => {
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "CHANGES_REQUESTED", mergeStateStatus: "DIRTY" })) }, { remoteHeads: { [BRANCH]: "before-fix" } });
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out).toEqual({ summary: `awaiting review: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7 } });
    expect(f.git.calls).toEqual([`headSha(${WORKTREE})`, `remoteHead(${WORKTREE}, ${BRANCH}, origin)`, `push(${WORKTREE}, ${BRANCH}, origin)`]);
    expect(f.sandbox.execs).toEqual([LIST]);
  });

  it("approved with auto-merge pending still pushes a branch that is ahead", async () => {
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "APPROVED", autoMergeRequest: {} })) }, { remoteHeads: { [BRANCH]: "before" } });
    expect((await pullRequest(f.ctx, { baseBranch: "main" })).summary).toBe(`approved, auto-merge pending: ${URL}`);
    expect(f.git.pushed).toHaveLength(1);
  });

  it("never force-pushes, rebases or deletes the remote branch, whatever the PR's state", async () => {
    const all = [pr(), pr({ state: "MERGED", mergeCommit: { oid: "m" } }), pr({ reviewDecision: "APPROVED" }), pr({ mergeStateStatus: "DIRTY" })];
    for (const p of all) {
      const f = setup({ [LIST]: [listed(p), listed({ ...p, state: "MERGED", mergeCommit: { oid: "m" } })] }, { remoteHeads: { [BRANCH]: "behind" } });
      await pullRequest(f.ctx, { baseBranch: "main" });
      for (const command of f.sandbox.execs) expect(command).not.toMatch(/--force|rebase|--delete-branch|git push/);
      expect(f.git.calls.some((c) => /reset|rebase/.test(c))).toBe(false);
    }
  });

  it("reviewText leaves out an empty review body and a missing line", () => {
    expect(reviewText({ body: "" }, [{ path: "a.ts", body: "x" }])).toBe("a.ts x");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});
