import { byId, IssueNotFoundError, matchesList, stateLabels, swapStateLabel, type Tracker, type Issue } from "../../src/ports/tracker.js";

export type FakeTracker = Tracker & {
  /** Live issue store, keyed by id; tests may read and edit it. */
  readonly issues: Map<string, Issue>;
  /** Parent id -> sub-issue ids, in pick order. */
  readonly subIssues: Map<string, string[]>;
  /** Issue id -> the ids that must close before it may start, open or closed; tests may read and edit it. */
  readonly blockedBy: Map<string, string[]>;
  /** Every comment written, in order; `comments(id)` reads one issue's back with their time. */
  readonly posted: { issue: string; body: string }[];
  /** Every `claim`, in order. */
  readonly claims: { issue: string; branch: string }[];
};

export type FakeTrackerOptions = {
  issues?: Issue[];
  subIssues?: Record<string, string[]>;
  /** Issue id -> blocker ids, open or closed; an issue not named here has none. */
  blockers?: Record<string, string[]>;
  labelPrefix?: string;
  /** The time a comment is recorded at; the wall clock unless given. */
  clock?: () => Date;
};

/** An issue written GitHub-style: `ref` is `#<id>` unless given. */
export const issue = (overrides: Partial<Issue> & { id: string }): Issue => ({
  ref: `#${overrides.id}`,
  title: `Issue #${overrides.id}`,
  body: "## Acceptance criteria\n- [ ] works\n",
  state: "open",
  labels: [],
  ...overrides,
});

export const fakeTracker = (options: FakeTrackerOptions = {}): FakeTracker => {
  const issues = new Map((options.issues ?? []).map((i) => [i.id, i]));
  const subIssues = new Map(Object.entries(options.subIssues ?? {}));
  const blockedBy = new Map(Object.entries(options.blockers ?? {}));
  const posted: FakeTracker["posted"] = [];
  const postedAt: string[] = [];
  const claims: FakeTracker["claims"] = [];
  const clock = options.clock ?? (() => new Date());
  const { running, blocked } = stateLabels(options.labelPrefix ?? "sous");

  const get = (id: string): Issue => {
    const found = issues.get(id);
    if (found === undefined) throw new IssueNotFoundError(`fakeTracker: no issue ${id}`);
    return found;
  };
  const update = (id: string, change: Partial<Issue>): void => {
    issues.set(id, { ...get(id), ...change });
  };
  const setStateLabel = async (id: string, label: string): Promise<void> => {
    update(id, { labels: swapStateLabel(get(id).labels, label).labels });
  };
  const comment = async (id: string, body: string): Promise<void> => {
    get(id);
    posted.push({ issue: id, body });
    postedAt.push(clock().toISOString());
  };
  /** One past the highest integer id held, as a tracker numbering its issues would hand out. */
  const nextId = (): string => String(Math.max(0, ...[...issues.keys()].filter((id) => /^\d+$/.test(id)).map(Number)) + 1);

  return {
    issues,
    subIssues,
    blockedBy,
    posted,
    claims,
    async getIssue(id) {
      return { ...get(id), labels: [...get(id).labels] };
    },
    async children(parent) {
      return [...(subIssues.get(parent) ?? [])];
    },
    async parent(id) {
      get(id);
      for (const [parent, children] of subIssues) if (children.includes(id)) return parent;
      return undefined;
    },
    /** The blockers set as data, minus the ones closed here; an unknown blocker counts as open. */
    async blockers(id) {
      get(id);
      const listed = blockedBy.get(id) ?? [];
      return listed.filter((b) => issues.get(b)?.state !== "closed");
    },
    async claim(id, { branch }) {
      claims.push({ issue: id, branch });
      await setStateLabel(id, running);
    },
    async block(id, text) {
      await setStateLabel(id, blocked);
      await comment(id, text);
    },
    async close(id, text) {
      if (text !== undefined) await comment(id, text);
      update(id, { state: "closed" });
    },
    setStateLabel,
    comment,
    async isClosed(id) {
      return get(id).state === "closed";
    },
    /** The seeded issues that are open and carry every label, copied, in id order. */
    async list({ labels }) {
      return [...issues.values()]
        .filter((i) => matchesList(i, labels))
        .sort(byId)
        .map((i) => ({ ...i, labels: [...i.labels] }));
    },
    async create({ title, body, kind }) {
      const id = nextId();
      issues.set(id, { id, ref: `#${id}`, title, body, labels: [], state: "open", kind });
      return id;
    },
    async createChild(parent, { title, body, blockedBy: blockers }) {
      get(parent);
      const id = nextId();
      issues.set(id, { id, ref: `#${id}`, title, body, labels: [], state: "open", kind: "task" });
      subIssues.set(parent, [...(subIssues.get(parent) ?? []), id]);
      blockedBy.set(id, [...blockers]);
      return id;
    },
    async setKind(id, kind) {
      update(id, { kind });
    },
    async setBody(id, body) {
      update(id, { body });
    },
    async addLabel(id, label) {
      const { labels } = get(id);
      if (!labels.includes(label)) update(id, { labels: [...labels, label] });
    },
    async removeLabel(id, label) {
      update(id, { labels: get(id).labels.filter((l) => l !== label) });
    },
    async setBlockers(id, ids) {
      get(id);
      blockedBy.set(id, [...ids]);
    },
    async comments(id) {
      get(id);
      return posted.flatMap((c, i) => (c.issue === id ? [{ at: postedAt[i]!, body: c.body }] : []));
    },
  };
};
