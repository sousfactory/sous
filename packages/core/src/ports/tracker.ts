/**
 * The issue tracker as a step sees it via `ctx.tracker`, plus the pure helpers that
 * define the issue-body and label contract. The helpers live here so the
 * real adapter, the fake and the steps share one definition.
 */
import { SousError } from "../exec/errors.js";
import type { IssueKind, Issue as PublicIssue } from "../index.js";

export type { IssueKind } from "../index.js";

export type IssueState = "open" | "closed";

export const ISSUE_KINDS: readonly IssueKind[] = ["feature", "task", "bug"];

export const isIssueKind = (value: string): value is IssueKind => (ISSUE_KINDS as readonly string[]).includes(value);

/** What `create` writes: an open issue of `kind`. */
export type NewIssue = { title: string; body: string; kind: IssueKind };

/** What `createChild` writes: an open task under the parent, blocked by `blockedBy` (ids of the same tracker). */
export type NewChild = { title: string; body: string; blockedBy: readonly string[] };

/** A comment as `comments` reads it back: when it was written (ISO time) and its text. */
export type IssueComment = { at: string; body: string };

/** The public `Issue` plus its open/closed state. */
export type Issue = PublicIssue & { state: IssueState };

/**
 * Every method takes the tracker's own id, as `Issue.id` carries it.
 * `claim`, `block` and `close` are the run's lifecycle: the core calls them
 * under `lifecycle: core`, steps may call them under `lifecycle: steps`.
 */
export type Tracker = {
  getIssue(id: string): Promise<Issue>;
  /** Ids of the native children of `parent` (GitHub sub-issues, a bd epic's beads), open and closed, in the order work should pick them. */
  children(parent: string): Promise<string[]>;
  /** Id of the native parent, or undefined for a top-level issue. */
  parent(id: string): Promise<string | undefined>;
  /** Ids of the issues still open that must close before `id` may start; how a blocker is recorded is the tracker's business. */
  blockers(id: string): Promise<string[]>;
  /**
   * Marks the issue as being worked on by the run on `branch` (GitHub: the
   * `<prefix>:running` label; bd: `--claim` as `sous:<branch>`). Idempotent
   * for the same run; a tracker that knows another worker holds it throws.
   */
  claim(id: string, run: { branch: string }): Promise<void>;
  /** The run stopped and needs a human: the `<prefix>:blocked` state plus `comment`. */
  block(id: string, comment: string): Promise<void>;
  close(id: string, comment?: string): Promise<void>;
  /** Adds `label` and removes every other label sharing its `<prefix>:` from the issue; creates the label where the tracker needs that. */
  setStateLabel(id: string, label: string): Promise<void>;
  comment(id: string, body: string): Promise<void>;
  isClosed(id: string): Promise<boolean>;
  /**
   * Every open issue carrying every label in `labels`, each with its labels
   * and state, in ascending numeric id order: ids compared with their
   * numbers as numbers, so `9` comes before `10` and `bd-9` before `bd-10`.
   * How the tracker is asked is its own business.
   */
  list(query: { labels: readonly string[] }): Promise<Issue[]>;
  /** Writes a new open issue and returns its id; the kind is recorded the way the tracker records kinds. */
  create(input: NewIssue): Promise<string>;
  /** Writes a new open task linked as `parent`'s child the way the tracker links children, with its blockers; returns its id. */
  createChild(parent: string, input: NewChild): Promise<string>;
  /** Replaces the issue's kind. */
  setKind(id: string, kind: IssueKind): Promise<void>;
  /** Replaces the issue's body. */
  setBody(id: string, body: string): Promise<void>;
  /** Adds `label`, creating it where the tracker needs labels to exist first; a label already there is left alone. */
  addLabel(id: string, label: string): Promise<void>;
  /** Removes `label`; a label not there is left alone. */
  removeLabel(id: string, label: string): Promise<void>;
  /** Replaces the issue's blocker list with `ids` (ids of the same tracker), open or closed. */
  setBlockers(id: string, ids: readonly string[]): Promise<void>;
  /** The issue's comments, oldest first. */
  comments(id: string): Promise<IssueComment[]>;
};

/** The `code` of an error saying the tracker holds no issue under the id asked for. */
export const ISSUE_NOT_FOUND = "ISSUE_NOT_FOUND";

