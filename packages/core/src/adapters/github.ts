/**
 * GitHub over the `gh` CLI. Transient failures (network, 5xx, rate limit)
 * are retried with a short backoff so a flaky connection does not fail a
 * long run; anything else throws with stderr.
 */
import { byId, IssueNotFoundError, KIND_LABEL, kindOfLabels, matchesList, QUALIFIED_REF, stateLabels, swapStateLabel, type Tracker, type Issue } from "../ports/tracker.js";
import { silentLogger, type Logger } from "../ports/logger.js";
import { exec as defaultExec, ExecError, must, type Exec } from "./exec.js";

export type GitHubOptions = {
  exec?: Exec;
  /** Where `gh` runs; it never decides the repository, `repo` does. */
  cwd?: string;
  /**
   * `owner/name` of the repository the issues live in: `-R` on every command,
   * the path of every `gh api` endpoint (which has no `-R`). `tracker.repo`
   * in `sous.yaml`; never the checkout's origin.
   */
  repo: string;
  /** `sous` of `sous:running`; `tracker.labels` in `sous.yaml`. */
  labelPrefix?: string;
  /** Retries after the first failed attempt. */
  retries?: number;
  /** Backoff before retry `attempt` (1-based), in ms. */
  backoffMs?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
  /** The retry line; the logger's `warn` unless given, `console.warn` without a logger. */
  warn?: (message: string) => void;
  /** Each request at `debug`, by its verb and issue (`gh issue view 83`). */
  log?: Logger;
};

const TRANSIENT = /HTTP 5\d\d|timeout|timed out|TLS|connection reset|EOF|rate limit|ECONNRESET|ENOTFOUND|EAI_AGAIN/i;

export const isTransient = (stderr: string): boolean => TRANSIENT.test(stderr);

const ISSUE_FIELDS = "number,title,body,labels,state";

/** One line per issue of a `dependencies/blocked_by` listing: its database id (what the write endpoints take), number, state and repository. */
const DEPENDENCY_JQ = ".[] | {id, number, state, repository_url}";

type RawDependency = { id: number; number: number; state: string; repository_url: string };

/** What `gh issue view` prints for a number the repository has no issue or pull request under. */
const NO_SUCH_ISSUE = /Could not resolve to an? (issue|pull ?request)/i;

export type LabelSpec = { color: string; description: string };

/** Colours and descriptions for the labels sous creates; any other label gets GitHub's default grey. */
export const labelSpec = (prefix: string, name: string): LabelSpec => {
  const { running, blocked } = stateLabels(prefix);
  if (name === running) return { color: "1d76db", description: "sous run in progress" };
  if (name === blocked) return { color: "d93f0b", description: "sous run stopped; needs a human" };
  if (name === `${prefix}:merged`) return { color: "0e8a16", description: "sous squashed the branch into main" };
  return { color: "ededed", description: "" };
};

type RawIssue = {
  number: number;
  title: string;
  body?: string | null;
  labels?: { name: string }[];
  state?: string;
};

/** Flags of `gh api` that take a value; anything else starting with `-` stands alone. */
const API_VALUE_FLAGS = new Set(["--method", "-X", "--jq", "-q", "-f", "-F", "--field", "--raw-field", "-H", "--header", "--input", "--template", "-t"]);

/**
 * A request as its diagnostic line names it: the verb and the issue.
 * `gh issue view 83`, `gh label create sous:running`; an api call by its
 * method and path, `gh api POST repos/acme/web/issues/83/sub_issues`.
 */
export const requestLine = (args: readonly string[]): string => {
  if (args[0] !== "api") return `gh ${args.slice(0, 3).join(" ")}`;
  let method = "GET";
  let path = "";
  for (let i = 1; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--method" || arg === "-X") method = args[++i] ?? method;
    else if (API_VALUE_FLAGS.has(arg)) i++;
    else if (!arg.startsWith("-") && path === "") path = arg;
  }
  return `gh api ${method} ${path}`;
};

/** GitHub ids are the issue numbers; `#96` is how GitHub itself links them. */
export const toIssue = (raw: RawIssue): Issue => {
  const labels = (raw.labels ?? []).map((l) => l.name);
  const kind = kindOfLabels(labels);
  return {
    id: String(raw.number),
    ref: `#${raw.number}`,
    title: raw.title,
    body: raw.body ?? "",
    state: raw.state?.toLowerCase() === "closed" ? "closed" : "open",
    labels,
    ...(kind !== undefined ? { kind } : {}),
  };
};

