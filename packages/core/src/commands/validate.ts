/** `sous validate`: `sous.yaml`, every flow and the tracker; exit 2 with one line per error. */
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { checkEngine, ENGINE_VERSION, engineCheckOf, engineRefusalOf } from "../config/engine.js";
import { repoEntries, sameLocationProblems } from "../config/repos.js";
import { listedTrackersOf } from "../lookup.js";
import { loadSettings, SETTINGS_FILE, TRACKER_BLOCK } from "../config/settings.js";
import { validateProject, type ValidationError } from "../config/validate.js";
import { PROJECT_DIR, repoRootOf } from "../root.js";
import { useRunningEngine } from "../exec/imports.js";
import { loadTracker } from "../tracker.js";
import { messageOf } from "../config/schema.js";
import { homedir } from "node:os";
import { PROVIDERS } from "../adapters/agent.js";
import { agentKindsOf, INSTALL_FILE, packageSkillsDir, parseInstall } from "./init.js";

export type ValidateDeps = {
  root: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The running engine's version, checked against `engine:`; injectable for tests. */
  engineVersion?: string;
  /** The home directory whose `.claude/skills/` may shadow an installed skill; `os.homedir()` by default. */
  homeDir?: string;
  /** The package's skills folder, where an INSTALL entry the project has no folder for resolves; tests point it at a temp folder. */
  packageSkills?: string;
};

export const USAGE = "usage: sous validate";

export const formatError = (root: string, e: ValidationError): string =>
  `${relative(root, e.file)}${e.id !== undefined ? ` [${e.id}]` : ""}: ${e.rule}: ${e.message}`;

/**
 * The tracker is built the way `sous run` would build it: a missing block is
 * refused, and a module is only known to work once it is built. Building a
 * built-in calls nothing. A home repository whose `repos:` does not name
 * itself needs no block: no lookup asks its own tracker. Unreadable settings
 * are `validateProject`'s to report.
 */
const checkTracker = async (root: string): Promise<ValidationError | undefined> => {
  const file = join(root, SETTINGS_FILE);
  let settings;
  try {
    settings = loadSettings(file);
  } catch {
    return undefined;
  }
  if (settings.tracker === undefined) {
    const entries = repoEntries(root, settings);
    if (entries !== undefined && !entries.some(({ path }) => path === repoRootOf(root))) return undefined;
    return { file, rule: "settings", message: `tracker is required: ${TRACKER_BLOCK}` };
  }
  try {
    await loadTracker(settings, { root, repoRoot: repoRootOf(root), runsDir: resolve(root, settings.runsDir) });
    return undefined;
  } catch (error: unknown) {
    return { file, rule: "settings", message: messageOf(error) };
  }
};

/**
 * `engine:` against this engine: this repository's range, and in a home
 * repository every listed one's, since `sous watch` skips those it does not
 * satisfy. A missing range is an error everywhere, as `run` and `watch`
 * refuse it. An invalid range or a broken `sous.yaml` here is
 * `validateProject`'s to report.
 */
const checkEngines = (root: string, version: string): ValidationError[] => {
  const file = join(root, SETTINGS_FILE);
  let settings;
  try {
    settings = loadSettings(file);
  } catch {
    return [];
  }
  const errors: ValidationError[] = [];
  const own = engineRefusalOf(checkEngine(version, settings.engine, repoRootOf(root)), version);
  if (own !== undefined) errors.push({ file, rule: "settings", message: own });
  for (const { name, path } of repoEntries(root, settings) ?? []) {
    const listed = join(path, PROJECT_DIR);
    if (!existsSync(join(listed, SETTINGS_FILE))) continue;
    const refusal = engineRefusalOf(engineCheckOf(listed, version, name), version);
    if (refusal !== undefined) errors.push({ file, rule: "settings", message: `repos.${name}: ${refusal}` });
  }
  return errors;
};

/** In a home repository, two entries on one tracker unless both say `shared: true`, as `sous watch` refuses them. */
const checkLocations = (root: string, engineVersion: string): ValidationError[] => {
  const file = join(root, SETTINGS_FILE);
  let settings;
  try {
    settings = loadSettings(file);
  } catch {
    return [];
  }
  return sameLocationProblems(listedTrackersOf(root, settings, engineVersion)).map((message) => ({ file, rule: "settings", message }));
};

