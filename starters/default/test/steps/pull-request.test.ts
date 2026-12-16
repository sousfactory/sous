import { describe, expect, it } from "vitest";
import type { Event, ExecResult } from "sous-factory";
import { BRANCH, ctxOf, fail, fakeGit, fakeSandbox, ok, REPO, type FakeGitState } from "sous-factory/testing";
import pullRequest, { autoMergeCommand, createCommand, fetchPullHeadCommand, listCommand, mergeCommand, parseRepo, remoteUrlCommand, reviewCommentsCommand, reviewsCommand, reviewText, shellQuote, type Repo } from "../../steps/pull-request/run.js";

const URL = "https://github.com/acme/app/pull/7";
const MESSAGE = "feat(#1): Test issue";
const ACME: Repo = { host: "github.com", owner: "acme", name: "app" };
const LIST = listCommand(ACME, BRANCH, "main");
const GET_URL = remoteUrlCommand("origin");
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

/** This step's answer on an earlier visit, as the run's event log holds it. */
const answered = (output: Record<string, unknown>, iteration = 1, step = "pull-request"): Event => ({
  type: "output",
  at: "2026-10-02T10:00:00.000Z",
  spanId: `r1-${iteration + 1}`,
  step,
  iteration,
  scope: "1",
  envelope: { summary: "s", commits: [], output: { url: URL, number: 7, ...output } },
  eval: { ok: true, logTail: "" },
});
/** The visit that opened the PR and announced it. */
const OPENED = answered({ state: "open", autoMerge: true });

/**
 * The remote holds the branch at the worktree's head unless told otherwise: nothing to push. `origin` points to
 * acme/app; the run already opened the PR and recorded it, unless `events` says otherwise.
 */
