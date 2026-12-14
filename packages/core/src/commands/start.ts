/**
 * `sous run` and `sous watch` as the CLI starts them: the engine range is
 * checked first, read tolerantly, and only then are the settings, the
 * tracker and the `repos:` list loaded strictly, so a repository written for
 * a newer engine is refused by its range instead of by a settings key this
 * engine does not know.
 *
 * Both build their adapters with the logger their `--log` asks for, so the
 * git and host exec commands, the tracker requests and the agent's lines
 * show at `debug` and `trace`.
 */
import { join, resolve } from "node:path";
import { createGit } from "../adapters/git.js";
import { createLogger } from "../adapters/logger.js";
import { createOpenSandbox } from "../adapters/sandbox.js";
import { ENGINE_VERSION } from "../config/engine.js";
import { loadSettings, SETTINGS_FILE } from "../config/settings.js";
import { useRunningEngine } from "../exec/imports.js";
import { silentLogger, type Logger, type LogLevel } from "../ports/logger.js";
import type { Tracker } from "../ports/tracker.js";
import { repoRootOf } from "../root.js";
import { lookupOf } from "../lookup.js";
import { loadTracker } from "../tracker.js";
import { issueCommand } from "./issue.js";
import { homeRunCommand, isHomeRepository, runChildInTerminal } from "./homerun.js";
import { confirmOnStdin, parseRunArgs, runCommand, runEngineRefusal } from "./run.js";
import { engineCommandOf, parseWatchArgs, spawnChild, watchCommand, watchEngineRefusal, watchReposOf } from "./watch.js";

export type StartDeps = {
  /** The project root (`.sous/`) the command was started on. */
  root: string;
  /** The running engine's CLI file, which runs elsewhere are started with. */
  cliFile: string;
  /** The running engine's version; injectable for tests. */
  engineVersion?: string;
  out: (line: string) => void;
  err: (line: string) => void;
};

/** Read at call time so a broken sous.yaml still reaches `validate`. */
const trackerOf = (root: string, repoRoot: string, log: Logger): Promise<Tracker> => {
  const settings = loadSettings(join(root, SETTINGS_FILE));
  return loadTracker(settings, { root, repoRoot, runsDir: resolve(root, settings.runsDir) }, log);
};

/** The logger parsed arguments ask for, over `out` and `err`; a silent one for arguments that do not parse, which the command refuses itself. */
const loggerOf = (parsed: { level: LogLevel } | { error: string }, out: (line: string) => void, err: (line: string) => void): Logger =>
  "error" in parsed ? silentLogger : createLogger({ level: parsed.level, out, err });

export const startRun = async (args: readonly string[], deps: StartDeps): Promise<number> => {
  const { root, out, err } = deps;
  const repoRoot = repoRootOf(root);
  const engineVersion = deps.engineVersion ?? ENGINE_VERSION;
  const refusal = runEngineRefusal(root, repoRoot, engineVersion);
  if (refusal !== undefined) {
    err(refusal);
    return 2;
  }
  // Before the tracker module or any step loads: the project's `sous-factory` is this engine.
  await useRunningEngine();
  // The tracker is read when the run starts here: a home repository's own takes part only when its repos: names it.
  // One logger for the run and its adapters: the run's progress and the commands it starts.
  const runHere = async (runArgs: readonly string[]) => {
    const log = loggerOf(parseRunArgs(runArgs), out, err);
    const git = createGit(undefined, { log });
    return runCommand(runArgs, { root, repoRoot, git, tracker: await trackerOf(root, repoRoot, log), openSandbox: createOpenSandbox(git, { log }), confirm: confirmOnStdin, engineVersion, out, err, log });
  };
  // A home repository runs nothing itself: the issue is looked up as `sous watch` looks, and runs where it would.
  if (isHomeRepository(root)) {
    const log = loggerOf(parseRunArgs(args), out, err);
    const lookup = (only?: string) => lookupOf(root, undefined, engineVersion, only, log);
    return homeRunCommand(args, { root, lookup, engine: engineCommandOf(deps.cliFile), engineVersion, runChild: runChildInTerminal, runHere, out, err });
  }
  return runHere(args);
};

export const startWatch = async (args: readonly string[], deps: StartDeps): Promise<number> => {
  const { root, out, err } = deps;
  const engineVersion = deps.engineVersion ?? ENGINE_VERSION;
  const refusal = watchEngineRefusal(root, engineVersion);
  if (refusal !== undefined) {
    err(refusal);
    return 2;
  }
  await useRunningEngine();
  // The daemon's trackers log their requests at its level; the runs it spawns build their own adapters.
  const log = loggerOf(parseWatchArgs(args), out, err);
  return watchCommand(args, { root, ...(await watchReposOf(root, undefined, engineVersion, log)), engine: engineCommandOf(deps.cliFile), spawn: spawnChild, engineVersion, out, err });
};

/** All of stdin as text, for a body given as `--body-file -`. */
const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
};

/** `sous issue`: its own engine gate first, then the lookup `sous run` finds issues with, a tracker module loaded on the running engine. */
export const startIssue = (args: readonly string[], deps: Omit<StartDeps, "cliFile">): Promise<number> => {
  const { root, out, err } = deps;
  const engineVersion = deps.engineVersion ?? ENGINE_VERSION;
  const lookup = async (only?: string) => {
    await useRunningEngine();
    return lookupOf(root, undefined, engineVersion, only);
  };
  return issueCommand(args, { root, lookup, readStdin, engineVersion, out, err });
};
