/**
 * The `Tracker` port over bd, for `sous run <bead-id>`. Issues are
 * read live with `bd show`. The lifecycle writes to bd only when asked:
 * `claim` is `bd update --claim` under an actor naming the run's branch, so
 * two runs never take the same bead; `close` is `bd close`; `block` adds the
 * blocked label. Comments go to `<dir>/<id>/comments.md` (dir: the runs
 * folder), since bd has no comments. An epic's beads are its children, by
 * priority then age; `blocks` edges are the blockers. Authoring writes the
 * same shapes: a kind is the bead's issue type (feature as epic), a child is
 * `bd create --parent`, a blocker is `bd dep add`, a body is the description
 * with the other text fields cleared.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { SousError } from "../exec/errors.js";
import { byId, commentEntry, IssueNotFoundError, isQualifiedRef, kindOfLabels, matchesList, parseComments, stateLabels, unsupportedQualifiedRef, swapStateLabel, type Tracker, type Issue, type IssueKind } from "../ports/tracker.js";
import { silentLogger, type Logger } from "../ports/logger.js";
import { safeId } from "../session/paths.js";
import { exec as defaultExec, type Exec } from "./exec.js";

type Dependency = { id?: string; depends_on_id?: string; type?: string; dependency_type?: string; status?: string };

type Bead = {
  id: string;
  title: string;
  description?: string;
  design?: string;
  acceptance_criteria?: string;
  notes?: string;
  issue_type?: string;
  status?: string;
  labels?: string[];
  parent?: string | null;
  priority?: number;
  created_at?: string;
  /** `bd show` expands each dependency to the bead with `dependency_type`; `bd list` keeps `{ depends_on_id, type }`. */
  dependencies?: Dependency[] | null;
};

/** bd's own labels, plus `type:*` for the bd type so flows' `allowedLabels` match without labelling by hand, and `bead:<id>` so a step can reach the bead in bd. */
export const labelsOf = (bead: Bead): string[] => {
  const type = bead.issue_type === "bug" ? "bug" : bead.issue_type === "feature" || bead.issue_type === "epic" ? "feature" : "task";
  return [...(bead.labels ?? []), `type:${type}`, `bead:${bead.id}`];
};

/** Work order inside an epic: highest priority (lowest number) first, then the oldest. */
export const compareBeads = (a: Bead, b: Bead): number =>
  (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) || (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id);

/** The bead's text as one issue body: description, then design, acceptance criteria and notes under headings. */
const bodyOf = (bead: Bead): string =>
  [
    bead.description ?? "",
    ...(bead.design ? [`## Design\n\n${bead.design}`] : []),
    ...(bead.acceptance_criteria ? [`## Acceptance Criteria\n\n${bead.acceptance_criteria}`] : []),
    ...(bead.notes ? [`## Notes\n\n${bead.notes}`] : []),
  ]
    .filter((part) => part !== "")
    .join("\n\n");

/** Who holds a claimed bead: the git user plus the run's branch, so a human and a run on the same machine stay apart. */
export const actorOf = (user: string, branch: string): string => `${user.trim() === "" ? "sous" : user.trim()} (sous:${branch})`;

/** The bd issue type a kind is written as: a feature is an epic, as an epic reads back as a feature. */
const typeOf = (kind: IssueKind): string => (kind === "feature" ? "epic" : kind);

/** The ids a bead's `blocks` edges point at, closed ones included. */
const blocksOf = (bead: Bead): string[] =>
  (bead.dependencies ?? []).filter((d) => (d.dependency_type ?? d.type) === "blocks").map((d) => d.id ?? d.depends_on_id ?? "").filter((b) => b !== "");

/** bd's global flags that take a value, written before the verb. */
const GLOBAL_VALUE_FLAGS = new Set(["--actor", "--db"]);

/** A request as its diagnostic line names it: the verb and the issue, global flags left out (`bd update bd-a3f8`, `bd dep add bd-1`). */
export const requestLine = (args: readonly string[]): string => {
  let i = 0;
  while (i < args.length && (args[i] ?? "").startsWith("-")) i += GLOBAL_VALUE_FLAGS.has(args[i] ?? "") ? 2 : 1;
  const words: string[] = [];
  for (; i < args.length && words.length < 3 && !(args[i] ?? "").startsWith("-"); i++) words.push(args[i] ?? "");
  return `bd ${words.join(" ")}`;
};

/** `log`: each bd request at `debug`, by its verb and issue. */
export type BeadsOptions = { dir: string; cwd: string; labelPrefix?: string; exec?: Exec; clock?: () => Date; log?: Logger };

