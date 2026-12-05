/**
 * `sous issue view | create | child | edit | label | ready`: the configured
 * tracker for a session that cannot call the engine's adapters, so a
 * planning session or a skill reads and authors issues with one command
 * family on every tracker instead of each tracker's own CLI. An issue is
 * named as `sous run` names it and found through the same lookup; every
 * input is checked before anything is written, so a typo half-creates
 * nothing. Bodies come from a file or stdin, never from an inline flag, so
 * no prompt has to quote a multi-line body for a shell.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ENGINE_VERSION, engineCheckOf, engineRefusalOf } from "../config/engine.js";
import { REPO_LABEL, repoEntries } from "../config/repos.js";
import { messageOf } from "../config/schema.js";
import { loadSettings, requiredTracker, SETTINGS_FILE } from "../config/settings.js";
import type { Lookup, LookupEntry } from "../lookup.js";
import { ISSUE_KINDS, isIssueKind, isIssueNotFound, isQualifiedRef, type Issue, type IssueComment, type IssueKind, type IssueState } from "../ports/tracker.js";
import { repoRootOf } from "../root.js";
import { entryOf } from "./run.js";

export type IssueDeps = {
  /** The project root (`.sous/`) the command was started on. */
  root: string;
  /** The entries and their trackers (`lookupOf`), as `sous run` finds issues; `only` loads that entry alone. Called once the arguments parse. */
  lookup: (only?: string) => Promise<Lookup>;
  /** All of stdin, for `--body-file -`. */
  readStdin: () => Promise<string>;
  /** The running engine's version, checked against the project's `engine:`; injectable for tests. */
  engineVersion?: string;
  out: (line: string) => void;
  err: (line: string) => void;
};

export const USAGE = `usage:
  sous issue view <issue> [--json]
  sous issue create --title <t> --kind feature|task|bug [--body-file <f>] [--repo <name>]
  sous issue child <parent> --title <t> [--body-file <f>] [--blocked-by <issue>]...
  sous issue edit <issue> [--body-file <f>] [--kind <k>] [--blocked-by <issue>]...
  sous issue label <issue> [--add <l>]... [--remove <l>]...
  sous issue ready <issue>`;

const VERBS = ["view", "create", "child", "edit", "label", "ready"] as const;
type Verb = (typeof VERBS)[number];

/** A failure the command reports as one line and exit 1. */
class Refusal extends Error {}

const refuse = (message: string): never => {
  throw new Refusal(message);
};

/** The flags each verb takes: `value` once, `list` repeatable, `bool` alone. */
const FLAGS: Record<Verb, Record<string, "value" | "list" | "bool">> = {
  view: { "--json": "bool" },
  create: { "--title": "value", "--kind": "value", "--body-file": "value", "--repo": "value" },
  child: { "--title": "value", "--body-file": "value", "--blocked-by": "list" },
  edit: { "--body-file": "value", "--kind": "value", "--blocked-by": "list" },
  label: { "--add": "list", "--remove": "list" },
  ready: {},
};

type Parsed = { verb: Verb; positional: string[]; values: Map<string, string>; lists: Map<string, string[]>; flags: Set<string> };

const parse = (args: readonly string[]): Parsed => {
  const [verb, ...rest] = args;
  if (verb === undefined) return refuse(`a verb is needed\n${USAGE}`);
  if (!(VERBS as readonly string[]).includes(verb)) return refuse(`unknown verb ${verb}; one of ${VERBS.join(", ")}`);
  const known = FLAGS[verb as Verb];
  const parsed: Parsed = { verb: verb as Verb, positional: [], values: new Map(), lists: new Map(), flags: new Set() };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (!arg.startsWith("--")) {
      parsed.positional.push(arg);
      continue;
    }
    const kind = known[arg];
    if (kind === undefined) return refuse(`unknown option ${arg} for ${verb}`);
    if (kind === "bool") {
      parsed.flags.add(arg);
      continue;
    }
    const value = rest[++i];
    if (value === undefined || value === "" || (value.startsWith("--") && value !== "-")) return refuse(`${arg} takes a value`);
    if (kind === "value") parsed.values.set(arg, value);
    else parsed.lists.set(arg, [...(parsed.lists.get(arg) ?? []), value]);
  }
  return parsed;
};