const setup = (exec: Record<string, ExecResult | ExecResult[]>, git: Partial<FakeGitState> & { existing?: string[] } = {}, remote: string | null = "origin", events: Event[] = [minor, OPENED]) => {
  const sandbox = fakeSandbox({ worktreePath: WORKTREE, branch: BRANCH, exec: { [GET_URL]: ok("git@github.com:acme/app.git\n"), ...exec } });
  return ctxOf({
    sandbox,
    git: fakeGit({ existing: ["main", BRANCH], branches: { [WORKTREE]: BRANCH }, remoteHeads: { [BRANCH]: "sha0" }, ...git }),
    workProgress: { "1": { state: "open", commits: [] }, "14": { state: "done", commits: ["a", "b"] } },
    events,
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
    const create = createCommand(ACME, BRANCH, "main", MESSAGE, body);
    const f = setup({ [LIST]: listed(), [create]: ok(`Creating pull request\n${URL}\n`) }, { remoteHeads: {} }, "origin", [minor]);

    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });

    expect(out).toEqual({ summary: `awaiting review: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7, autoMerge: true } });
    expect(f.git.calls).toEqual([`push(${WORKTREE}, ${BRANCH}, origin)`]);
    expect(f.git.pushed).toEqual([{ remote: "origin", branch: BRANCH, sha: "sha0" }]);
    expect(f.sandbox.execs).toEqual([GET_URL, LIST, create, autoMergeCommand(ACME, 7, MESSAGE)]);
    expect(LIST).toBe(`gh pr list --repo 'acme/app' --head '${BRANCH}' --base 'main' --state all --limit 1 --json number,url,state,mergedAt,mergeCommit,reviewDecision,autoMergeRequest,mergeStateStatus,headRefOid`);
    expect(create).toBe(`gh pr create --repo 'acme/app' --head '${BRANCH}' --base 'main' --title 'feat(#1): Test issue' --body ${shellQuote(body)}`);
    expect(create).not.toMatch(/close[sd]?\b|fix(e[sd])?\s+#|resolve[sd]?\b/i);
    expect(autoMergeCommand(ACME, 7, MESSAGE)).toBe("gh pr merge 7 --repo 'acme/app' --auto --squash --subject 'feat(#1): Test issue'");
    expect(f.tracker.posted).toEqual([{ issue: "1", body: `Pull request opened: ${URL} (squash auto-merge on)` }]);
    expect(f.tracker.issues.get("1")?.labels).toEqual([]);
  });

  it("first visit on a repository that refuses auto-merge records it and goes on", async () => {
    const f = setup({ [LIST]: listed(), [autoMergeCommand(ACME, 7, MESSAGE)]: fail("auto-merge is not allowed for this repository") }, { remoteHeads: {} }, "origin", [minor]);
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
    expect(f.git.calls).toEqual([`branchExists(${REPO}, ${BRANCH})`, `headSha(${WORKTREE})`, ...f.locked]);
    expect(f.sandbox.closed).toBe(true);
    expect(f.tracker.issues.get("1")).toMatchObject({ state: "open", labels: ["sous:merged"] });
    expect(f.tracker.posted).toEqual([
      { issue: "1", body: [`Merged ${URL} into \`main\` as m123456: \`feat(#1): Test issue\``, "", "Sub-issues:", "- 14: done, 2 commits", "", "Minor review findings (logged, not fixed):", "- minor src/a.ts:3 small thing"].join("\n") },
    ]);
    expect(f.done).toEqual([{ work: "1", commits: ["m123456789"] }]);
    expect(f.sandbox.execs).toEqual([GET_URL, LIST]);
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

    expect(f.sandbox.execs).toEqual([GET_URL, LIST, mergeCommand(ACME, 7, MESSAGE), LIST]);
    expect(mergeCommand(ACME, 7, MESSAGE)).toBe("gh pr merge 7 --repo 'acme/app' --squash --subject 'feat(#1): Test issue'");
    expect(out.output).toEqual({ state: "merged", url: URL, number: 7 });
    expect(f.git.calls).toContain(`fastForward(${REPO}, main, origin)`);
    expect(f.tracker.issues.get("1")?.labels).toEqual(["sous:merged"]);
  });

  it("approved with auto-merge pending answers open and merges nothing", async () => {
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "APPROVED", autoMergeRequest: { mergeMethod: "SQUASH" } })) });
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out).toEqual({ summary: `approved, auto-merge pending: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7 } });
    expect(f.sandbox.execs).toEqual([GET_URL, LIST]);
    expect(f.git.pushed).toEqual([]);
  });

  it("changes requested: answers changes with the latest such review's body, one path:line line per comment and its id", async () => {
    const reviews = [
      { id: 1, state: "CHANGES_REQUESTED", body: "old", commit_id: "older" },
      { id: 2, state: "COMMENTED", body: "a thought", commit_id: "sha0" },
      { id: 3, state: "CHANGES_REQUESTED", body: "Please rename.\n", commit_id: "older" },
    ];
    const comments = [
      { path: "src/a.ts", line: 4, body: "call it total" },
      { path: "src/b.ts", line: null, original_line: 9, body: "outdated but meant" },
    ];
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "CHANGES_REQUESTED" })), [reviewsCommand(ACME, 7)]: ok(JSON.stringify(reviews)), [reviewCommentsCommand(ACME, 7, 3)]: ok(JSON.stringify(comments)) });

    const out = await pullRequest(f.ctx, { baseBranch: "main" });

    const review = "Please rename.\nsrc/a.ts:4 call it total\nsrc/b.ts:9 outdated but meant";
    expect(out).toEqual({ summary: `changes requested on ${URL}`, commits: [], output: { state: "changes", url: URL, number: 7, review, reviewId: 3 } });
    expect(f.sandbox.execs).toEqual([GET_URL, LIST, "gh api 'repos/acme/app/pulls/7/reviews?per_page=100'", "gh api 'repos/acme/app/pulls/7/reviews/3/comments?per_page=100'"]);
  });

  it("a changes-requested review the run already answered waits for the reviewer, whatever head it was left on: open; a new review answers changes again", async () => {
    const reviews = [{ id: 3, state: "CHANGES_REQUESTED", body: "x", commit_id: "sha0" }];
    const exec = { [LIST]: listed(pr({ reviewDecision: "CHANGES_REQUESTED" })), [reviewsCommand(ACME, 7)]: ok(JSON.stringify(reviews)) };
    const events = [minor, OPENED, answered({ state: "changes", review: "x", reviewId: 3 }, 2), answered({ state: "open" }, 3)];
    const f = setup(exec, {}, "origin", events);
    expect(await pullRequest(f.ctx, { baseBranch: "main" })).toEqual({ summary: `awaiting review: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7 } });
    expect(f.sandbox.execs).toEqual([GET_URL, LIST, reviewsCommand(ACME, 7)]);

    reviews.push({ id: 4, state: "CHANGES_REQUESTED", body: "Still wrong.", commit_id: "sha0" });
    const again = setup({ ...exec, [reviewsCommand(ACME, 7)]: ok(JSON.stringify(reviews)), [reviewCommentsCommand(ACME, 7, 4)]: ok("[]") }, {}, "origin", events);
    expect((await pullRequest(again.ctx, { baseBranch: "main" })).output).toEqual({ state: "changes", url: URL, number: 7, review: "Still wrong.", reviewId: 4 });
  });

  it("plain comments without a review decision answer open and start no fix round", async () => {
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "REVIEW_REQUIRED" })) });
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out.output).toEqual({ state: "open", url: URL, number: 7 });
    expect(f.sandbox.execs).toEqual([GET_URL, LIST]);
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
    expect(f.sandbox.execs).toEqual([GET_URL, LIST, fetch]);
    expect(f.git.calls.slice(0, 3)).toEqual([`branchExists(${REPO}, ${BRANCH})`, `headSha(${WORKTREE})`, `isAncestor(${WORKTREE}, sha0, suggestion)`]);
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
    expect(f.sandbox.execs).toEqual([GET_URL, LIST]);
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

  it("approved, but GitHub refuses the merge: answers open naming the refusal and the PR, merges and cleans up nothing", async () => {
    const refusal = "X Pull request acme/app#7 is not mergeable: the base branch policy prohibits the merge.";
    const f = setup({ [LIST]: listed(pr({ reviewDecision: "APPROVED", mergeStateStatus: "BLOCKED" })), [mergeCommand(ACME, 7, MESSAGE)]: fail(refusal) });
    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });
    expect(out).toEqual({ summary: `GitHub refused to merge ${URL}: ${refusal}`, commits: [], output: { state: "open", url: URL, number: 7 } });
    expect(f.sandbox.execs).toEqual([GET_URL, LIST, mergeCommand(ACME, 7, MESSAGE)]);
    expect(f.git.removedWorktrees).toEqual([]);
    expect(f.tracker.issues.get("1")?.labels).toEqual([]);
  });

  it("names the repository of ctx.remote in every gh command, a fork that is not origin's, on GitHub Enterprise too", async () => {
    const fork: Repo = { host: "github.com", owner: "me", name: "app-fork" };
    const reviews = [{ id: 5, state: "CHANGES_REQUESTED", body: "no", commit_id: "x" }];
    const f = setup(
      {
        [remoteUrlCommand("fork")]: ok("git@github.com:me/app-fork.git\n"),
        [listCommand(fork, BRANCH, "main")]: listed(pr({ reviewDecision: "CHANGES_REQUESTED" })),
        [reviewsCommand(fork, 7)]: ok(JSON.stringify(reviews)),
        [reviewCommentsCommand(fork, 7, 5)]: ok("[]"),
      },
      {},
      "fork",
    );
    expect((await pullRequest(f.ctx, { baseBranch: "main" })).output).toMatchObject({ state: "changes", reviewId: 5 });
    expect(f.sandbox.execCalls[0]).toEqual({ command: "git remote get-url 'fork'", cwd: REPO });
    const gh = f.sandbox.execs.filter((c) => c.startsWith("gh "));
    expect(gh).toHaveLength(3);
    for (const command of gh) expect(command).toMatch(/--repo 'me\/app-fork'|'repos\/me\/app-fork\//);

    const ghe: Repo = { host: "git.acme.io", owner: "team", name: "app" };
    expect(listCommand(ghe, BRANCH, "main")).toContain("--repo 'git.acme.io/team/app'");
    expect(mergeCommand(ghe, 7, MESSAGE)).toContain("--repo 'git.acme.io/team/app'");
    expect(reviewsCommand(ghe, 7)).toBe("gh api --hostname 'git.acme.io' 'repos/team/app/pulls/7/reviews?per_page=100'");
  });

  it.each([
    ["https://github.com/acme/app.git", { host: "github.com", owner: "acme", name: "app" }],
    ["https://x-access-token:t@github.com/acme/app", { host: "github.com", owner: "acme", name: "app" }],
    ["ssh://git@github.com:22/acme/app.git", { host: "github.com", owner: "acme", name: "app" }],
    ["git@git.acme.io:team/app.git\n", { host: "git.acme.io", owner: "team", name: "app" }],
    ["/srv/git/app.git", undefined],
    ["https://github.com/acme", undefined],
  ])("parseRepo(%s)", (url, repo) => {
    expect(parseRepo(url)).toEqual(repo);
  });

  it("fails naming the remote and its URL when the URL names no owner and repository", async () => {
    const f = setup({ [GET_URL]: ok("/srv/git/app.git\n") });
    await expect(pullRequest(f.ctx, { baseBranch: "main" })).rejects.toThrow("pull-request: cannot tell the GitHub repository of remote origin from its URL: /srv/git/app.git");
    expect(f.sandbox.execs).toEqual([GET_URL]);
  });

  it("an open PR the run never recorded (a crash after gh pr create): turns on auto-merge and posts the link once, answers open with autoMerge, creating nothing and pushing nothing the remote holds", async () => {
    const f = setup({ [LIST]: listed(pr()) }, {}, "origin", [minor]);
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out).toEqual({ summary: `awaiting review: ${URL}`, commits: [], output: { state: "open", url: URL, number: 7, autoMerge: true } });
    expect(f.sandbox.execs).toEqual([GET_URL, LIST, autoMergeCommand(ACME, 7, MESSAGE)]);
    expect(f.git.pushed).toEqual([]);
    expect(f.tracker.posted).toEqual([{ issue: "1", body: `Pull request opened: ${URL} (squash auto-merge on)` }]);
  });

  it("an output of another step carrying the PR's URL is no earlier answer: its reviewId leaves the review unanswered, and alone it leaves the PR unannounced", async () => {
    const other = answered({ state: "changes", reviewId: 3 }, 2, "review-full");
    const reviews = [{ id: 3, state: "CHANGES_REQUESTED", body: "Please rename.", commit_id: "sha0" }];
    const f = setup(
      { [LIST]: listed(pr({ reviewDecision: "CHANGES_REQUESTED" })), [reviewsCommand(ACME, 7)]: ok(JSON.stringify(reviews)), [reviewCommentsCommand(ACME, 7, 3)]: ok("[]") },
      {},
      "origin",
      [minor, OPENED, other],
    );
    expect((await pullRequest(f.ctx, { baseBranch: "main" })).output).toEqual({ state: "changes", url: URL, number: 7, review: "Please rename.", reviewId: 3 });

    const alone = setup({ [LIST]: listed(pr()) }, {}, "origin", [minor, other]);
    expect((await pullRequest(alone.ctx, { baseBranch: "main" })).output).toEqual({ state: "open", url: URL, number: 7, autoMerge: true });
    expect(alone.sandbox.execs).toEqual([GET_URL, LIST, autoMergeCommand(ACME, 7, MESSAGE)]);
    expect(alone.tracker.posted).toEqual([{ issue: "1", body: `Pull request opened: ${URL} (squash auto-merge on)` }]);
  });

  /** Records how many pushes had happened when auto-merge was requested. */
  const pushesAtAutoMerge = (f: ReturnType<typeof setup>): number[] => {
    const seen: number[] = [];
    const exec = f.sandbox.exec.bind(f.sandbox);
    f.sandbox.exec = async (command, options) => {
      if (command.includes(" --auto ")) seen.push(f.git.pushed.length);
      return exec(command, options);
    };
    return seen;
  };

  it("a rerun after --restart on an open PR with the local head ahead pushes it before requesting auto-merge", async () => {
    const f = setup({ [LIST]: listed(pr({ headRefOid: "before" })) }, { remoteHeads: { [BRANCH]: "before" } }, "origin", [minor]);
    const seen = pushesAtAutoMerge(f);
    expect((await pullRequest(f.ctx, { baseBranch: "main" })).output).toEqual({ state: "open", url: URL, number: 7, autoMerge: true });
    expect(f.git.pushed).toEqual([{ remote: "origin", branch: BRANCH, sha: "sha0" }]);
    expect(seen).toEqual([1]);
  });

  it("a rerun after --restart on an issue that already names the PR posts no second link", async () => {
    const f = setup({ [LIST]: listed(pr()) }, {}, "origin", [minor]);
    await f.tracker.comment("1", `Pull request opened: ${URL} (squash auto-merge on)`);
    expect((await pullRequest(f.ctx, { baseBranch: "main" })).output).toEqual({ state: "open", url: URL, number: 7, autoMerge: true });
    expect(f.tracker.posted).toHaveLength(1);
  });

  it("a rerun after --restart on a PR with auto-merge already on requests none, and says it is on", async () => {
    const f = setup({ [LIST]: listed(pr({ autoMergeRequest: { mergeMethod: "SQUASH" } })) }, {}, "origin", [minor]);
    expect((await pullRequest(f.ctx, { baseBranch: "main" })).output).toEqual({ state: "open", url: URL, number: 7, autoMerge: true });
    expect(f.sandbox.execs).toEqual([GET_URL, LIST]);
    expect(f.tracker.posted).toEqual([{ issue: "1", body: `Pull request opened: ${URL} (squash auto-merge on)` }]);
  });

  it("a PR a human opened from the branch: pushed, announced once, auto-merge requested once; the next visit repeats neither", async () => {
    const f = setup({ [LIST]: listed(pr({ headRefOid: "human" })) }, { remoteHeads: { [BRANCH]: "human" } }, "origin", []);
    const seen = pushesAtAutoMerge(f);
    const out = await pullRequest(f.ctx, { baseBranch: "main" });
    expect(out.output).toEqual({ state: "open", url: URL, number: 7, autoMerge: true });
    expect(seen).toEqual([1]);
    expect(f.sandbox.execs.filter((c) => c.includes(" --auto "))).toHaveLength(1);
    expect(f.tracker.posted).toEqual([{ issue: "1", body: `Pull request opened: ${URL} (squash auto-merge on)` }]);

    const next = setup({ [LIST]: listed(pr({ autoMergeRequest: {} })) }, {}, "origin", [OPENED]);
    await pullRequest(next.ctx, { baseBranch: "main" });
    expect(next.sandbox.execs).toEqual([GET_URL, LIST]);
    expect(next.tracker.posted).toEqual([]);
  });

  it("a merged PR whose branch is gone (a crash after the clean-up): labels, comments and answers merged without touching the worktree", async () => {
    const f = setup({ [LIST]: listed(pr({ state: "MERGED", mergeCommit: { oid: "m123456789" }, headRefOid: "older" })) }, { existing: ["main"], branches: {} });
    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });
    expect(out).toEqual({ summary: `merged ${URL} into main as m123456`, commits: ["m123456789"], output: { state: "merged", url: URL, number: 7 } });
    expect(f.git.calls).toEqual([`branchExists(${REPO}, ${BRANCH})`]);
    expect(f.locked).toEqual([]);
    expect(f.sandbox.execCalls.map((c) => c.cwd)).toEqual([REPO, undefined]);
    expect(f.tracker.issues.get("1")?.labels).toEqual(["sous:merged"]);
    expect(f.tracker.posted.map((p) => p.body.split("\n")[0])).toEqual([`Merged ${URL} into \`main\` as m123456: \`feat(#1): Test issue\``]);
    expect(f.done).toEqual([{ work: "1", commits: ["m123456789"] }]);
  });

  it("a merged PR whose branch the run re-forked from a base that holds the merge is landed, not unlanded: cleans up again, labels and comments", async () => {
    const f = setup({ [LIST]: listed(pr({ state: "MERGED", mergeCommit: { oid: "m1" }, headRefOid: "older" })) }, { ancestors: new Set(["sha0..main"]) });
    const out = await pullRequest(f.ctx, { baseBranch: "main", mergedLabel: "sous:merged" });
    expect(out.output).toEqual({ state: "merged", url: URL, number: 7 });
    expect(f.git.removedWorktrees).toEqual([WORKTREE]);
    expect(f.tracker.issues.get("1")?.labels).toEqual(["sous:merged"]);
  });

  it("reviewText leaves out an empty review body and a missing line", () => {
    expect(reviewText({ body: "" }, [{ path: "a.ts", body: "x" }])).toBe("a.ts x");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});
