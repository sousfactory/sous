/** Git over the `git` CLI: one subprocess per call, no decisions beyond exit codes. */
import { access, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Commit, Git } from "../ports/git.js";
import { silentLogger, type Logger } from "../ports/logger.js";
import { exec as defaultExec, ExecError, must, type Exec } from "./exec.js";

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const lines = (out: string): string[] => out.split("\n").filter((l) => l.length > 0);

export type GitOptions = {
  /** Each git command at `trace`, with its arguments and working directory. */
  log?: Logger;
};

export const createGit = (exec: Exec = defaultExec, { log = silentLogger }: GitOptions = {}): Git => {
  /** The one place a git command starts, and so the one that logs it. */
  const git = (cwd: string, args: readonly string[]) => {
    log.trace(`git ${args.join(" ")} (in ${cwd})`);
    return exec("git", args, { cwd });
  };
  const run = async (cwd: string, args: readonly string[]) => must(await git(cwd, args), `git ${args[0]}`);
  const succeeds = async (cwd: string, args: readonly string[]) => (await git(cwd, args)).code === 0;

  const headSha = (cwd: string) => run(cwd, ["rev-parse", "HEAD"]);
  const isDirty = async (cwd: string) => (await run(cwd, ["status", "--porcelain", "--untracked-files=no"])).length > 0;
  const hasConflicts = async (cwd: string) => (await run(cwd, ["diff", "--name-only", "--diff-filter=U"])).length > 0;
  const mergeInProgress = (cwd: string) => succeeds(cwd, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);

  const isAncestor = async (cwd: string, a: string, b: string) => {
    const result = await git(cwd, ["merge-base", "--is-ancestor", a, b]);
    if (result.code === 0) return true;
    if (result.code === 1) return false;
    throw new ExecError("git merge-base", result);
  };

  const remoteHead = async (cwd: string, branch: string, remote: string): Promise<string | undefined> => {
    const out = await run(cwd, ["ls-remote", remote, `refs/heads/${branch}`]);
    return lines(out)
      .map((line) => line.split("\t"))
      .find(([, ref]) => ref === `refs/heads/${branch}`)?.[0];
  };

  const commit = async (cwd: string, message: string) => {
    if (await succeeds(cwd, ["diff", "--cached", "--quiet"])) return undefined;
    await run(cwd, ["commit", "-m", message]);
    return headSha(cwd);
  };

  return {
    currentBranch: (cwd) => run(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]),
    isDirty,
    branchExists: (cwd, name) => succeeds(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]),
    async createBranch(cwd, name, from) {
      await run(cwd, ["branch", name, from]);
    },
    async deleteBranch(cwd, name, options = {}) {
      await run(cwd, ["branch", options.force ? "-D" : "-d", name]);
    },
    async mergeInto(cwd, source) {
      const result = await git(cwd, ["merge", "--no-edit", source]);
      const ok = result.code === 0;
      return { ok, conflicted: !ok && (await mergeInProgress(cwd)), log: `${result.stdout}${result.stderr}` };
    },
    mergeInProgress,
    diffNames: async (cwd, base) => lines(await run(cwd, ["diff", "--name-only", `${base}...HEAD`])),
    log: async (cwd, range) =>
      lines(await run(cwd, ["log", "--format=%H%x09%s", range])).map((line): Commit => {
        const [sha = "", ...rest] = line.split("\t");
        return { sha, subject: rest.join("\t") };
      }),
    async squashMerge(mainCwd, branch, message) {
      if (await isDirty(mainCwd)) throw new Error(`refusing to squash-merge: ${mainCwd} has uncommitted changes`);
      const merge = await git(mainCwd, ["merge", "--squash", branch]);
      if (merge.code !== 0) {
        // Only a squash that stopped on conflicts has staged anything of
        // ours. One that failed before touching the index (an `index.lock`
        // another process holds, an unknown branch) left the checkout as it
        // was, and a reset would discard what someone else has staged there.
        if (await hasConflicts(mainCwd)) await git(mainCwd, ["reset", "--merge"]);
        must(merge, `git merge --squash ${branch}`);
      }
      const sha = await commit(mainCwd, message);
      if (sha === undefined) throw new Error(`nothing to squash-merge from ${branch}`);
      return sha;
    },
    async add(cwd, paths) {
      await run(cwd, ["add", "--", ...paths]);
    },
    commit,
    headSha,
    treeSha: (cwd, ref) => run(cwd, ["rev-parse", `${ref}^{tree}`]),
    isAncestor,
    async fastForward(cwd, branch, remote) {
      const checkedOut = await run(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
      if (checkedOut !== branch) throw new Error(`refusing to fast-forward ${branch}: ${cwd} has ${checkedOut} checked out`);
      const tracking = `refs/remotes/${remote}/${branch}`;
      const fetched = await git(cwd, ["fetch", "--quiet", remote, `refs/heads/${branch}:${tracking}`]);
      if (fetched.code !== 0) {
        // A branch the remote does not hold is nothing to bring in; any other failure is the fetch's.
        if ((await remoteHead(cwd, branch, remote).catch(() => "")) === undefined) return true;
        must(fetched, "git fetch");
      }
      if (await isAncestor(cwd, tracking, "HEAD")) return true;
      if (!(await isAncestor(cwd, "HEAD", tracking))) return false;
      await run(cwd, ["merge", "--ff-only", "--quiet", tracking]);
      return true;
    },
    remoteHead,
    async push(cwd, branch, remote) {
      await run(cwd, ["push", "--quiet", remote, `refs/heads/${branch}:refs/heads/${branch}`]);
    },
    async removeWorktree(cwd, path) {
      if (await exists(path)) await run(cwd, ["worktree", "remove", "--force", path]);
      await run(cwd, ["worktree", "prune"]);
    },
    async worktreeOf(cwd, branch) {
      await run(cwd, ["worktree", "prune"]);
      return worktreeList(await run(cwd, ["worktree", "list", "--porcelain"])).find((w) => w.branch === branch)?.path;
    },
    async addWorktree(cwd, path, branch, base) {
      await mkdir(dirname(path), { recursive: true });
      if (await succeeds(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])) await run(cwd, ["worktree", "add", path, branch]);
      else await run(cwd, ["worktree", "add", "-b", branch, path, base]);
    },
  };
};

/** The blocks of `git worktree list --porcelain`: a `worktree <path>` line, then `branch refs/heads/<name>` for a checkout on a branch. */
export const worktreeList = (porcelain: string): { path: string; branch?: string }[] =>
  porcelain
    .split("\n\n")
    .map((block) => block.split("\n"))
    .flatMap((lines) => {
      const path = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
      const branch = lines.find((l) => l.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
      return path === undefined ? [] : [{ path, ...(branch !== undefined ? { branch } : {}) }];
    });
