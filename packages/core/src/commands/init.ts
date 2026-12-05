/**
 * `sous init`: copies a starter into `<repoRoot>/.sous/`, installs its
 * dependencies and puts the skills its `skills/INSTALL` lists where every
 * agent its flows name finds them, so a new project begins from working
 * flows instead of an empty folder.
 * The starter is copied, not linked: the project owns it from then on.
 * What stays manual is printed as a checklist, so nobody has to read the
 * manual to know what to adapt.
 */
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { PROVIDERS } from "../adapters/agent.js";
import { exec as defaultExec, type Exec } from "../adapters/exec.js";
import type { AgentKind } from "../config/flow.js";
import { ENGINE_VERSION, initialRange } from "../config/engine.js";
import { originRepoOf } from "../config/repos.js";
import { DEFAULT_SETTINGS, oldKeyRefusals, REPO_PLACEHOLDER, SETTINGS_FILE } from "../config/settings.js";
import { PROJECT_DIR } from "../root.js";

export const USAGE = "usage: sous init [--starter <name|dir>] [--force] [--no-install] [<path>]";

/** The starter's wrapper around the installed engine; `--no-install` leaves it out, since no engine is installed beside it. */
export const WRAPPER = "sous";

/** What a run leaves behind and what `npm install` creates; never committed. */
export const GITIGNORE = "logs/\nruns/\nlocks/\nworktrees/\nnode_modules/\n";

/** The list of skills init installs, in the starter's skills folder. */
export const INSTALL_FILE = "INSTALL";

/** The marker of an entry whose installed copy may be invoked by the model, whatever upstream says. */
export const MODEL_INVOCABLE = "model-invocable";

/**
 * One line of `skills/INSTALL`: a skill, whether its installed copy drops
 * the user-invoked flags, and whether it comes from the package's skills
 * folder because the starter has no folder of that name.
 */
export type InstallEntry = { name: string; modelInvocable: boolean; packaged: boolean };

/**
 * The entries of `text` (a `skills/INSTALL`), each resolved to the folder
 * of that name in `skillsDir` first and in `packageSkills` second; or every
 * line that is not `<name>` or `<name> model-invocable` or names a folder of
 * neither, as `<file>:<line>: "<line>" …`. `#` comments and blank lines are
 * skipped.
 */
export const parseInstall = (text: string, file: string, skillsDir: string, packageSkills: string): { entries: InstallEntry[] } | { errors: string[] } => {
  const entries: InstallEntry[] = [];
  const errors: string[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.replace(/#.*$/, "").trim();
    if (line === "") return;
    const quoted = `${file}:${i + 1}: ${JSON.stringify(line)}`;
    const [name = "", marker, ...rest] = line.split(/\s+/);
    const holds = (dir: string): boolean => existsSync(join(dir, name, "SKILL.md"));
    if (rest.length > 0 || (marker !== undefined && marker !== MODEL_INVOCABLE) || name.includes("/") || name.startsWith(".")) {
      errors.push(`${quoted} is not <name> or <name> ${MODEL_INVOCABLE}`);
    } else if (!holds(skillsDir) && !holds(packageSkills)) {
      errors.push(`${quoted} names no folder of ${skillsDir} or ${packageSkills}`);
    } else entries.push({ name, modelInvocable: marker === MODEL_INVOCABLE, packaged: !holds(skillsDir) });
  });
  return errors.length > 0 ? { errors } : { entries };
};

/** `text` without its lines matching `pattern`; every other byte stays. */
const withoutLines = (text: string, pattern: RegExp): string =>
  text
    .split(/(?<=\n)/)
    .filter((line) => !pattern.test(line))
    .join("");

/** `SKILL.md` without the `disable-model-invocation:` line of its front matter; the body is left alone. */
export const modelInvocableSkill = (text: string): string => {
  const end = text.startsWith("---") ? text.indexOf("\n---", 3) : -1;
  return end === -1 ? text : withoutLines(text.slice(0, end + 1), /^disable-model-invocation:/) + text.slice(end + 1);
};

/** `agents/openai.yaml` without its `allow_implicit_invocation:` line. */
export const modelInvocableOpenai = (text: string): string => withoutLines(text, /^\s*allow_implicit_invocation:/);