export const createGitHubTracker = (options: GitHubOptions): Tracker => {
  const {
    exec = defaultExec,
    labelPrefix = "sous",
    retries = 3,
    backoffMs = (attempt) => attempt * 2000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log = silentLogger,
    warn = (message) => (options.log ?? console).warn(message),
  } = options;
  const execOptions = options.cwd !== undefined ? { cwd: options.cwd } : {};

  const what = (args: readonly string[]) => `gh ${args.slice(0, 2).join(" ")}`;

  /** Addresses `options.repo`, unless the call names its own repository (`-R` of a qualified blocker). */
  const addressed = (args: readonly string[], own: boolean): readonly string[] => {
    const { repo } = options;
    if (own) return args;
    if (args[0] === "api") return args.map((a) => a.replace("repos/{owner}/{repo}/", `repos/${repo}/`));
    return [...args, "-R", repo];
  };

  const ghResult = async (command: readonly string[], own = false) => {
    const args = addressed(command, own);
    log.debug(requestLine(args));
    for (let attempt = 1; ; attempt++) {
      const result = await exec("gh", args, execOptions);
      if (result.code === 0 || attempt > retries || !isTransient(result.stderr)) return result;
      warn(`${new ExecError(what(args), result).message} (attempt ${attempt}/${retries + 1}, retrying)`);
      await sleep(backoffMs(attempt));
    }
  };

  const gh = async (args: readonly string[], own = false): Promise<string> => must(await ghResult(args, own), what(args));

  /** `#96` and `96` name the same issue. */
  const numberOf = (id: string): string => id.replace(/^#/, "");

  const getIssue = async (id: string): Promise<Issue> => {
    const args = ["issue", "view", numberOf(id), "--json", ISSUE_FIELDS];
    const result = await ghResult(args);
    // GitHub's own answer for a number the repository does not have; any other failure is the tracker's, not a miss.
    if (result.code !== 0 && NO_SUCH_ISSUE.test(result.stderr)) throw new IssueNotFoundError(new ExecError(what(addressed(args, false)), result).message);
    return toIssue(JSON.parse(must(result, what(addressed(args, false)))) as RawIssue);
  };

  /** The `owner/name` a REST `repository_url` ends in. */
  const repoOfUrl = (url: string): string => url.replace(/^.*\/repos\//, "");

  /** `12` for an issue of `options.repo`, `owner/repo#12` for one elsewhere. */
  const refOf = (dep: RawDependency): string => {
    const repo = repoOfUrl(dep.repository_url);
    return repo.toLowerCase() === options.repo.toLowerCase() ? String(dep.number) : `${repo}#${dep.number}`;
  };

  /** The native dependencies `id` is blocked by, open and closed. */
  const dependencies = async (id: string): Promise<RawDependency[]> => {
    const out = await gh(["api", "--paginate", `repos/{owner}/{repo}/issues/${numberOf(id)}/dependencies/blocked_by`, "--jq", DEPENDENCY_JQ]);
    return out
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as RawDependency);
  };

  /** An `owner/repo#n` blocker is asked of its own repository; anything else is an issue of this one. */
  const stateOf = async (ref: string): Promise<Issue["state"]> => {
    const qualified = QUALIFIED_REF.exec(ref);
    if (qualified === null) return (await getIssue(ref)).state;
    const [, repo = "", number = ""] = qualified;
    return toIssue(JSON.parse(await gh(["issue", "view", number, "-R", repo, "--json", ISSUE_FIELDS], true)) as RawIssue).state;
  };

  /**
   * A label must exist in the repository before an issue can carry it.
   * Creates `name` unless the repository has it; an existing label keeps the
   * colour and description a human gave it. Once per process is enough.
   */
  const ensured = new Set<string>();
  const ensureLabelExists = async (name: string): Promise<void> => {
    if (ensured.has(name)) return;
    const { color, description } = labelSpec(labelPrefix, name);
    const args = ["label", "create", name, "--color", color, "--description", description];
    const result = await ghResult(args);
    if (result.code !== 0 && !/already exists/i.test(result.stderr)) throw new ExecError(what(addressed(args, false)), result);
    ensured.add(name);
  };

  /** Writes a new open issue carrying `labels` and returns its number and its database id (what sub-issue and dependency writes take). */
  const newIssue = async (title: string, body: string, labels: readonly string[]): Promise<{ id: number; number: number }> => {
    for (const label of labels) await ensureLabelExists(label);
    const out = await gh(["api", "--method", "POST", "repos/{owner}/{repo}/issues", "-f", `title=${title}`, "-f", `body=${body}`, ...labels.flatMap((l) => ["-f", `labels[]=${l}`]), "--jq", "{id, number}"]);
    return JSON.parse(out) as { id: number; number: number };
  };

  /** The database id of a blocker given as `12`, `#12` or `owner/repo#12`. */
  const databaseIdOf = async (ref: string): Promise<string> => {
    const qualified = QUALIFIED_REF.exec(ref);
    const path = qualified === null ? `repos/{owner}/{repo}/issues/${numberOf(ref)}` : `repos/${qualified[1] ?? ""}/issues/${qualified[2] ?? ""}`;
    return (await gh(["api", path, "--jq", ".id"], qualified !== null)).trim();
  };

  const addBlocker = async (id: string, blocker: string): Promise<void> => {
    const blockerId = await databaseIdOf(blocker);
    await gh(["api", "--method", "POST", `repos/{owner}/{repo}/issues/${numberOf(id)}/dependencies/blocked_by`, "-F", `issue_id=${blockerId}`]);
  };

  /** A blocker id as `refOf` spells it: `12` for `#12`, a qualified ref unchanged. */
  const blockerKey = (ref: string): string => (QUALIFIED_REF.test(ref) ? ref : numberOf(ref));

  const setStateLabel = async (id: string, label: string): Promise<void> => {
    const { add, remove } = swapStateLabel((await getIssue(id)).labels, label);
    if (add.length === 0 && remove.length === 0) return;
    await ensureLabelExists(label);
    await gh(["issue", "edit", numberOf(id), ...add.flatMap((l) => ["--add-label", l]), ...remove.flatMap((l) => ["--remove-label", l])]);
  };

  const comment = async (id: string, body: string): Promise<void> => {
    await gh(["issue", "comment", numberOf(id), "--body", body]);
  };

  const { running, blocked } = stateLabels(labelPrefix);

  return {
    getIssue,
    async comments(id) {
      const raw = JSON.parse(await gh(["issue", "view", numberOf(id), "--json", "comments"])) as { comments?: { createdAt: string; body: string }[] };
      return (raw.comments ?? []).map((c) => ({ at: c.createdAt, body: c.body }));
    },
    async children(parent) {
      const out = await gh(["api", "--paginate", `repos/{owner}/{repo}/issues/${numberOf(parent)}/sub_issues`, "--jq", ".[].number"]);
      // Lowest number first: the order the sub-issues were written in.
      return out
        .split("\n")
        .filter((l) => l.trim().length > 0)
        .map(Number)
        .sort((a, b) => a - b)
        .map(String);
    },
    async parent(id) {
      const args = ["api", `repos/{owner}/{repo}/issues/${numberOf(id)}/parent`, "--jq", ".number"];
      const result = await ghResult(args);
      if (result.code === 0) return result.stdout.trim();
      if (/HTTP 404/.test(result.stderr)) return undefined;
      throw new ExecError(what(args), result);
    },
    async blockers(id) {
      return (await dependencies(id)).filter((d) => d.state.toLowerCase() !== "closed").map(refOf);
    },
    claim: (id) => setStateLabel(id, running),
    async block(id, text) {
      await setStateLabel(id, blocked);
      await comment(id, text);
    },
    async close(id, text) {
      if (text !== undefined) await comment(id, text);
      await gh(["issue", "close", numberOf(id)]);
    },
    setStateLabel,
    comment,
    isClosed: async (id) => (await stateOf(id)) === "closed",
    async create({ title, body, kind }) {
      return String((await newIssue(title, body, [`${KIND_LABEL}${kind}`])).number);
    },
    async createChild(parent, { title, body, blockedBy }) {
      const child = await newIssue(title, body, [`${KIND_LABEL}task`]);
      await gh(["api", "--method", "POST", `repos/{owner}/{repo}/issues/${numberOf(parent)}/sub_issues`, "-F", `sub_issue_id=${child.id}`]);
      for (const blocker of blockedBy) await addBlocker(String(child.number), blocker);
      return String(child.number);
    },
    async setKind(id, kind) {
      const label = `${KIND_LABEL}${kind}`;
      const labels = (await getIssue(id)).labels;
      const remove = labels.filter((l) => l.startsWith(KIND_LABEL) && l !== label);
      const add = labels.includes(label) ? [] : [label];
      if (add.length === 0 && remove.length === 0) return;
      for (const l of add) await ensureLabelExists(l);
      await gh(["issue", "edit", numberOf(id), ...add.flatMap((l) => ["--add-label", l]), ...remove.flatMap((l) => ["--remove-label", l])]);
    },
    async setBody(id, body) {
      await gh(["issue", "edit", numberOf(id), "--body", body]);
    },
    async addLabel(id, label) {
      await ensureLabelExists(label);
      await gh(["issue", "edit", numberOf(id), "--add-label", label]);
    },
    async removeLabel(id, label) {
      if (!(await getIssue(id)).labels.includes(label)) return;
      await gh(["issue", "edit", numberOf(id), "--remove-label", label]);
    },
    async setBlockers(id, ids) {
      const current = await dependencies(id);
      const wanted = [...new Set(ids.map(blockerKey))];
      const held = current.map(refOf);
      for (const blocker of wanted) if (!held.includes(blocker)) await addBlocker(id, blocker);
      for (const dep of current) {
        if (!wanted.includes(refOf(dep))) await gh(["api", "--method", "DELETE", `repos/{owner}/{repo}/issues/${numberOf(id)}/dependencies/blocked_by/${dep.id}`]);
      }
    },
    async list({ labels }) {
      // The REST endpoint pages to the end where `gh issue list` stops at its --limit. Its `labels` ANDs a
      // comma-separated list, so a label with a comma in it is matched here only; pull requests are left out.
      const asked = labels.filter((l) => !l.includes(","));
      const query = `state=open&per_page=100${asked.length > 0 ? `&labels=${encodeURIComponent(asked.join(","))}` : ""}`;
      const out = await gh(["api", "--paginate", `repos/{owner}/{repo}/issues?${query}`, "--jq", ".[] | select(.pull_request == null)"]);
      const rows = out.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as RawIssue);
      return rows
        .map(toIssue)
        .filter((i) => matchesList(i, labels))
        .sort(byId);
    },
  };
};