export const createBeadsTracker = ({ dir, cwd, labelPrefix = "sous", exec = defaultExec, clock = () => new Date(), log = silentLogger }: BeadsOptions): Tracker => {
  const bd = async (args: readonly string[]): Promise<string> => {
    log.debug(requestLine(args));
    const result = await exec("bd", args, { cwd });
    if (result.code !== 0) throw new SousError(`beads: bd ${args.slice(0, 2).join(" ")} failed (exit ${result.code}): ${result.stderr.trim() || result.stdout.trim()}`);
    return result.stdout;
  };

  const json = async (args: readonly string[]): Promise<unknown> => {
    const stdout = await bd(args);
    try {
      return JSON.parse(stdout);
    } catch {
      throw new SousError(`beads: bd ${args.join(" ")} printed no JSON`);
    }
  };

  const show = async (id: string): Promise<Bead> => {
    const payload = await json(["show", id, "--json"]);
    // bd prints an array of one object on a hit and an object with `error` on a miss.
    const first = Array.isArray(payload) ? (payload[0] as unknown) : undefined;
    if (typeof first !== "object" || first === null) throw new IssueNotFoundError(`beads: no bead ${id}`);
    return first as Bead;
  };

  const toIssue = (bead: Bead): Issue => {
    const labels = labelsOf(bead);
    const kind = kindOfLabels(labels);
    return { id: bead.id, ref: bead.id, title: bead.title, body: bodyOf(bead), labels, state: bead.status === "closed" ? "closed" : "open", ...(kind !== undefined ? { kind } : {}) };
  };

  const getIssue = async (id: string): Promise<Issue> => toIssue(await show(id));

  const setStateLabel = async (id: string, label: string): Promise<void> => {
    const { add, remove } = swapStateLabel((await getIssue(id)).labels, label);
    if (add.length === 0 && remove.length === 0) return;
    await bd(["update", id, ...add.flatMap((l) => ["--add-label", l]), ...remove.flatMap((l) => ["--remove-label", l])]);
  };

  const commentsPath = (id: string): string => join(dir, safeId(id), "comments.md");

  const comment = async (id: string, body: string): Promise<void> => {
    await mkdir(join(dir, safeId(id)), { recursive: true });
    await appendFile(commentsPath(id), commentEntry(clock(), body), "utf8");
  };

  /** `bd create ... --json` prints the new bead; its id is the answer. */
  const create = async (args: readonly string[]): Promise<string> => {
    const created = await json(["create", ...args, "--json"]);
    const id = typeof created === "object" && created !== null ? (created as { id?: unknown }).id : undefined;
    if (typeof id !== "string" || id === "") throw new SousError("beads: bd create printed no id");
    return id;
  };

  return {
    getIssue,
    async create({ title, body, kind }) {
      return create(["--title", title, "--type", typeOf(kind), "--description", body]);
    },
    async createChild(parent, { title, body, blockedBy }) {
      // bd copies the parent's labels by default; a child starts with none, as on the other trackers.
      const id = await create(["--title", title, "--type", "task", "--parent", parent, "--no-inherit-labels", "--description", body]);
      for (const blocker of blockedBy) await bd(["dep", "add", id, blocker]);
      return id;
    },
    async setKind(id, kind) {
      await bd(["update", id, "--type", typeOf(kind)]);
    },
    async setBody(id, body) {
      // getIssue joins description, design, acceptance criteria and notes; the body is the description alone.
      await bd(["update", id, "--description", body, "--design", "", "--acceptance", "", "--notes", ""]);
    },
    async addLabel(id, label) {
      if ((await show(id)).labels?.includes(label) === true) return;
      await bd(["update", id, "--add-label", label]);
    },
    async removeLabel(id, label) {
      if ((await show(id)).labels?.includes(label) !== true) return;
      await bd(["update", id, "--remove-label", label]);
    },
    async setBlockers(id, ids) {
      const current = blocksOf(await show(id));
      for (const gone of current.filter((b) => !ids.includes(b))) await bd(["dep", "remove", id, gone]);
      for (const added of ids.filter((b) => !current.includes(b))) await bd(["dep", "add", id, added]);
    },
    /** The comment file `comment` appends to; none written yet is no comments. */
    async comments(id) {
      const text = await readFile(commentsPath(id), "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      return parseComments(text);
    },
    async children(parent) {
      const payload = await json(["list", "--parent", parent, "--all", "-n", "0", "--json"]);
      const beads = Array.isArray(payload) ? (payload as Bead[]) : [];
      return beads.sort(compareBeads).map((b) => b.id);
    },
    async parent(id) {
      const parent = (await show(id)).parent;
      return typeof parent === "string" && parent !== "" ? parent : undefined;
    },
    async blockers(id) {
      const deps = (await show(id)).dependencies ?? [];
      return deps.filter((d) => (d.dependency_type ?? d.type) === "blocks" && d.status !== "closed").map((d) => d.id ?? d.depends_on_id ?? "").filter((b) => b !== "");
    },
    async claim(id, { branch }) {
      const user = await exec("git", ["config", "user.name"], { cwd });
      await bd(["--actor", actorOf(user.code === 0 ? user.stdout : "", branch), "update", id, "--claim"]);
    },
    async block(id, text) {
      await setStateLabel(id, stateLabels(labelPrefix).blocked);
      await comment(id, text);
    },
    async close(id, text) {
      if (text !== undefined) await comment(id, text);
      await bd(["close", id, "--reason", text ?? "closed by sous"]);
    },
    setStateLabel,
    comment,
    async isClosed(id) {
      if (isQualifiedRef(id)) throw unsupportedQualifiedRef("beads", id);
      return (await getIssue(id)).state === "closed";
    },
    async list({ labels }) {
      // `type:*` and `bead:*` are labels sous adds on read; bd filters its own, the rest is matched here. bd's default leaves closed beads out.
      const own = labels.filter((l) => !l.startsWith("type:") && !l.startsWith("bead:"));
      const payload = await json(["list", ...own.flatMap((l) => ["--label", l]), "-n", "0", "--json"]);
      return (Array.isArray(payload) ? (payload as Bead[]) : [])
        .map(toIssue)
        .filter((i) => matchesList(i, labels))
        .sort(byId);
    },
  };
};
