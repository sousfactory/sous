/**
 * Lands the branch through a GitHub pull request instead of a local squash.
 * The first visit pushes the branch, opens a squash PR and answers `open`,
 * which the flow turns into a block awaiting a decision; every later visit
 * reads the PR and answers what a human did to it. Talks to GitHub through
 * `gh` in the worktree, so the engine learns nothing about pull requests.
 *
 * It never force-pushes, rebases or deletes the remote branch: whatever a
 * human put on the PR branch stays. A merged PR gets the same bookkeeping as
 * `merge`: the local base fast-forwarded under the repository lock, sandbox,
 * worktree and branch removed, the merged label set.
 */
import { SousError, type Ctx, type RunFn } from "sous-factory";
import { requireString } from "../_shared.js";
import { cleanUpMerged, mergeComment, mergeDetails, mergeMessage, minorFindings, refuseUnlandable } from "../merge/run.js";

/** One word for the shell, whatever it holds. */
export const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/** What the step reads of a pull request (`gh pr list --json`). */
export type PullRequest = {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  mergedAt?: string | null;
  mergeCommit?: { oid: string } | null;
  reviewDecision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | "" | null;
  autoMergeRequest?: unknown;
  mergeStateStatus?: string;
  /** The commit the PR's branch stood at; for a merged PR, what was merged. */
  headRefOid?: string;
};

/** A review as the REST API answers it: `commit_id` is the head it was written against. */
type Review = { id: number; state: string; body: string | null; commit_id: string };
type ReviewComment = { path: string; line?: number | null; original_line?: number | null; body: string };

const FIELDS = "number,url,state,mergedAt,mergeCommit,reviewDecision,autoMergeRequest,mergeStateStatus,headRefOid";

/** The newest pull request from `branch` into `base`, whatever its state. */
/** Brings the PR's head into the local object store: GitHub keeps `refs/pull/<n>/head` after the branch is deleted. */
export const fetchPullHeadCommand = (remote: string, number: number): string => `git fetch --quiet ${shellQuote(remote)} ${shellQuote(`refs/pull/${number}/head`)}`;
export const listCommand = (branch: string, base: string): string => `gh pr list --head ${shellQuote(branch)} --base ${shellQuote(base)} --state all --limit 1 --json ${FIELDS}`;
export const createCommand = (branch: string, base: string, title: string, body: string): string =>
  `gh pr create --head ${shellQuote(branch)} --base ${shellQuote(base)} --title ${shellQuote(title)} --body ${shellQuote(body)}`;
export const autoMergeCommand = (n: number, subject: string): string => `gh pr merge ${n} --auto --squash --subject ${shellQuote(subject)}`;
export const mergeCommand = (n: number, subject: string): string => `gh pr merge ${n} --squash --subject ${shellQuote(subject)}`;
export const reviewsCommand = (n: number): string => `gh api 'repos/{owner}/{repo}/pulls/${n}/reviews?per_page=100'`;
export const reviewCommentsCommand = (n: number, review: number): string => `gh api 'repos/{owner}/{repo}/pulls/${n}/reviews/${review}/comments?per_page=100'`;

/** The PR body: the merge comment's details under the issue reference, with no closing keyword, since closing is the run's lifecycle. */
export const pullRequestBody = (ref: string, details: readonly string[]): string => [`For ${ref}.`, ...details].join("\n");

/** The review text the fix round gets: the review's body, then one `path:line body` line per comment. */
export const reviewText = (review: { body: string | null }, comments: readonly ReviewComment[]): string =>
  [
    ...((review.body ?? "").trim() !== "" ? [(review.body ?? "").trim()] : []),
    ...comments.map((c) => {
      const line = c.line ?? c.original_line;
      return `${c.path}${line != null ? `:${line}` : ""} ${c.body.trim()}`;
    }),
  ].join("\n");

type Answer = { state: "open" | "merged" | "changes" | "stale" | "closed" | "unlanded"; url: string; number: number; review?: string; autoMerge?: boolean };

