/**
 * The `Tracker` port over plain files, for a project whose tracker sous must
 * not touch: `<dir>/<id>.json` holds `{ id, title, body, labels, state }`
 * (more keys are kept as they are; `children` and `blockedBy` list ids),
 * `<dir>/<id>.comments.md` collects the comments. An issue's kind is its
 * `type:<kind>` label; a new issue takes the next free integer id. Nothing
 * leaves the machine.
 */
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SousError } from "../exec/errors.js";
import { byId, commentEntry, IssueNotFoundError, isQualifiedRef, kindOfLabels, matchesList, parseComments, stateLabels, unsupportedQualifiedRef, swapStateLabel, withKindLabel, type Tracker, type Issue } from "../ports/tracker.js";
import { safeId } from "../session/paths.js";

export const issueFile = (dir: string, id: string): string => join(dir, `${safeId(id)}.json`);
export const commentsFile = (dir: string, id: string): string => join(dir, `${safeId(id)}.comments.md`);

type Stored = Record<string, unknown> & { id: string; title: string; body?: string; labels?: string[]; state?: string; children?: string[]; blockedBy?: string[] };

export type LocalOptions = { dir: string; labelPrefix?: string; clock?: () => Date };

export const createLocalTracker = ({ dir, labelPrefix = "sous", clock = () => new Date() }: LocalOptions): Tracker => {
  const read = async (id: string): Promise<Stored> => {
    let text: string;
    try {
      text = await readFile(issueFile(dir, id), "utf8");
    } catch (error) {
      const message = `local issues: ${issueFile(dir, id)} does not exist; import the issue first`;
      // Only a missing file is a missing issue; one that cannot be read is a broken tracker.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new IssueNotFoundError(message);
      throw new SousError(`local issues: ${issueFile(dir, id)} cannot be read: ${(error as Error).message}`);
    }
    const stored = JSON.parse(text) as Stored;
    if (stored.id !== id) throw new SousError(`local issues: ${issueFile(dir, id)} holds id ${String(stored.id)}, not ${id}`);
    return stored;
  };
  const write = async (stored: Stored): Promise<void> => {
    await mkdir(dir, { recursive: true });
    await writeFile(issueFile(dir, stored.id), `${JSON.stringify(stored, null, 2)}\n`, "utf8");
  };
  const toIssue = (s: Stored): Issue => {
    const labels = s.labels ?? [];
    const kind = kindOfLabels(labels);
    return { id: s.id, ref: s.id, title: s.title, body: s.body ?? "", labels, state: s.state === "closed" ? "closed" : "open", ...(kind !== undefined ? { kind } : {}) };
  };
  const getIssue = async (id: string): Promise<Issue> => toIssue(await read(id));
  /** Every issue file in the folder; an absent folder holds none. */
  const all = async (): Promise<Stored[]> => {
    const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".json"));
    return Promise.all(files.map(async (file) => JSON.parse(await readFile(join(dir, file), "utf8")) as Stored));
  };
  const setStateLabel = async (id: string, label: string): Promise<void> => {
    const stored = await read(id);
    const { add, remove, labels } = swapStateLabel(stored.labels ?? [], label);
    if (add.length === 0 && remove.length === 0) return;
    await write({ ...stored, labels });
  };
  const comment = async (id: string, body: string): Promise<void> => {
    await mkdir(dir, { recursive: true });
    await appendFile(commentsFile(dir, id), commentEntry(clock(), body), "utf8");
  };
  /** One past the highest integer id in the folder; ids that are not integers take no part. */
  const nextId = async (): Promise<string> => String(Math.max(0, ...(await all()).map((s) => s.id).filter((id) => /^\d+$/.test(id)).map(Number)) + 1);
  const edit = async (id: string, change: (stored: Stored) => Partial<Stored>): Promise<void> => {
    const stored = await read(id);
    await write({ ...stored, ...change(stored) });
  };
  const { running, blocked } = stateLabels(labelPrefix);
  return {
    getIssue,
    children: async (parent) => [...((await read(parent)).children ?? [])],
    async parent(id) {
      await read(id);
      return (await all()).find((stored) => stored.children?.includes(id))?.id;
    },
    async blockers(id) {
      const stored = await read(id);
      const qualified = (stored.blockedBy ?? []).find(isQualifiedRef);
      if (qualified !== undefined) throw unsupportedQualifiedRef("local issues", qualified);
      const open: string[] = [];
      for (const blocker of stored.blockedBy ?? []) if ((await getIssue(blocker)).state !== "closed") open.push(blocker);
      return open;
    },
    claim: (id) => setStateLabel(id, running),
    async block(id, text) {
      await setStateLabel(id, blocked);
      await comment(id, text);
    },
    async close(id, text) {
      if (text !== undefined) await comment(id, text);
      await write({ ...(await read(id)), state: "closed" });
    },
    setStateLabel,
    comment,
    async isClosed(id) {
      if (isQualifiedRef(id)) throw unsupportedQualifiedRef("local issues", id);
      return (await getIssue(id)).state === "closed";
    },
    async list({ labels }) {
      const issues = (await all()).map(toIssue).filter((i) => matchesList(i, labels));
      return issues.sort(byId);
    },
    async create({ title, body, kind }) {
      const id = await nextId();
      await write({ id, title, body, labels: withKindLabel([], kind), state: "open" });
      return id;
    },
    async createChild(parent, { title, body, blockedBy }) {
      const stored = await read(parent);
      const id = await nextId();
      await write({ id, title, body, labels: withKindLabel([], "task"), state: "open", blockedBy: [...blockedBy] });
      await write({ ...stored, children: [...(stored.children ?? []), id] });
      return id;
    },
    setKind: (id, kind) => edit(id, (s) => ({ labels: withKindLabel(s.labels ?? [], kind) })),
    setBody: (id, body) => edit(id, () => ({ body })),
    addLabel: (id, label) => edit(id, (s) => ({ labels: (s.labels ?? []).includes(label) ? (s.labels ?? []) : [...(s.labels ?? []), label] })),
    removeLabel: (id, label) => edit(id, (s) => ({ labels: (s.labels ?? []).filter((l) => l !== label) })),
    setBlockers: (id, ids) => edit(id, () => ({ blockedBy: [...ids] })),
    /** The comment file read back; none written yet is no comments. */
    async comments(id) {
      const text = await readFile(commentsFile(dir, id), "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      return parseComments(text);
    },
  };
};