/** `key` of the top-level settings in `text` (a `sous.yaml`) when it is a non-empty string; settings problems are `sous validate`'s. */
const settingOf = (text: string, key: "skillsDir" | "flowsDir"): string => {
  try {
    const value: unknown = (parse(text) as Record<string, unknown> | null)?.[key];
    return typeof value === "string" && value !== "" ? value : DEFAULT_SETTINGS[key];
  } catch {
    return DEFAULT_SETTINGS[key];
  }
};

/**
 * The agent kinds the flows in `flowsDir` name, in the order of `PROVIDERS`;
 * `claude` when they name none or there are no flows. A flow that does not
 * parse, or a kind the engine does not know, is left to `sous validate`.
 */
export const agentKindsOf = async (flowsDir: string): Promise<AgentKind[]> => {
  const named = new Set<string>();
  const files = existsSync(flowsDir) ? (await readdir(flowsDir)).filter((f) => /\.ya?ml$/.test(f)) : [];
  for (const file of files) {
    try {
      const steps: unknown = (parse(await readFile(join(flowsDir, file), "utf8")) as Record<string, unknown> | null)?.["steps"];
      for (const step of Array.isArray(steps) ? steps : []) {
        const kind: unknown = (step as { agent?: { kind?: unknown } } | null)?.agent?.kind;
        if (typeof kind === "string") named.add(kind);
      }
    } catch {
      // validate names it
    }
  }
  const kinds = (Object.keys(PROVIDERS) as AgentKind[]).filter((kind) => named.has(kind));
  return kinds.length > 0 ? kinds : ["claude"];
};

/**
 * Copies the skill folder `name` of `from` (the project's skills folder,
 * or the package's for a packaged entry) into every folder of `targets`,
 * dropping the flag lines of a model-invocable entry. A folder already
 * there is replaced whole, so no file of an older copy stays behind; init
 * reaches this only with `--force` for such a folder.
 */
const installSkill = async ({ name, modelInvocable }: InstallEntry, from: string, targets: readonly string[]): Promise<void> => {
  for (const target of targets) {
    const dest = join(target, name);
    await mkdir(target, { recursive: true });
    await rm(dest, { recursive: true, force: true });
    await cp(join(from, name), dest, { recursive: true });
    if (!modelInvocable) continue;
    const skill = join(dest, "SKILL.md");
    await writeFile(skill, modelInvocableSkill(await readFile(skill, "utf8")), "utf8");
    const openai = join(dest, "agents", "openai.yaml");
    if (existsSync(openai)) await writeFile(openai, modelInvocableOpenai(await readFile(openai, "utf8")), "utf8");
  }
};

/**
 * A definitions-only project (`--no-install`): the repository's name in
 * `repo:<name>` labels, and the `repos:` entry the home repository adds for
 * it when init ran from there (`undefined` when it ran in the repository).
 */
export type Served = { name: string; entry?: string };

/** The project files the checklist items with a file of their own name, relative to the project. */
export const CHECKLIST_FILES = { checks: join("steps", "verify", "eval.ts"), plan: join("prompts", "plan.md") } as const;

/**
 * What `sous init` cannot know about the project; printed once the files are
 * in place. An item naming a file the project lacks (`has` says no) is left
 * out, so a starter without verify or the plan prompt gets no advice about them.
 */
export const setupChecklist = (project: string, served?: Served, has: (file: string) => boolean = () => true): string[] => {
  const items = [
    ...(has(CHECKLIST_FILES.checks) ? [`${join(project, CHECKLIST_FILES.checks)}: fill CHECKS (until then every verify passes with a WARN in the log)`] : []),
    `${join(project, "sous.yaml")}: tracker, baseBranch, branch template, lifecycle; engine: names the engines these definitions run on`,
    `${join(project, "flows")}/*.yaml: agent models and allowedLabels; create the labels on the tracker (type:task, type:bug, type:feature)`,
    ...(has(CHECKLIST_FILES.plan) ? [`${join(project, CHECKLIST_FILES.plan)}: follow its ADAPT notes; it speaks to the tracker through sous issue and writes the shapes in ${join(project, "templates")}/`] : []),
    served === undefined
      ? `cd ${project} && ./sous validate && npx vitest run; then ./sous run <issue> --flow bench as a smoke test`
      : `SOUS_ROOT=${project} sous validate; then, in the home repository, sous run ${served.name}#<issue> --flow bench as a smoke test`,
  ];
  return [
    "init: still to do by hand:",
    ...items.map((item, i) => `  ${i + 1}. ${item}`),
    ...(served === undefined
      ? []
      : [
          `  ${join(project, "package.json")}: serves the editor and the project's tests (npm install there, then npx vitest run); runs need no install here`,
          ...(served.entry !== undefined ? [`  add to ${join(PROJECT_DIR, SETTINGS_FILE)} here, the home repository: repos: { ${served.name}: ${served.entry} }`] : []),
        ]),
  ];
};