const COMMONJS = "so steps and tracker modules load as CommonJS, where sous-factory cannot be imported";

/**
 * The project's `package.json` makes its `.ts` files ES modules; without
 * `"type": "module"` they load as CommonJS, which the running-engine hook
 * does not reach, and a step's `sous-factory` import fails only at run time.
 */
const checkModuleType = (root: string): ValidationError | undefined => {
  const file = join(root, "package.json");
  if (!existsSync(file)) return { file, rule: "package", message: `there is none, ${COMMONJS}; add ${PROJECT_DIR}/package.json with "type": "module"` };
  let type: unknown;
  try {
    type = (JSON.parse(readFileSync(file, "utf8")) as { type?: unknown }).type;
  } catch (error: unknown) {
    return { file, rule: "package", message: `${messageOf(error)}; it must be JSON with "type": "module"` };
  }
  return type === "module" ? undefined : { file, rule: "package", message: `"type" is not "module", ${COMMONJS}; add "type": "module" to ${PROJECT_DIR}/package.json` };
};

/**
 * Warnings on the skills `skills/INSTALL` lists, each resolved as `init`
 * resolves it (the project's folder first, `packageSkills` second): a
 * personal copy under the home's `.claude/skills/` that Claude Code
 * prefers over the project's, and a listed skill missing from the skills
 * folder of an agent kind the flows name. No list, no warning; an
 * unreadable `sous.yaml` is `validateProject`'s to report.
 */
const checkSkills = async (root: string, home: string, packageSkills: string): Promise<string[]> => {
  let settings;
  try {
    settings = loadSettings(join(root, SETTINGS_FILE));
  } catch {
    return [];
  }
  const skills = resolve(root, settings.skillsDir);
  const file = join(skills, INSTALL_FILE);
  if (!existsSync(file)) return [];
  const install = parseInstall(readFileSync(file, "utf8"), relative(root, file), skills, packageSkills);
  if ("errors" in install) return install.errors.map((line) => `warning: ${line}`);
  const repoRoot = repoRootOf(root);
  const warnings: string[] = [];
  const personal = join(".claude", "skills");
  for (const { name } of install.entries) {
    if (existsSync(join(home, personal, name))) warnings.push(`warning: ~/${personal}/${name} shadows ${personal}/${name}; Claude Code prefers the personal copy`);
  }
  for (const kind of await agentKindsOf(resolve(root, settings.flowsDir))) {
    const folder = PROVIDERS[kind].skillsDir;
    for (const { name } of install.entries) {
      if (!existsSync(join(repoRoot, folder, name, "SKILL.md"))) warnings.push(`warning: ${folder}/${name} missing; run sous init`);
    }
  }
  return warnings;
};

export const validateCommand = async (args: readonly string[], deps: ValidateDeps): Promise<number> => {
  if (args.length > 0) {
    deps.err(USAGE);
    return 2;
  }
  const report = validateProject(deps.root);
  // As `run` and `watch` load it: a definitions-only repository's tracker module imports this engine.
  await useRunningEngine();
  const tracker = await checkTracker(deps.root);
  if (tracker !== undefined) report.errors.push(tracker);
  report.errors.push(...checkEngines(deps.root, deps.engineVersion ?? ENGINE_VERSION));
  report.errors.push(...checkLocations(deps.root, deps.engineVersion ?? ENGINE_VERSION));
  const moduleType = checkModuleType(deps.root);
  if (moduleType !== undefined) report.errors.push(moduleType);
  for (const e of report.errors) deps.err(formatError(deps.root, e));
  for (const warning of await checkSkills(deps.root, deps.homeDir ?? homedir(), deps.packageSkills ?? packageSkillsDir())) deps.out(warning);
  if (report.note !== undefined) deps.out(`note: ${report.note}`);
  if (report.errors.length > 0) {
    deps.err(`${report.errors.length} error(s)`);
    return 2;
  }
  deps.out(`ok: sous.yaml and ${report.flows.length} flow(s) valid`);
  return 0;
};