/**
 * `getIssue`'s answer when the tracker definitely holds no such issue, as
 * opposed to failing to answer. `sous run` in a home repository asks every
 * entry's tracker for an id and counts only this as a miss; any other error
 * stops it. A tracker module throws it, or any error with this `code`.
 */
export class IssueNotFoundError extends SousError {
  readonly code = ISSUE_NOT_FOUND;
}

/** Whether `error` says the tracker holds no such issue; by `code`, so a module's own error class counts too. */
export const isIssueNotFound = (error: unknown): boolean => typeof error === "object" && error !== null && (error as { code?: unknown }).code === ISSUE_NOT_FOUND;

/** What a project's own tracker module must implement; `sous validate` checks for these. */
export const TRACKER_METHODS = ["getIssue", "children", "parent", "blockers", "claim", "block", "close", "setStateLabel", "comment", "isClosed", "list", "create", "createChild", "setKind", "setBody", "addLabel", "removeLabel", "setBlockers", "comments"] as const;

/** `owner/repo#n`: an issue in another GitHub repository, as a GitHub dependency across repositories reads back. */
export const QUALIFIED_REF = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/;

export const isQualifiedRef = (ref: string): boolean => QUALIFIED_REF.test(ref);

/** What a tracker that has no reach into other repositories throws for a qualified blocker; the error names the reference. */
export const unsupportedQualifiedRef = (tracker: string, ref: string): SousError =>
  new SousError(`${tracker}: blocker ${ref} names an issue in another repository, which only the github tracker can follow; write it as an issue of this tracker`);

/** The order of `list`: ascending by id, numbers compared as numbers (`#9` before `#10`, `bd-9` before `bd-10`). */
export const byId = (a: Issue, b: Issue): number => a.id.localeCompare(b.id, undefined, { numeric: true });

/** Whether `issue` answers `list({ labels })`: open and carrying every named label. */
export const matchesList = (issue: Issue, labels: readonly string[]): boolean => issue.state === "open" && labels.every((l) => issue.labels.includes(l));

/** `sous:` of `sous:running`; undefined for a label without a colon. */
export const labelPrefixOf = (label: string): string | undefined => {
  const colon = label.indexOf(":");
  return colon === -1 ? undefined : label.slice(0, colon + 1);
};

/** The two lifecycle states the core writes, under the project's `labelPrefix`. */
export const stateLabels = (prefix: string): { running: string; blocked: string } => ({ running: `${prefix}:running`, blocked: `${prefix}:blocked` });

/**
 * Labels after swapping in `label`. A run's state labels share the label's
 * own `<prefix>:`, so no settings are needed to know which ones to remove.
 */
export const swapStateLabel = (current: readonly string[], label: string): { add: string[]; remove: string[]; labels: string[] } => {
  const prefix = labelPrefixOf(label);
  const remove = current.filter((l) => prefix !== undefined && l.startsWith(prefix) && l !== label);
  const add = current.includes(label) ? [] : [label];
  const labels = [...current.filter((l) => !remove.includes(l)), ...add];
  return { add, remove, labels };
};

/** `type:` of `type:task`: how GitHub and the local tracker record an issue's kind. */
export const KIND_LABEL = "type:";

/** The kind a `type:<kind>` label names, the first one that names one of the three. */
export const kindOfLabels = (labels: readonly string[]): IssueKind | undefined => {
  for (const label of labels) {
    const kind = label.startsWith(KIND_LABEL) ? label.slice(KIND_LABEL.length) : "";
    if (isIssueKind(kind)) return kind;
  }
  return undefined;
};

/** `labels` with every `type:*` label replaced by `type:<kind>`. */
export const withKindLabel = (labels: readonly string[], kind: IssueKind): string[] => [...labels.filter((l) => !l.startsWith(KIND_LABEL)), `${KIND_LABEL}${kind}`];

/** One comment as a comment file records it: a `## <ISO time>` heading, then the text. */
export const commentEntry = (at: Date, body: string): string => `## ${at.toISOString()}\n\n${body}\n\n`;

/** A comment file read back: each `## <ISO time>` heading starts a comment, its text runs to the next one. */
export const parseComments = (text: string): IssueComment[] =>
  [...text.matchAll(/^## (\d{4}-\d\d-\d\dT[^\n]*)\n([\s\S]*?)(?=^## \d{4}-\d\d-\d\dT|(?![\s\S]))/gm)].map((m) => ({ at: (m[1] ?? "").trim(), body: (m[2] ?? "").trim() }));