/** The `engine:` line `sous init` writes, aligned with the starter's commented settings. */
export const engineLine = (version: string): string => `${`engine: ${initialRange(version)}`.padEnd(50)}# the engines these definitions are written for; others refuse them`;

/**
 * `text` (a `sous.yaml`) with `engine:` stating the engine that ran init: an
 * existing line replaced, else the line put first among the settings, after
 * the leading comments.
 */
const withEngine = (text: string, version: string): string => {
  const line = engineLine(version);
  if (/^engine:.*$/m.test(text)) return text.replace(/^engine:.*$/m, line);
  const lines = text === "" ? [] : text.replace(/\n$/, "").split("\n");
  const first = lines.findIndex((l) => l.trim() !== "" && !l.trimStart().startsWith("#"));
  lines.splice(first === -1 ? lines.length : first, 0, line);
  return `${lines.join("\n")}\n`;
};

/** The `tracker:` block `sous init` writes when the starter's `sous.yaml` has none: github at `repo`, written out so it is visible. */
export const trackerBlock = (repo: string): string =>
  [
    ["tracker:", "where this repository's issues live; no key has a default"],
    ["  type: github", "github, beads, local, or the path of a project module (see README)"],
    [`  repo: ${repo}`, "github: owner/name of the repository the issues live in; local takes dir:, beads nothing"],
    ["  shared: false", "true when the tracker holds the issues of several repositories"],
    ["  labels: sous", "sous:running / sous:blocked set by the run, sous:merged by the merge step"],
  ]
    .map(([setting = "", comment = ""]) => `${setting.padEnd(50)}# ${comment}\n`)
    .join("");

/**
 * `text` (a `sous.yaml`) with its `tracker:` block addressing `repo`: the
 * block appended when there is none, the `owner/name` placeholder of a
 * starter's block replaced. A block naming any other location is the
 * starter's choice and stays.
 */
const withTracker = (text: string, repo: string): string => {
  const lines = text === "" ? [] : text.replace(/\n$/, "").split("\n");
  const start = lines.findIndex((l) => /^tracker:/.test(l));
  if (start === -1) return `${lines.map((l) => `${l}\n`).join("")}${trackerBlock(repo)}`;
  const after = lines.findIndex((l, i) => i > start && l.trim() !== "" && !/^\s/.test(l));
  const end = after === -1 ? lines.length : after;
  const placeholder = new RegExp(`(\\brepo:\\s*)${REPO_PLACEHOLDER}\\b`);
  for (let i = start; i < end; i++) lines[i] = (lines[i] ?? "").replace(placeholder, `$1${repo}`);
  return `${lines.join("\n")}\n`;
};

/**
 * The settings parser's refusals of the keys before the tracker block, each
 * as `<file>:<line>: <refusal>`: init neither guesses a block's location nor
 * copies a `sous.yaml` the next command refuses. A file that does not parse
 * is left to `sous validate`.
 */
export const oldKeysIn = (text: string, file: string): string[] => {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch {
    return [];
  }
  const lines = text.split("\n");
  return oldKeyRefusals(doc).map((refusal) => {
    const key = refusal.split(/[ .]/)[0] ?? "";
    const line = lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
    return `${file}${line === -1 ? "" : `:${line + 1}`}: ${refusal}`;
  });
};

/** `repo:` of the `tracker:` block in `text` (a `sous.yaml`), or `undefined` when the block names none. */
const trackerRepoOf = (text: string): unknown => {
  try {
    const doc: unknown = parse(text);
    const tracker = typeof doc === "object" && doc !== null ? (doc as Record<string, unknown>)["tracker"] : undefined;
    return typeof tracker === "object" && tracker !== null ? (tracker as Record<string, unknown>)["repo"] : undefined;
  } catch {
    return undefined;
  }
};

/** Folders a starter checkout may contain that a fresh project must not inherit. */
const SKIPPED = new Set(["node_modules", "logs", "runs", "locks", ".lock"]);

