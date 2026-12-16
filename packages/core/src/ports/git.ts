/**
 * Git as a step sees it via `ctx.git`. Every operation takes an explicit
 * `cwd`, so one instance serves both the base-branch checkout and the issue
 * worktree.
 */

export type MergeResult = {
  ok: boolean;
  /** The merge stopped on conflicts and is still in progress. */
  conflicted: boolean;
  log: string;
};

export type Commit = { sha: string; subject: string };

export type DeleteBranchOptions = { force?: boolean };

export type Git = {
  currentBranch(cwd: string): Promise<string>;
  /** Tracked files modified or staged. Untracked files do not count. */
  isDirty(cwd: string): Promise<boolean>;
  branchExists(cwd: string, name: string): Promise<boolean>;
  createBranch(cwd: string, name: string, from: string): Promise<void>;
  deleteBranch(cwd: string, name: string, options?: DeleteBranchOptions): Promise<void>;
  /** `git merge --no-edit <source>` into the branch checked out at `cwd`. */
  mergeInto(cwd: string, source: string): Promise<MergeResult>;
  mergeInProgress(cwd: string): Promise<boolean>;
  /** Paths changed on HEAD since it diverged from `base` (`base...HEAD`). */
  diffNames(cwd: string, base: string): Promise<string[]>;
  log(cwd: string, range: string): Promise<Commit[]>;
  /**
   * `git merge --squash <branch>` plus one commit on the branch checked out
   * at `mainCwd`. Refuses a dirty checkout. Returns the new sha.
   */
  squashMerge(mainCwd: string, branch: string, message: string): Promise<string>;
  add(cwd: string, paths: readonly string[]): Promise<void>;
  /** Commits the index; `undefined` when nothing is staged. Returns the new sha. */
  commit(cwd: string, message: string): Promise<string | undefined>;
  headSha(cwd: string): Promise<string>;
  /** Tree object of `ref` (`<ref>^{tree}`); equal trees mean equal content. */
  treeSha(cwd: string, ref: string): Promise<string>;
  /** True when `a` is reachable from `b`. */
  isAncestor(cwd: string, a: string, b: string): Promise<boolean>;
  /**
   * Fetches `branch` from `remote` into `<remote>/<branch>` and fast-forwards
   * `branch`, which must be the branch checked out at `cwd`, to it. True when
   * the branch now contains the remote's (fast-forwarded, already level, or
   * ahead, or the remote has no such branch); false when the two diverged,
   * and nothing was changed.
   */
  fastForward(cwd: string, branch: string, remote: string): Promise<boolean>;
  /** The sha `branch` stands at on `remote`, asked of the remote itself; undefined when the remote has no such branch. */
  remoteHead(cwd: string, branch: string, remote: string): Promise<string | undefined>;
  /** `git push <remote> <branch>`: lands the local branch on the remote's branch of the same name; never forces. */
  push(cwd: string, branch: string, remote: string): Promise<void>;
  /** Force-removes the worktree at `path`; a no-op when it is not a registered worktree. */
  removeWorktree(cwd: string, path: string): Promise<void>;
  /** The path `branch` is checked out at, the primary checkout included; undefined when it is not. Prunes stale worktrees first. */
  worktreeOf(cwd: string, branch: string): Promise<string | undefined>;
  /** `git worktree add`: checks `branch` out at `path`, creating it from `base` when it does not exist. */
  addWorktree(cwd: string, path: string, branch: string, base: string): Promise<void>;
};
