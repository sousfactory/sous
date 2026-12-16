/**
 * What the core writes to the run's issue, so people can follow a run
 * without the CLI: claimed at the start (`<prefix>:running` on GitHub, a bd
 * claim), blocked with a comment when it needs a human, closed on `done`.
 * `lifecycle: steps` makes every call a no-op and leaves all of it to steps.
 */
import type { BlockKind } from "./config/flow.js";
import { stepsOf, type Session } from "./exec/scope.js";
import { stateLabels, type Tracker } from "./ports/tracker.js";
import { iterationOf, logTail, recordBlockComment } from "./session/update.js";

export type LifecycleMode = "core" | "steps";

/** Where a blocked run's branch went: pushed to `remote`, or not, with the push's `error`. */
export type BranchPush = { remote: string; branch: string; error?: string };

/** The line that says whether the branch left the machine. */
const pushLines = (push: BranchPush | undefined): string[] => {
  if (push === undefined) return [];
  if (push.error === undefined) return [`Branch pushed to \`${push.remote}/${push.branch}\`; work on it from anywhere, the re-entry fast-forwards to it.`];
  return [`Pushing the branch to \`${push.remote}\` failed, so it is on this machine only:`, "```", push.error.trim(), "```"];
};

/** How a decision block resumes: the daemon's re-check interval (0: none) and the label prefix of `<labels>:ready`. */
export type Resumption = { recheckMinutes: number; labels: string };

const DEFAULT_RESUMPTION: Resumption = { recheckMinutes: 10, labels: "sous" };

/**
 * A decision block: what the step last said, where the branch is, and how
 * the run comes back once the decision is taken elsewhere.
 */
const waitingComment = (session: Session, worktreePath: string, push: BranchPush | undefined, { recheckMinutes, labels }: Resumption): string => {
  const step = session.current;
  const summary = stepsOf(session)[step]?.summary?.trim() ?? "";
  const pushed = push !== undefined && push.error === undefined;
  const now = `set \`${labels}:ready\` or run \`sous run ${session.issue}\` to re-enter it now`;
  return [
    summary === "" ? `Waiting in \`${step}\`.` : `Waiting in \`${step}\`: ${summary}`,
    "",
    ...(pushed ? [`Branch pushed to \`${push.remote}/${push.branch}\`.`] : [`Worktree kept at \`${worktreePath}\` on \`${session.branch}\`.`, ...pushLines(push)]),
    recheckMinutes > 0 ? `\`sous watch\` re-checks it every ${recheckMinutes} minute${recheckMinutes === 1 ? "" : "s"}; ${now}.` : `${now.charAt(0).toUpperCase()}${now.slice(1)}.`,
  ].join("\n");
};

/**
 * Tells the human what the block asks. A fix: where the worktree is and how
 * to resume after fixing it. A decision: what is awaited and how it resumes.
 * `push` when the run pushed its branch on the way.
 */
export const blockedComment = (session: Session, worktreePath: string, push?: BranchPush, resumption: Resumption = DEFAULT_RESUMPTION): string => {
  if (session.blockedKind === "decision") return waitingComment(session, worktreePath, push, resumption);
  const step = session.current;
  const iterations = iterationOf(session, step);
  const record = stepsOf(session)[step];
  const tail = logTail(record?.log ?? "");
  // A module step without an eval says why it blocked in its summary only.
  const summary = record?.summary?.trim() ?? "";
  return [
    `Blocked in \`${step}\` after ${iterations} iteration${iterations === 1 ? "" : "s"}.`,
    "",
    ...(tail.length > 0 ? ["Last eval:", "```", tail, "```", ""] : summary !== "" ? [summary, ""] : []),
    `Worktree kept at \`${worktreePath}\` on \`${session.branch}\`.`,
    ...pushLines(push),
    `Fix things by hand there, then run \`sous run ${session.issue}\` again; it re-enters at this step's eval.`,
  ].join("\n");
};

/** The worktree and the remote both hold commits the other lacks; `local` and `remote` are their heads. */
export type Divergence = { remote: string; branch: string; local: string; remoteHead: string };

/** A re-entry that found the branch diverged: names both heads and asks for the reconciliation sous will not do. */
export const divergedComment = (session: Session, worktreePath: string, { remote, branch, local, remoteHead }: Divergence): string =>
  [
    `Blocked before re-entering \`${session.current}\`: \`${branch}\` diverged from \`${remote}/${branch}\`.`,
    "",
    `- local (\`${worktreePath}\`): \`${local}\``,
    `- remote (\`${remote}/${branch}\`): \`${remoteHead}\``,
    "",
    "Each holds commits the other lacks, and sous changes neither. Reconcile them by hand (merge or rebase in the worktree and push, or reset one side to the other),",
    `then run \`sous run ${session.issue}\` again.`,
  ].join("\n");

export type LifecycleDeps = {
  tracker: Tracker;
  issue: string;
  mode: LifecycleMode;
  /** For the decision comment's lines on how the run resumes; `sous` and 10 minutes when absent. */
  resumption?: Resumption;
};

export type Lifecycle = {
  readonly mode: LifecycleMode;
  claim(branch: string): Promise<void>;
  /**
   * Sets the blocked state and posts the comment of the block's kind, unless
   * the run's last block posted the same text for the same kind; returns the
   * session with the posted comment recorded.
   */
  block(session: Session, worktreePath: string, push?: BranchPush): Promise<Session>;
  /** Blocks with the comment of a re-entry whose branch diverged from the remote, a fix; returns the session blocked as one. */
  diverged(session: Session, worktreePath: string, divergence: Divergence): Promise<Session>;
  close(): Promise<void>;
};

export const createLifecycle = ({ tracker, issue, mode, resumption = DEFAULT_RESUMPTION }: LifecycleDeps): Lifecycle => {
  /** A repeat sets the state label alone, which is idempotent; anything new is posted and recorded. */
  const post = async (session: Session, kind: BlockKind, comment: string): Promise<Session> => {
    if (mode !== "core") return session;
    if (session.lastBlock?.kind === kind && session.lastBlock.comment === comment) {
      await tracker.setStateLabel(issue, stateLabels(resumption.labels).blocked);
      return session;
    }
    await tracker.block(issue, comment);
    return recordBlockComment(session, kind, comment);
  };
  return {
    mode,
    async claim(branch) {
      if (mode === "core") await tracker.claim(issue, { branch });
    },
    block: (session, worktreePath, push) => post(session, session.blockedKind ?? "fix", blockedComment(session, worktreePath, push, resumption)),
    diverged: (session, worktreePath, divergence) => post({ ...session, blockedKind: "fix" }, "fix", divergedComment(session, worktreePath, divergence)),
    async close() {
      if (mode === "core") await tracker.close(issue);
    },
  };
};