/** The folder of the starters bundled with the engine, one folder each: `<package>/starter`, whether this file runs from `src/` or from `dist/src/`. */
export const bundledStartersDir = (): string => {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkg = here.endsWith(join("dist", "src", "commands")) ? join(here, "..", "..", "..") : join(here, "..", "..");
  return join(pkg, "starter");
};

/** The skills the engine ships, one folder each: `<package>/skills`, the second place an INSTALL entry is looked for. */
export const packageSkillsDir = (): string => join(bundledStartersDir(), "..", "skills");

/** The bundled starter `sous init` copies without `--starter`. */
export const DEFAULT_STARTER = "default";

/** The bundled default starter: `<package>/starter/default`. */
export const defaultStarterDir = (): string => join(bundledStartersDir(), DEFAULT_STARTER);

/**
 * A `--starter` value that names a bundled starter rather than a folder: no
 * path separator and no leading `.`, so a folder in the current directory is
 * reached as `./<dir>`.
 */
export const isStarterName = (value: string): boolean => !/[\\/]/.test(value) && !value.startsWith(".");

/** The names of the bundled starters in `dir`, sorted; none when the folder is missing. */
const starterNames = async (dir: string): Promise<string[]> =>
  existsSync(dir) ? (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];

/** `path`: the repository to initialise, when not the current one. */
export type InitArgs = { starter?: string; force: boolean; install: boolean; path?: string };

export const parseInitArgs = (args: readonly string[]): InitArgs | { error: string } => {
  let starter: string | undefined;
  let path: string | undefined;
  let force = false;
  let install = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--force") force = true;
    else if (arg === "--no-install") install = false;
    else if (arg === "--starter") {
      starter = args[++i];
      if (starter === undefined || starter.startsWith("--")) return { error: `--starter needs a bundled starter's name or a folder\n${USAGE}` };
    } else if (arg !== undefined && !arg.startsWith("-")) {
      if (path !== undefined) return { error: `one path at most, got ${path} and ${arg}\n${USAGE}` };
      path = arg;
    } else return { error: `unknown option ${String(arg)}\n${USAGE}` };
  }
  return { ...(starter !== undefined ? { starter } : {}), force, install, ...(path !== undefined ? { path } : {}) };
};

export type InitDeps = {
  /** The repository the command runs in: the project folder goes here unless a path names another. */
  repoRoot: string;
  /** What a path argument is relative to; `repoRoot` unless set. */
  cwd?: string;
  /** Replaces the folder of the bundled starters; tests point it at a temp folder. */
  starters?: string;
  /** Replaces the package's skills folder; tests point it at a temp folder. */
  packageSkills?: string;
  exec?: Exec;
  /** The version `engine:` is written for; the running engine's unless a test sets it. */
  engineVersion?: string;
  out: (line: string) => void;
  err: (line: string) => void;
};

const isEmptyDir = async (dir: string): Promise<boolean> => !existsSync(dir) || (await readdir(dir)).length === 0;