/** The one issue `<issue>` names, for every verb but `create`. */
const theIssue = (parsed: Parsed): string => {
  if (parsed.positional.length === 0) return refuse(`${parsed.verb} needs an issue`);
  if (parsed.positional.length > 1) return refuse(`${parsed.verb} takes one issue, not ${parsed.positional.join(" ")}`);
  return parsed.positional[0]!;
};

const kindOf = (value: string): IssueKind => (isIssueKind(value) ? value : refuse(`--kind takes ${ISSUE_KINDS.slice(0, -1).join(", ")} or ${ISSUE_KINDS.at(-1)}, not ${value}`));

const trackerName = (entry: LookupEntry): string => `${entry.location.type} ${entry.location.at}`;

const keyOf = (entry: LookupEntry): string => `${entry.location.type}\n${entry.location.at}`;

/** The issue a tracker holds under `id`, `undefined` when it holds none; any other failure is the tracker's and stops the command. */
const ask = async (entry: LookupEntry, id: string): Promise<Issue | undefined> => {
  try {
    return await entry.tracker.getIssue(id);
  } catch (error) {
    if (isIssueNotFound(error)) return undefined;
    throw error;
  }
};

/** An issue and the entry it is authored through. */
type Found = { issue: Issue; entry: LookupEntry };