export default (async (ctx, inputs) => {
  const baseBranch = requireString(inputs, "baseBranch", "pull-request");
  const remote = ctx.remote;
  if (remote === undefined) throw new SousError("pull-request: needs a remote to push the branch to and open the pull request on; set remote: in sous.yaml, e.g. remote: origin");
  const { git, branch, issue, worktree } = ctx;
  const message = mergeMessage(issue);

  const gh = async (command: string): Promise<string> => {
    const result = await ctx.exec(command);
    if (result.code !== 0) throw new SousError(`pull-request: ${command.split(" ").slice(0, 3).join(" ")} failed (exit ${result.code}): ${(result.stderr || result.stdout).trim()}`);
    return result.stdout;
  };
  const json = async <T>(command: string): Promise<T> => {
    const out = await gh(command);
    try {
      return JSON.parse(out) as T;
    } catch {
      throw new SousError(`pull-request: ${command.split(" ").slice(0, 3).join(" ")} answered no JSON: ${out.trim()}`);
    }
  };
  const read = async (): Promise<PullRequest | undefined> => (await json<PullRequest[]>(listCommand(branch, baseBranch)))[0];
  /** Pushes the branch when the remote's copy is not its head; a remote ahead of it makes the push fail, never forced. */
  const pushIfAhead = async (): Promise<boolean> => {
    const head = await git.headSha(worktree);
    if ((await git.remoteHead(worktree, branch, remote)) === head) return false;
    await git.push(worktree, branch, remote);
    return true;
  };
  const answer = (summary: string, output: Answer, commits: string[] = []) => ({ summary, commits, output });

  /** Whether the PR's merged head contains `head`; a head git cannot judge (no such object after the fetch) is not contained. */
  const containedIn = async (pr: PullRequest, head: string): Promise<boolean> => {
    if (pr.headRefOid === undefined) return false;
    await ctx.exec(fetchPullHeadCommand(remote, pr.number));
    return git.isAncestor(worktree, head, pr.headRefOid).catch(() => false);
  };
  /** The PR landed on the remote base: bring the local base level with it, clean up as `merge` does, label and comment. */
  const landed = async (pr: PullRequest) => {
    // Commits made here after GitHub merged (a fix round racing auto-merge) are in no PR: removing the branch would lose them.
    // A worktree behind the merged head (a human committed on GitHub before merging) holds nothing the PR lacks: landed.
    const head = await git.headSha(worktree);
    if (pr.headRefOid !== head && !(await containedIn(pr, head))) {
      return answer(`${pr.url} was merged at ${pr.headRefOid ?? "an unknown head"}, but ${branch} is at ${head} with commits the PR never had; open a new PR for them or drop them`, { state: "unlanded", url: pr.url, number: pr.number });
    }
    const sha = await ctx.repoLock(async () => {
      await refuseUnlandable(ctx, baseBranch, remote, "pull-request");
      const merged = pr.mergeCommit?.oid ?? (await git.headSha(ctx.repoRoot));
      await cleanUpMerged(ctx);
      return merged;
    });
    const mergedLabel = inputs["mergedLabel"];
    if (typeof mergedLabel === "string" && mergedLabel !== "") await ctx.tracker.setStateLabel(issue.id, mergedLabel);
    await ctx.tracker.comment(issue.id, mergeComment({ baseBranch, pullRequest: pr.url, sha, message, issue: issue.id, workProgress: ctx.workProgress, minors: minorFindings(await ctx.events.readAll()) }));
    if (ctx.work.id === issue.id && ctx.workProgress[issue.id]?.state !== "done") ctx.workDone([sha]);
    return answer(`merged ${pr.url} into ${baseBranch} as ${sha.slice(0, 7)}`, { state: "merged", url: pr.url, number: pr.number }, [sha]);
  };

  const pr = await read();
  if (pr === undefined) return opened(ctx, { baseBranch, remote, message, gh });

  const ref = { url: pr.url, number: pr.number };
  if (pr.state === "MERGED") return landed(pr);
  if (pr.state === "CLOSED") return answer(`PR closed without merge: ${pr.url}`, { state: "closed", ...ref });

  // New commits (a fix round, or a sync after a conflict) make every verdict and merge state on the PR stale: show them, wait again.
  const pushed = await pushIfAhead();
  if (!pushed && pr.reviewDecision === "CHANGES_REQUESTED") {
    const head = await git.headSha(worktree);
    const latest = (await json<Review[]>(reviewsCommand(pr.number))).filter((r) => r.state === "CHANGES_REQUESTED").at(-1);
    // A review written against an older head was answered by commits since; the reviewer has not looked again yet.
    if (latest !== undefined && latest.commit_id === head) {
      const comments = await json<ReviewComment[]>(reviewCommentsCommand(pr.number, latest.id));
      return answer(`changes requested on ${pr.url}`, { state: "changes", ...ref, review: reviewText(latest, comments) });
    }
  }
  if (!pushed && pr.mergeStateStatus === "DIRTY") {
    // GitHub compares with the remote base; sync merges the local one, so bring it level first. A branch that already holds it
    // has nothing a sync could bring in: GitHub's merge state lags behind the last push, so wait instead of syncing in a circle.
    const behind = await ctx.repoLock(async () => {
      await refuseUnlandable(ctx, baseBranch, remote, "pull-request");
      return !(await git.isAncestor(ctx.repoRoot, baseBranch, branch));
    });
    if (behind) return answer(`${pr.url} conflicts with ${baseBranch}; syncing`, { state: "stale", ...ref });
  }
  const approved = pr.reviewDecision === "APPROVED";
  if (approved && !pushed && pr.autoMergeRequest == null) {
    await gh(mergeCommand(pr.number, message));
    const merged = await read();
    if (merged?.state !== "MERGED") throw new SousError(`pull-request: merged ${pr.url}, but GitHub does not report it merged`);
    return landed(merged);
  }
  if (approved && pr.autoMergeRequest != null) return answer(`approved, auto-merge pending: ${pr.url}`, { state: "open", ...ref });
  return answer(`awaiting review: ${pr.url}`, { state: "open", ...ref });
}) satisfies RunFn;

/** The first visit: push, open the PR, ask for squash auto-merge, point the issue at it. */
const opened = async (ctx: Ctx, { baseBranch, remote, message, gh }: { baseBranch: string; remote: string; message: string; gh: (command: string) => Promise<string> }) => {
  const { git, branch, issue, worktree } = ctx;
  await git.push(worktree, branch, remote);
  const body = pullRequestBody(issue.ref, mergeDetails({ issue: issue.id, workProgress: ctx.workProgress, minors: minorFindings(await ctx.events.readAll()) }));
  const url = (await gh(createCommand(branch, baseBranch, message, body))).trim().split("\n").at(-1)?.trim() ?? "";
  const number = Number(/\/pull\/(\d+)/.exec(url)?.[1]);
  if (!Number.isInteger(number)) throw new SousError(`pull-request: gh pr create answered no pull request URL: ${url}`);
  // A repository without auto-merge refuses; the PR then waits for a merge by hand or by the step on approval.
  const autoMerge = (await ctx.exec(autoMergeCommand(number, message))).code === 0;
  await ctx.tracker.comment(issue.id, `Pull request opened: ${url}${autoMerge ? " (squash auto-merge on)" : ""}`);
  return { summary: `awaiting review: ${url}`, commits: [], output: { state: "open" as const, url, number, autoMerge } };
};
