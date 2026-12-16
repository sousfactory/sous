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
import { SousError, isOutput, type Ctx, type Event, type RunFn } from "sous-factory";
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

/** A review as the REST API answers it. */
type Review = { id: number; state: string; body: string | null };
type ReviewComment = { path: string; line?: number | null; original_line?: number | null; body: string };

const FIELDS = "number,url,state,mergedAt,mergeCommit,reviewDecision,autoMergeRequest,mergeStateStatus,headRefOid";

/** The GitHub repository a remote points to; `host` is kept so a GitHub Enterprise remote reaches its own server. */
export type Repo = { host: string; owner: string; name: string };

/** Reads the remote's URL; from the repository checkout, which outlives the worktree. */
export const remoteUrlCommand = (remote: string): string => `git remote get-url ${shellQuote(remote)}`;

/** The repository of an HTTPS, `ssh://` or scp-like (`git@host:owner/repo.git`) URL; undefined for anything else. */
export const parseRepo = (url: string): Repo | undefined => {
  const trimmed = url.trim();
  const match =
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(trimmed) ??
    /^(?:[^@/]+@)?([^/:]+):([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(trimmed);
  if (match === null) return undefined;
  const [, host, owner, name] = match as unknown as [string, string, string, string];
  return { host, owner, name };
};

/** `--repo` for `gh pr`: `owner/name`, prefixed with the host when it is not github.com. */
const repoFlag = (repo: Repo): string => `--repo ${shellQuote(`${repo.host === "github.com" ? "" : `${repo.host}/`}${repo.owner}/${repo.name}`)}`;
/** `gh api` on the repository's own path, with `--hostname` off github.com. */
const api = (repo: Repo, path: string): string => `gh api${repo.host === "github.com" ? "" : ` --hostname ${shellQuote(repo.host)}`} ${shellQuote(`repos/${repo.owner}/${repo.name}/${path}`)}`;

/** Brings the PR's head into the local object store: GitHub keeps `refs/pull/<n>/head` after the branch is deleted. */
export const fetchPullHeadCommand = (remote: string, number: number): string => `git fetch --quiet ${shellQuote(remote)} ${shellQuote(`refs/pull/${number}/head`)}`;
/** The newest pull request from `branch` into `base`, whatever its state. */
export const listCommand = (repo: Repo, branch: string, base: string): string => `gh pr list ${repoFlag(repo)} --head ${shellQuote(branch)} --base ${shellQuote(base)} --state all --limit 1 --json ${FIELDS}`;
export const createCommand = (repo: Repo, branch: string, base: string, title: string, body: string): string =>
  `gh pr create ${repoFlag(repo)} --head ${shellQuote(branch)} --base ${shellQuote(base)} --title ${shellQuote(title)} --body ${shellQuote(body)}`;
export const autoMergeCommand = (repo: Repo, n: number, subject: string): string => `gh pr merge ${n} ${repoFlag(repo)} --auto --squash --subject ${shellQuote(subject)}`;
export const mergeCommand = (repo: Repo, n: number, subject: string): string => `gh pr merge ${n} ${repoFlag(repo)} --squash --subject ${shellQuote(subject)}`;
export const reviewsCommand = (repo: Repo, n: number): string => api(repo, `pulls/${n}/reviews?per_page=100`);
export const reviewCommentsCommand = (repo: Repo, n: number, review: number): string => api(repo, `pulls/${n}/reviews/${review}/comments?per_page=100`);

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

type Answer = { state: "open" | "merged" | "changes" | "stale" | "closed" | "unlanded"; url: string; number: number; review?: string; reviewId?: number; autoMerge?: boolean };

/** The step's id in `feature`: `ctx` carries no current step, so the step finds its own outputs by this id. */
export const STEP_ID = "pull-request";

/** What this step answered about the PR at `url` earlier in the run: its own outputs naming the PR's URL, whatever other steps output. */
export const earlierAnswers = (events: readonly Event[], url: string, step: string = STEP_ID): Partial<Answer>[] =>
  events
    .filter(isOutput)
    .filter((e) => e.step === step)
    .map((e) => e.envelope.output as Partial<Answer> | null)
    .filter((o): o is Partial<Answer> => typeof o === "object" && o !== null && o.url === url);

export default (async (ctx, inputs) => {
  const baseBranch = requireString(inputs, "baseBranch", "pull-request");
  const remote = ctx.remote;
  if (remote === undefined) throw new SousError("pull-request: needs a remote to push the branch to and open the pull request on; set remote: in sous.yaml, e.g. remote: origin");
  const { git, branch, issue, worktree } = ctx;
  const message = mergeMessage(issue);

  const remoteUrl = await ctx.exec(remoteUrlCommand(remote), { cwd: ctx.repoRoot });
  const repo = remoteUrl.code === 0 ? parseRepo(remoteUrl.stdout) : undefined;
  if (repo === undefined) {
    throw new SousError(`pull-request: cannot tell the GitHub repository of remote ${remote} from its URL: ${(remoteUrl.code === 0 ? remoteUrl.stdout : remoteUrl.stderr || remoteUrl.stdout).trim() || "(none)"}`);
  }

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
  const read = async (): Promise<PullRequest | undefined> => (await json<PullRequest[]>(listCommand(repo, branch, baseBranch)))[0];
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
    // No branch: an earlier visit cleaned up and crashed before the label and the comment; only those are left to do.
    const cleanedUp = !(await git.branchExists(ctx.repoRoot, branch));
    if (!cleanedUp) {
      // Commits made here after GitHub merged (a fix round racing auto-merge) are in no PR: removing the branch would lose them.
      // A worktree behind the merged head (a human committed on GitHub before merging) holds nothing the PR lacks: landed.
      // So is a branch the base already holds: the run re-forked it from the base after a clean-up that crashed.
      const head = await git.headSha(worktree);
      if (pr.headRefOid !== head && !(await containedIn(pr, head)) && !(await git.isAncestor(ctx.repoRoot, head, baseBranch).catch(() => false))) {
        return answer(`${pr.url} was merged at ${pr.headRefOid ?? "an unknown head"}, but ${branch} is at ${head} with commits the PR never had; open a new PR for them or drop them`, { state: "unlanded", url: pr.url, number: pr.number });
      }
    }
    const sha = cleanedUp
      ? (pr.mergeCommit?.oid ?? (await git.headSha(ctx.repoRoot)))
      : await ctx.repoLock(async () => {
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
  if (pr === undefined) return opened(ctx, { baseBranch, remote, repo, message, gh });

  const ref = { url: pr.url, number: pr.number };
  if (pr.state === "MERGED") return landed(pr);
  if (pr.state === "CLOSED") return answer(`PR closed without merge: ${pr.url}`, { state: "closed", ...ref });

  const earlier = earlierAnswers(await ctx.events.readAll(), pr.url);
  // An open PR this run never answered about: the opening visit crashed before its bookkeeping, a --restart forgot the
  // answers, or a human opened it. Push first, so auto-merge never lands an older head, then announce only what is missing.
  if (earlier.length === 0) {
    await pushIfAhead();
    return announced(ctx, { repo, message, url: pr.url, number: pr.number, autoMergeOn: pr.autoMergeRequest != null });
  }

  // New commits (a fix round, or a sync after a conflict) make every verdict and merge state on the PR stale: show them, wait again.
  const pushed = await pushIfAhead();
  if (!pushed && pr.reviewDecision === "CHANGES_REQUESTED") {
    const latest = (await json<Review[]>(reviewsCommand(repo, pr.number))).filter((r) => r.state === "CHANGES_REQUESTED").at(-1);
    // Each review gets one fix round, whatever head it was written on: a round that refuted it and committed nothing
    // leaves the same review standing, and answering it again would loop until a visit cap. Until the reviewer writes anew, wait.
    const answered = new Set(earlier.map((o) => o.reviewId));
    if (latest !== undefined && !answered.has(latest.id)) {
      const comments = await json<ReviewComment[]>(reviewCommentsCommand(repo, pr.number, latest.id));
      return answer(`changes requested on ${pr.url}`, { state: "changes", ...ref, review: reviewText(latest, comments), reviewId: latest.id });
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
    // GitHub refuses while checks are pending or red, the base wants an up-to-date branch, or protection says no: time or a human fixes that.
    const merge = await ctx.exec(mergeCommand(repo, pr.number, message));
    if (merge.code !== 0) return answer(`GitHub refused to merge ${pr.url}: ${(merge.stderr || merge.stdout).trim()}`, { state: "open", ...ref });
    const merged = await read();
    if (merged?.state !== "MERGED") throw new SousError(`pull-request: merged ${pr.url}, but GitHub does not report it merged`);
    return landed(merged);
  }
  if (approved && pr.autoMergeRequest != null) return answer(`approved, auto-merge pending: ${pr.url}`, { state: "open", ...ref });
  return answer(`awaiting review: ${pr.url}`, { state: "open", ...ref });
}) satisfies RunFn;

/** The first visit: push, open the PR, then announce it. */
const opened = async (ctx: Ctx, { baseBranch, remote, repo, message, gh }: { baseBranch: string; remote: string; repo: Repo; message: string; gh: (command: string) => Promise<string> }) => {
  const { git, branch, issue, worktree } = ctx;
  await git.push(worktree, branch, remote);
  const body = pullRequestBody(issue.ref, mergeDetails({ issue: issue.id, workProgress: ctx.workProgress, minors: minorFindings(await ctx.events.readAll()) }));
  const url = (await gh(createCommand(repo, branch, baseBranch, message, body))).trim().split("\n").at(-1)?.trim() ?? "";
  const number = Number(/\/pull\/(\d+)/.exec(url)?.[1]);
  if (!Number.isInteger(number)) throw new SousError(`pull-request: gh pr create answered no pull request URL: ${url}`);
  return announced(ctx, { repo, message, url, number, autoMergeOn: false });
};

/**
 * The bookkeeping after the PR exists, announcing only what is missing: squash auto-merge unless the PR has it on,
 * the link on the issue unless a comment there already names the PR's URL; the answer records both.
 */
const announced = async (ctx: Ctx, { repo, message, url, number, autoMergeOn }: { repo: Repo; message: string; url: string; number: number; autoMergeOn: boolean }) => {
  const { issue } = ctx;
  // A repository without auto-merge refuses; the PR then waits for a merge by hand or by the step on approval.
  const autoMerge = autoMergeOn || (await ctx.exec(autoMergeCommand(repo, number, message))).code === 0;
  const named = (await ctx.tracker.comments(issue.id)).some((c) => c.body.includes(url));
  if (!named) await ctx.tracker.comment(issue.id, `Pull request opened: ${url}${autoMerge ? " (squash auto-merge on)" : ""}`);
  return { summary: `awaiting review: ${url}`, commits: [], output: { state: "open" as const, url, number, autoMerge } };
};