export const initCommand = async (args: readonly string[], deps: InitDeps): Promise<number> => {
  const parsed = parseInitArgs(args);
  if ("error" in parsed) {
    deps.err(parsed.error);
    return 2;
  }
  const { exec = defaultExec, out, err } = deps;
  const repoRoot = parsed.path !== undefined ? resolve(deps.cwd ?? deps.repoRoot, parsed.path) : deps.repoRoot;
  const bundled = deps.starters ?? bundledStartersDir();
  const named = parsed.starter === undefined || isStarterName(parsed.starter);
  const starter = named ? join(bundled, parsed.starter ?? DEFAULT_STARTER) : (parsed.starter ?? "");
  if (parsed.starter !== undefined && named && !existsSync(starter)) {
    err(`sous init: no bundled starter ${parsed.starter}; pick one of ${(await starterNames(bundled)).join(", ")}, or pass a folder as --starter <dir>`);
    return 2;
  }
  if (!existsSync(starter)) {
    err(`sous init: no starter at ${starter}; pass --starter <name|dir>`);
    return 2;
  }
  const starterSettings = join(starter, SETTINGS_FILE);
  const starterText = existsSync(starterSettings) ? await readFile(starterSettings, "utf8") : "";
  const oldKeys = existsSync(starterSettings) ? oldKeysIn(starterText, starterSettings) : [];
  if (oldKeys.length > 0) {
    for (const line of oldKeys) err(`sous init: ${line}`);
    return 2;
  }
  const skillsDir = settingOf(starterText, "skillsDir");
  const installFile = join(starter, skillsDir, INSTALL_FILE);
  const packageSkills = deps.packageSkills ?? packageSkillsDir();
  const install = existsSync(installFile) ? parseInstall(await readFile(installFile, "utf8"), installFile, join(starter, skillsDir), packageSkills) : undefined;
  if (install !== undefined && "errors" in install) {
    for (const line of install.errors) err(`sous init: ${line}`);
    return 2;
  }
  const target = join(repoRoot, PROJECT_DIR);
  if (!(await isEmptyDir(target)) && !parsed.force) {
    err(`sous init: ${target} is not empty; pass --force to copy over it`);
    return 1;
  }
  // The starter's flows are the ones copied, so the folders are known before anything is written.
  const folders = install === undefined ? [] : (await agentKindsOf(join(starter, settingOf(starterText, "flowsDir")))).map((kind) => join(repoRoot, PROVIDERS[kind].skillsDir));
  // A repository's own skill of a listed name is never overwritten unasked.
  const clashes = install === undefined || parsed.force ? [] : folders.flatMap((folder) => install.entries.map((e) => join(folder, e.name))).filter((dest) => existsSync(dest));
  if (clashes.length > 0) {
    for (const dest of clashes) err(`sous init: ${dest} exists; pass --force to replace it with the listed skill`);
    return 1;
  }

  const skipped = (source: string): boolean => {
    const rel = relative(starter, source);
    return SKIPPED.has(rel.split(/[\\/]/)[0] ?? "") || (!parsed.install && rel === WRAPPER);
  };
  await cp(starter, target, { recursive: true, filter: (source) => !skipped(source) });
  await writeFile(join(target, ".gitignore"), GITIGNORE, "utf8");
  const settingsFile = join(target, SETTINGS_FILE);
  const settings = existsSync(settingsFile) ? await readFile(settingsFile, "utf8") : "";
  // Read once, here: a run never falls back to the origin, so the block says where the issues live.
  const origin = await originRepoOf(repoRoot, exec);
  await writeFile(settingsFile, withTracker(withEngine(settings, deps.engineVersion ?? ENGINE_VERSION), origin ?? REPO_PLACEHOLDER), "utf8");
  out(`init: copied ${starter} to ${target}`);

  if (install === undefined) out(`init: no ${join(skillsDir, INSTALL_FILE)} in the starter; installed no skill`);
  else if (install.entries.length > 0) {
    // From the copied .sous/: the project's own list and folders are what a re-run of init would read.
    for (const entry of install.entries) await installSkill(entry, entry.packaged ? packageSkills : join(target, skillsDir), folders);
    out(`init: installed ${install.entries.map((e) => e.name).join(", ")} in ${folders.join(" and ")}`);
  }

  // A path argument's project as typed from where init ran, so the checklist reads right in that shell.
  const project = relative(parsed.path !== undefined ? (deps.cwd ?? deps.repoRoot) : repoRoot, target);
  if (trackerRepoOf(await readFile(settingsFile, "utf8")) === REPO_PLACEHOLDER) {
    out(`init: the checkout has no github.com origin; set tracker.repo in ${join(project, SETTINGS_FILE)} to the owner/name of the repository the issues live in`);
  }
  const has = (file: string): boolean => existsSync(join(target, file));
  if (!parsed.install) {
    const entry = resolve(repoRoot) === resolve(deps.repoRoot) ? undefined : relative(deps.repoRoot, repoRoot);
    for (const line of setupChecklist(project, { name: basename(repoRoot), ...(entry !== undefined ? { entry } : {}) }, has)) out(line);
    return 0;
  }

  // Last, so a registry hiccup leaves a complete project behind: rerun `npm install` in .sous/ and go on.
  const npm = await exec("npm", ["install"], { cwd: target });
  const checklist = setupChecklist(project, undefined, has);
  if (npm.code !== 0) {
    err(`sous init: npm install failed in ${target} (exit ${npm.code}); the project is in place, run it again there\n${npm.stderr.trim()}`);
    for (const line of checklist) out(line);
    return 1;
  }
  out(`init: installed dependencies in ${target}`);
  for (const line of checklist) out(line);
  return 0;
};