export const issueCommand = async (args: readonly string[], deps: IssueDeps): Promise<number> => {
  const { root, out, err } = deps;
  const version = deps.engineVersion ?? ENGINE_VERSION;
  // The gate `sous run` keeps: a repository written for another engine is refused before its settings load.
  const refusal = engineRefusalOf(engineCheckOf(root, version, repoRootOf(root)), version);
  if (refusal !== undefined) {
    err(`sous issue: ${refusal}`);
    return 1;
  }
  try {
    const parsed = parse(args);
    const settings = loadSettings(join(root, SETTINGS_FILE));
    const entries = repoEntries(root, settings);
    const home = entries !== undefined;
    const names = (entries ?? []).map((e) => e.name).join(", ");

    /** The entries, or the one named; a name that is no entry is refused before anything loads. */
    const entriesFor = async (named: string | undefined, what: string): Promise<LookupEntry[]> => {
      if (named === undefined) return (await deps.lookup()).repos;
      if (!home) return refuse(`${what} names an entry, but this repository has no repos:`);
      if (!entries.some((e) => e.name === named)) return refuse(`${what}: ${named} names no entry of repos: (${names})`);
      const lookup = await deps.lookup(named);
      const entry = lookup.repos.find((r) => r.name === named);
      if (entry === undefined) return refuse(`${what}: ${lookup.unrunnable.find((u) => u.name === named)?.reason ?? `${named} is not served`}`);
      return [entry];
    };

    /** `<issue>` as `sous run` takes it: a bare id or `#id` asked of every distinct tracker, `name#id` of that entry's alone. */
    const find = async (ref: string): Promise<Found> => {
      const { entry: named, issue: raw } = entryOf(ref);
      const id = raw.replace(/^#/, "");
      if (id === "") return refuse(`${ref} names no issue`);
      const candidates = await entriesFor(named, ref);
      const trackers = new Map<string, LookupEntry[]>();
      for (const entry of candidates) trackers.set(keyOf(entry), [...(trackers.get(keyOf(entry)) ?? []), entry]);
      const found: { issue: Issue; on: LookupEntry[] }[] = [];
      for (const on of trackers.values()) {
        const issue = await ask(on[0]!, id);
        if (issue !== undefined) found.push({ issue, on });
      }
      if (found.length === 0) return refuse(`issue ${id} is not in the tracker (${[...trackers.values()].map((on) => trackerName(on[0]!)).join(", ")})`);
      if (found.length > 1) return refuse(`issue ${id} is in several trackers; name the entry: ${found.map(({ on }) => `${on[0]!.name}#${id}`).join(", ")}`);
      const [{ issue, on }] = found as [{ issue: Issue; on: LookupEntry[] }];
      // On a shared tracker the issue's own `repo:<name>` label says whose it is.
      const entry = on.find((e) => issue.labels.includes(`${REPO_LABEL}${e.name}`)) ?? on[0]!;
      return { issue, entry };
    };

    /** `#id`, or `name#id` in a home repository: one spelling a later `sous issue` or `sous run` takes back. */
    const refOf = (entry: LookupEntry, issue: Pick<Issue, "id" | "ref">): string => (home ? `${entry.name}#${issue.id}` : issue.ref);

    /** Each `--blocked-by` as an id of `on`'s tracker; one on another tracker, or unknown, is refused. */
    const blockersOf = async (on: Found): Promise<string[] | undefined> => {
      const listed = parsed.lists.get("--blocked-by");
      if (listed === undefined) return undefined;
      const ids: string[] = [];
      for (const ref of listed) {
        const { entry: named, issue: raw } = entryOf(ref);
        const id = raw.replace(/^#/, "");
        if (named !== undefined) {
          const [entry] = await entriesFor(named, `--blocked-by ${ref}`);
          if (keyOf(entry!) !== keyOf(on.entry)) return refuse(`--blocked-by ${ref}: ${named} keeps its issues in another tracker than ${refOf(on.entry, on.issue)}`);
        }
        if ((await ask(on.entry, id)) === undefined) return refuse(`--blocked-by ${ref}: issue ${id} is not in the tracker (${trackerName(on.entry)})`);
        ids.push(id);
      }
      return ids;
    };

    const bodyOf = async (): Promise<string | undefined> => {
      const file = parsed.values.get("--body-file");
      if (file === undefined) return undefined;
      if (file === "-") return deps.readStdin();
      return readFile(file, "utf8").catch((error: unknown) => refuse(`--body-file ${file} cannot be read: ${messageOf(error)}`));
    };

    const title = (): string => parsed.values.get("--title") ?? refuse(`${parsed.verb} needs --title <title>`);

    switch (parsed.verb) {
      case "view": {
        const found = await find(theIssue(parsed));
        const view = await viewOf(found, refOf);
        for (const line of parsed.flags.has("--json") ? [JSON.stringify(view, null, 2)] : renderView(view)) out(line);
        return 0;
      }
      case "create": {
        if (parsed.positional.length > 0) return refuse(`create takes no issue, not ${parsed.positional.join(" ")}`);
        const input = { title: title(), kind: kindOf(parsed.values.get("--kind") ?? refuse("create needs --kind feature|task|bug")) };
        const repo = parsed.values.get("--repo");
        if (!home && repo !== undefined) return refuse("--repo names an entry of a home repository; this repository has no repos:");
        if (home && repo === undefined) return refuse(`create in a home repository needs --repo <name> (${names})`);
        if (repo !== undefined && !entries!.some((e) => e.name === repo)) return refuse(`--repo ${repo} names no entry of repos: (${names})`);
        const [entry] = await entriesFor(repo, `--repo ${repo}`);
        const body = (await bodyOf()) ?? "";
        const id = await entry!.tracker.create({ ...input, body });
        // Routable from the moment it exists: on a shared tracker the label is what names the entry.
        if (entry!.shared) await entry!.tracker.addLabel(id, `${REPO_LABEL}${entry!.name}`);
        out(refOf(entry!, await entry!.tracker.getIssue(id)));
        return 0;
      }
      case "child": {
        const parent = await find(theIssue(parsed));
        const childTitle = title();
        const blockedBy = (await blockersOf(parent)) ?? [];
        const body = (await bodyOf()) ?? "";
        const { tracker } = parent.entry;
        const id = await tracker.createChild(parent.issue.id, { title: childTitle, body, blockedBy });
        // A feature's children never land in another repository.
        for (const label of parent.issue.labels.filter((l) => l.startsWith(REPO_LABEL))) await tracker.addLabel(id, label);
        out(refOf(parent.entry, await tracker.getIssue(id)));
        return 0;
      }
      case "edit": {
        const found = await find(theIssue(parsed));
        const kind = parsed.values.has("--kind") ? kindOf(parsed.values.get("--kind")!) : undefined;
        const blockers = await blockersOf(found);
        const body = await bodyOf();
        if (kind === undefined && blockers === undefined && body === undefined) return refuse("edit needs --body-file, --kind or --blocked-by");
        const { tracker } = found.entry;
        if (body !== undefined) await tracker.setBody(found.issue.id, body);
        if (kind !== undefined) await tracker.setKind(found.issue.id, kind);
        if (blockers !== undefined) await tracker.setBlockers(found.issue.id, blockers);
        return 0;
      }
      case "label": {
        const found = await find(theIssue(parsed));
        const add = parsed.lists.get("--add") ?? [];
        const remove = parsed.lists.get("--remove") ?? [];
        if (add.length === 0 && remove.length === 0) return refuse("label needs --add <label> or --remove <label>");
        for (const label of add) await found.entry.tracker.addLabel(found.issue.id, label);
        for (const label of remove) await found.entry.tracker.removeLabel(found.issue.id, label);
        return 0;
      }
      case "ready": {
        const found = await find(theIssue(parsed));
        const file = join(found.entry.root, SETTINGS_FILE);
        const { labels } = requiredTracker(loadSettings(file), file);
        await found.entry.tracker.setStateLabel(found.issue.id, `${labels}:ready`);
        return 0;
      }
    }
  } catch (error) {
    err(`sous issue: ${messageOf(error)}`);
    return 1;
  }
};

/** Another issue as `view` names it. */
export type IssueLink = { ref: string; title: string; state: IssueState };

/** What `sous issue view` shows, the `--json` form as it is printed. */
export type IssueView = {
  ref: string;
  id: string;
  title: string;
  state: IssueState;
  kind: IssueKind | null;
  labels: string[];
  parent: IssueLink | null;
  children: IssueLink[];
  /** The blockers still open. */
  blockers: IssueLink[];
  comments: IssueComment[];
  body: string;
};

const viewOf = async ({ issue, entry }: Found, refOf: (entry: LookupEntry, issue: Pick<Issue, "id" | "ref">) => string): Promise<IssueView> => {
  const { tracker } = entry;
  const link = async (id: string): Promise<IssueLink> => {
    // A blocker in another repository is named whole; this tracker cannot read it.
    if (isQualifiedRef(id)) return { ref: id, title: "", state: "open" };
    const other = await tracker.getIssue(id);
    return { ref: refOf(entry, other), title: other.title, state: other.state };
  };
  const parent = await tracker.parent(issue.id);
  return {
    ref: refOf(entry, issue),
    id: issue.id,
    title: issue.title,
    state: issue.state,
    kind: issue.kind ?? null,
    labels: issue.labels,
    parent: parent === undefined ? null : await link(parent),
    children: await Promise.all((await tracker.children(issue.id)).map(link)),
    blockers: await Promise.all((await tracker.blockers(issue.id)).map(link)),
    comments: await tracker.comments(issue.id),
    body: issue.body,
  };
};

const linkLine = (l: IssueLink): string => [l.ref, l.state, l.title].filter((part) => part !== "").join("  ");

/** The plain `view`: one fact per line, lists and texts indented under their name. */
export const renderView = (view: IssueView): string[] => {
  const field = (name: string, value: string): string => `${`${name}:`.padEnd(10)}${value}`;
  const list = (name: string, lines: string[]): string[] => (lines.length === 0 ? [field(name, "none")] : [`${name}:`, ...lines]);
  const indent = (text: string, by: string): string[] => text.trimEnd().split("\n").map((l) => `${by}${l}`);
  return [
    field("ref", view.ref),
    field("title", view.title),
    field("state", view.state),
    field("kind", view.kind ?? "none"),
    field("labels", view.labels.length === 0 ? "none" : view.labels.join(", ")),
    field("parent", view.parent === null ? "none" : linkLine(view.parent)),
    ...list("children", view.children.map((c) => `  ${linkLine(c)}`)),
    ...list("blockers", view.blockers.map((b) => `  ${linkLine(b)}`)),
    ...list("comments", view.comments.flatMap((c) => [`  ${c.at}`, ...indent(c.body, "    ")])),
    ...(view.body.trim() === "" ? [field("body", "none")] : ["body:", ...indent(view.body, "  ")]),
  ];
};
