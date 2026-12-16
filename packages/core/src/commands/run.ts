/**
 * `sous run <issue> [--flow <name>] [--restart] [--log <level>]`: everything around the
 * executor (flow resolution, validation, lock, session, sandbox, run
 * segment, signals). Re-entry after `blocked` and resume after a crash
 * are the executor's, read from the session; with a `remote` set, this
 * command pushes the branch on the way into `blocked` and fast-forwards it
 * on the way back out.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { hostname } from "node:os";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { createFileEventLog, observedEventLog } from "../adapters/eventlog.js";
import { exec } from "../adapters/exec.js";
import { createLogger } from "../adapters/logger.js";
import { worktreePathFor, type OpenSandbox } from "../adapters/sandbox.js";
import { ENGINE_VERSION, engineCheckOf, engineRefusalOf } from "../config/engine.js";
import { acceptsLabels, BLOCKED, DONE, loadFlow, type BlockKind, type Flow } from "../config/flow.js";
import { flowLabelsOf, resolveFlow } from "../config/resolve.js";
import { messageOf } from "../config/schema.js";
import { loadSettings, projectDirs, SETTINGS_FILE } from "../config/settings.js";
import { validateProject } from "../config/validate.js";
import { InterruptedError } from "../exec/errors.js";
import { runFlow } from "../exec/executor.js";
import type { Session } from "../exec/scope.js";
import type { Issue, Work } from "../index.js";
import { createLifecycle, type BranchPush } from "../lifecycle.js";
import type { Git } from "../ports/git.js";
import type { EventLog } from "../ports/eventlog.js";
import { chooseLevel, type Logger, type LogLevel } from "../ports/logger.js";
import type { Tracker } from "../ports/tracker.js";
import type { BranchSyncEvent, RunOutcome } from "../session/events.js";
import { branchName, eventsFile, existingSpecDirName, runDir, sessionFile, specDirName } from "../session/paths.js";
import { createRenderer } from "../session/render.js";
import { readSpec } from "../session/spec.js";
import { filePersist, loadSession, UnreadableSessionError } from "../session/store.js";
import { createSession, markClosed, setSpecDir } from "../session/update.js";
import { acquireLock, createRepoLock, describeLock, isProcessAlive, lockPath, repoLockPath } from "./lock.js";
import { formatError } from "./validate.js";

/**
 * `issue` is the tracker's id as typed, minus a leading `#`, so `sous run #96`
 * works; any other `#` is the tracker's (`name#issue` is split by the home
 * repository alone, `entryOf`). `flow` is named with `--flow`; absent, the
 * issue's labels resolve it. `level` is `--log`'s, else `SOUS_LOG`'s, else
 * `info`; `log` is the flag's name as typed, set only when it was given, so
 * a home repository passes the flag on as the person typed it.
 */
export type RunArgs = { issue: string; flow?: string; restart: boolean; level: LogLevel; log?: string };

export type RunDeps = {
  /** The project root (`.sous/`). */
  root: string;
  /** The repository checkout, on the base branch. */
  repoRoot: string;
  git: Git;
  tracker: Tracker;
  openSandbox: OpenSandbox;
  /** Asks the human a yes/no question; `--restart` is confirmed through it. */
  confirm: (question: string) => Promise<boolean>;
  /** The output and error streams: refusals go to `err` as they are, the run's progress through a logger over both. */
  out: (line: string) => void;
  err: (line: string) => void;
  clock?: () => Date;
  /** The time the log lines are stamped with; injectable for tests. */
  stamp?: () => Date;
  /**
   * The run's logger, when the caller built it for the adapters too (`startRun`); otherwise
   * one at the parsed level over `out` and `err`, stamped with `stamp`.
   */
  log?: Logger;
  pid?: number;
  isAlive?: (pid: number) => boolean;
  host?: string;
  /** Short sha of the repository checkout; `unknown` when it cannot be read. */
  sha?: () => Promise<string>;
  newId?: () => string;
  /** Installs `handler` for SIGINT/SIGTERM and returns the uninstaller; injectable so tests do not exit. */
  onSignal?: (handler: SignalHandler) => () => void;
  /** Returns the uninstaller. Drops the lock on any way out the run's own code does not see. */
  onExit?: (listener: () => void) => () => void;
  /** The running engine's version, checked against `engine:` and recorded in the session; injectable for tests. */
  engineVersion?: string;
};

export const USAGE = "usage: sous run <issue | name#issue> [--flow <name>] [--restart] [--log <level>]";

/** `env` is the environment `SOUS_LOG` is read from. */
export const parseRunArgs = (args: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): RunArgs | { error: string } => {
  const positional: string[] = [];
  let flow: string | undefined;
  let log: string | undefined;
  let repo: string | undefined;
  let restart = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--restart") restart = true;
    else if (arg === "--flow") {
      const value = args[++i];
      if (value === undefined || value.startsWith("--") || value === "") return { error: `--flow takes a flow name\n${USAGE}` };
      flow = value;
    } else if (arg === "--log") {
      const value = args[++i];
      if (value === undefined || value.startsWith("--") || value === "") return { error: `--log takes a level\n${USAGE}` };
      log = value;
    } else if (arg === "--repo") {
      const value = args[i + 1];
      repo = value === undefined || value.startsWith("--") || value === "" ? "<name>" : (i++, value);
    } else if (arg.startsWith("--")) return { error: `unknown option ${arg}\n${USAGE}` };
    else positional.push(arg);
  }
  // Gone: the entry is named with the issue, as the collision message of a home repository names it.
  if (repo !== undefined) {
    const issue = positional.length === 1 ? positional[0]!.replace(/^#/, "") : "<issue>";
    const rest = `${flow !== undefined ? ` --flow ${flow}` : ""}${restart ? " --restart" : ""}`;
    return { error: `sous run: --repo is gone; name the entry with the issue: sous run ${repo}#${issue}${rest}\n${USAGE}` };
  }
  // The old form: a stale script would otherwise have its flow name read as the issue.
  if (positional.length === 2 && flow === undefined) {
    const [oldFlow, oldIssue] = positional;
    return { error: `sous run: the flow is an option now: sous run ${oldIssue} --flow ${oldFlow}${restart ? " --restart" : ""}\n${USAGE}` };
  }
  const [issueArg] = positional;
  if (issueArg === undefined || positional.length > 1) return { error: USAGE };
  const issue = issueArg.replace(/^#/, "");
  if (issue === "") return { error: USAGE };
  const chosen = chooseLevel(log, env["SOUS_LOG"]);
  if ("error" in chosen) return { error: `sous run: ${chosen.error}\n${USAGE}` };
  return { issue, ...(flow !== undefined ? { flow } : {}), restart, level: chosen.level, ...(log !== undefined ? { log } : {}) };
};

/**
 * `name#issue` of a home repository's `sous run`: the `repos:` entry is
 * everything before the last `#`, `undefined` for a bare id; `issue` is
 * empty when nothing follows the `#`.
 */
export const entryOf = (id: string): { entry?: string; issue: string } => {
  const hash = id.lastIndexOf("#");
  return hash > 0 ? { entry: id.slice(0, hash), issue: id.slice(hash + 1) } : { issue: id };
};

export const gitShortSha = (repoRoot: string) => async (): Promise<string> => {
  const result = await exec("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot });
  return result.code === 0 && result.stdout.trim() !== "" ? result.stdout.trim() : "unknown";
};

const randomId = (): string => randomBytes(4).toString("hex");

export type StopSignal = "SIGINT" | "SIGTERM";

/** The shell convention, 128 + signal number. */
export const SIGNAL_EXIT_CODES: Record<StopSignal, number> = { SIGINT: 130, SIGTERM: 143 };

/** How long an interrupted run may take to wind down before the process exits anyway. */
export const SIGNAL_GRACE_MS = 5000;

/** Everything an interrupt has to do; the process exits once it settles, or after the grace period. */
export type SignalHandler = (signal: StopSignal) => Promise<void>;

export type ProcessSignalOptions = {
  exit?: (code: number) => void;
  graceMs?: number;
};

const STOP_SIGNALS = Object.keys(SIGNAL_EXIT_CODES) as StopSignal[];

/**
 * `handler` runs once, then the process exits (after `graceMs` at the
 * latest); a second signal exits at once.
 */
export const onProcessSignal = (handler: SignalHandler, options: ProcessSignalOptions = {}): (() => void) => {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const graceMs = options.graceMs ?? SIGNAL_GRACE_MS;
  let handling = false;
  const listener = (signal: StopSignal) => {
    const code = SIGNAL_EXIT_CODES[signal];
    if (handling) return exit(code);
    handling = true;
    let exited = false;
    const exitOnce = () => {
      if (exited) return;
      exited = true;
      clearTimeout(grace);
      exit(code);
    };
    const grace = setTimeout(exitOnce, graceMs);
    void Promise.resolve()
      .then(() => handler(signal))
      .catch(() => undefined)
      .finally(exitOnce);
  };
  for (const signal of STOP_SIGNALS) process.on(signal, listener);
  return () => {
    for (const signal of STOP_SIGNALS) process.off(signal, listener);
  };
};

const onProcessExit = (listener: () => void): (() => void) => {
  process.once("exit", listener);
  return () => process.off("exit", listener);
};

export const confirmOnStdin = (question: string): Promise<boolean> =>
  new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });

export { existingSpecDirName };

const specEntries = (specsDir: string): Promise<string[]> => readdir(specsDir).catch(() => [] as string[]);

/** Undefined for a fresh start at the flow's entry. */
const resumePoint = (session: Session, flow: Flow): { step: string; iteration: number } | undefined =>
  session.current === flow.entry && session.history.length === 0 ? undefined : { step: session.current, iteration: session.iterations[session.current] ?? 0 };

/** What a re-entry's fast-forward found, as its `branch.sync` event records it. */
type BranchSync = Pick<BranchSyncEvent, "remote" | "branch" | "outcome" | "heads">;

/**
 * Brings the worktree's branch up to the remote's before a re-entry, so the
 * run goes on from what a human left elsewhere. The remote is asked for its
 * head first: a branch it does not hold is nothing to fetch, and the heads
 * name both sides when they diverged. A failure to reach the remote is not
 * swallowed: the run would otherwise go on from a branch the human moved on.
 */
const syncBranch = async (git: Git, worktree: string, branch: string, remote: string): Promise<BranchSync> => {
  const local = await git.headSha(worktree);
  const remoteHead = await git.remoteHead(worktree, branch, remote);
  if (remoteHead === undefined) return { remote, branch, outcome: "missing", heads: { local } };
  const heads = { local, remote: remoteHead };
  if (!(await git.fastForward(worktree, branch, remote))) return { remote, branch, outcome: "diverged", heads };
  return { remote, branch, outcome: (await git.headSha(worktree)) === local ? "level" : "fast-forwarded", heads };
};

/**
 * Why `sous run` refuses the project at `root` of `repoRoot` under the engine `version`,
 * or undefined when it may go on: an `engine:` that is missing, invalid or not satisfied.
 * Read tolerantly, so it is asked before anything loads the settings strictly.
 */
export const runEngineRefusal = (root: string, repoRoot: string, version: string): string | undefined => {
  const refusal = engineRefusalOf(engineCheckOf(root, version, repoRoot), version);
  return refusal === undefined ? undefined : `sous run: ${refusal}`;
};

/** `ctx.work`: the run's issue itself, or the sub-issue on the bench fetched from the tracker. */
const workOf = async (tracker: Tracker, issue: Issue, work: string): Promise<Work> => {
  const { id, ref, title, body } = work === issue.id ? issue : await tracker.getIssue(work);
  return { id, ref, title, body };
};

export const runCommand = async (args: readonly string[], deps: RunDeps): Promise<number> => {
  const parsed = parseRunArgs(args);
  if ("error" in parsed) {
    deps.err(parsed.error);
    return 2;
  }
  const { root, repoRoot, git, tracker, out, err } = deps;
  const clock = deps.clock ?? (() => new Date());
  // The run's progress; refusals are the command's answer and go to `err` as they are.
  const log = deps.log ?? createLogger({ level: parsed.level, out, err, ...(deps.stamp !== undefined ? { clock: deps.stamp } : {}) });

  // Definitions written for other engines are refused by name, before validation: a newer engine's
  // settings keys would fail it with a message about the key. A missing or invalid range is refused
  // here too, with the command's prefix, so nothing runs without saying which engines it was written for.
  const engineVersion = deps.engineVersion ?? ENGINE_VERSION;
  const refusal = runEngineRefusal(root, repoRoot, engineVersion);
  if (refusal !== undefined) {
    err(refusal);
    return 2;
  }

  // Nothing starts on a broken project.
  const report = validateProject(root);
  for (const e of report.errors) err(formatError(root, e));
  if (report.errors.length > 0) {
    err(`sous run: ${report.errors.length} validation error(s)`);
    return 2;
  }
  const settings = loadSettings(join(root, SETTINGS_FILE));
  const dirs = projectDirs(root, settings);
  // Named or resolved, a flow is found by name among the flow files, whatever their extension.
  const flows = flowLabelsOf(dirs.flows);
  const flowFileOf = (name: string): string | undefined => flows.find((f) => f.name === name)?.file;
  if (parsed.flow !== undefined && flowFileOf(parsed.flow) === undefined) {
    const known = flows.map((f) => f.name);
    err(`sous run: unknown flow "${parsed.flow}" (known: ${known.length > 0 ? known.join(", ") : "none"})`);
    return 2;
  }

  // Resolved before the lock: a short id and the tracker's full one name the same run, so the lock,
  // the run record, the branch and the worktree all carry the id the tracker resolves it to.
  const issue = await tracker.getIssue(parsed.issue);
  // Per issue: runs on other issues may go on beside this one.
  const lockFile = lockPath(root, issue.id);
  const lock = await acquireLock(lockFile, { pid: deps.pid ?? process.pid, issue: issue.id }, deps.isAlive ?? isProcessAlive);
  if (!lock.ok) {
    err(`sous run: ${describeLock(lockFile, lock.status)}`);
    return 1;
  }
  // Aborting terminates the agent process and any command in flight.
  const abort = new AbortController();
  // Whatever ends the process, neither the lock nor the agent outlives it.
  const dropExitListener = (deps.onExit ?? onProcessExit)(() => {
    abort.abort(new InterruptedError("the sous process is exiting"));
    lock.releaseSync();
  });

  // Set once `run.start` is on the way. Closed once: the signal handler and
  // the run's own ends may both get here.
  let segment: { events: EventLog; runId: string; started: Promise<void> } | undefined;
  let ended = false;
  const endRun = async (outcome: RunOutcome, error?: string, kind?: BlockKind): Promise<void> => {
    if (segment === undefined || ended) return;
    ended = true;
    try {
      await segment.started;
      await segment.events.append({ type: "run.end", at: clock().toISOString(), runId: segment.runId, outcome, ...(error !== undefined ? { error } : {}), ...(kind !== undefined ? { kind } : {}) });
    } catch (error: unknown) {
      err(`sous run: could not record the ${outcome} run: ${messageOf(error)}`);
    }
  };

  // Installed for as long as the lock is held. `interruption` is set before
  // the handler's first await, so the interrupt owns the segment's end and
  // the exit code: whatever the run loop then does with the killed agent is
  // not recorded as the run's end. The abort comes before any await, so the
  // executor sees `InterruptedError`, for which it records nothing.
  let interruption: Promise<number> | undefined;
  const interrupt = async (signal: StopSignal): Promise<number> => {
    abort.abort(new InterruptedError(`the run was interrupted by ${signal}`));
    await endRun("interrupted");
    await lock.release();
    return SIGNAL_EXIT_CODES[signal];
  };
  const uninstallSignals = (deps.onSignal ?? onProcessSignal)(async (signal) => {
    interruption ??= interrupt(signal);
    await interruption;
  });

  try {
    // The flow the labels imply, by the rule `sous watch` follows too; a named one is taken as named.
    let flowChoice = parsed.flow;
    if (flowChoice === undefined) {
      const resolved = resolveFlow(issue.labels, flows);
      if (resolved.kind !== "flow") {
        err(`sous run: ${issue.ref}: ${resolved.message}`);
        return 2;
      }
      flowChoice = resolved.flow;
    }
    const flow = loadFlow(flowFileOf(flowChoice)!, { stepsDir: dirs.steps });
    // Catches running an issue through the wrong flow, e.g. a feature through the single-issue flow.
    if (!acceptsLabels(flow, issue.labels)) {
      err(`sous run: ${issue.ref} has none of the labels flow "${flow.name}" accepts (${flow.allowedLabels?.join(", ")}); label the issue or run another flow`);
      return 2;
    }
    // Relative to the repository root: the worktree holds the same tree.
    const specDirOf = (dirName: string): string => relative(repoRoot, join(dirs.specs, dirName));
    const planned = existingSpecDirName(await specEntries(dirs.specs), issue.id);
    const specDir = specDirOf(planned ?? specDirName(issue.id, issue.title));
    const branch = branchName(settings.branch, issue);
    const runs = dirs.runs;
    const run = runDir(runs, issue.id);

    // Run folder, worktree and branch may each be missing already; removing
    // what is not there is a no-op. The worktree is wherever the branch is
    // checked out, so a run from before 0.6.0 is found under `.sandcastle/`.
    if (parsed.restart) {
      const worktree = (await git.worktreeOf(repoRoot, branch)) ?? worktreePathFor(repoRoot, branch);
      if (!(await deps.confirm(`Delete the run folder ${run}, worktree ${worktree} and branch ${branch} of ${issue.ref}? [y/N] `))) {
        err("sous run: restart cancelled");
        return 1;
      }
      await rm(run, { recursive: true, force: true });
      await git.removeWorktree(repoRoot, worktree);
      if (await git.branchExists(repoRoot, branch)) await git.deleteBranch(repoRoot, branch, { force: true });
      out(`restart: removed ${run}, the worktree and branch ${branch}`);
    }

    let existing: Session | undefined;
    try {
      existing = await loadSession(sessionFile(runs, issue.id));
    } catch (error) {
      // Read before the claim: the issue keeps its labels, and the one sentence says what to do.
      if (!(error instanceof UnreadableSessionError)) throw error;
      log.debug(error.detail);
      err(`sous run: ${error.message}`);
      return 1;
    }
    if (existing !== undefined && existing.flow !== flow.name) {
      err(`sous run: ${issue.ref} was started with flow "${existing.flow}"; run \`sous run ${parsed.issue} --flow ${existing.flow}\` or pass --restart`);
      return 1;
    }
    // The engine of the latest start: a resumed run records the one that carries it on.
    let session: Session = { ...(existing ?? createSession({ flow: flow.name, issue: issue.id, title: issue.title, branch, specDir, entry: flow.entry })), engine: engineVersion };
    const persist = filePersist(sessionFile(runs, issue.id));
    const lifecycle = createLifecycle({
      tracker,
      issue: issue.id,
      mode: flow.lifecycle ?? settings.lifecycle,
      resumption: { recheckMinutes: settings.recheckMinutes, labels: settings.tracker?.labels ?? "sous" },
    });
    // The executor records `done` before the issue is closed, so the close
    // has its own mark: one that failed, or never ran because the process
    // ended in between, is retried here instead of being skipped for good.
    const finish = async (s: Session): Promise<void> => {
      if (s.closed) return;
      await lifecycle.close();
      await persist(markClosed(s));
    };
    if (session.current === DONE) {
      if (!session.closed) {
        await finish(session);
        out(`${issue.ref}: closed the issue the finished run had left open`);
      }
      out(`${issue.ref} is already done (pass --restart to run it again)`);
      return 0;
    }

    const sandbox = await deps.openSandbox({ repoRoot, branch: session.branch, settings, signal: abort.signal });
    // An interrupt before the segment opened leaves nothing to close.
    if (interruption !== undefined) return await interruption;
    log.info(`${existing === undefined ? "starting" : "resuming"} ${issue.ref} at ${session.current} in ${sandbox.worktreePath}`);

    // Only a re-entry after `blocked` fetches: its branch was pushed and may
    // have been changed elsewhere. A first start has nothing out there, and a
    // crash rerun (never blocked) never pushed. Before the spec is read, so an
    // amended spec on the remote is the one this run reads.
    const sync = session.blocked && settings.remote !== undefined ? await syncBranch(git, sandbox.worktreePath, session.branch, settings.remote) : undefined;

    // The spec travels with the branch: it is read from the worktree on every
    // start, so an amendment committed there reaches the next run, and a run
    // on another machine sees the same text. A new run whose checkout has no
    // planned folder looks for one on the branch too, since the plan phase may
    // have written it there while the run was blocked. The session's folder
    // wins once a step has moved it.
    if (existing === undefined && planned === undefined) {
      const onBranch = existingSpecDirName(await specEntries(join(sandbox.worktreePath, relative(repoRoot, dirs.specs))), issue.id);
      if (onBranch !== undefined) session = setSpecDir(session, specDirOf(onBranch));
    }
    const spec = readSpec(sandbox.worktreePath, session.specDir, issue);
    log.info(spec.source === "file" ? `spec: ${join(session.specDir, "spec.md")}` : `spec: no ${join(session.specDir, "spec.md")}; the issue is the spec`);

    // What the run prints while it proceeds is rendered from its events, so no moment is described twice.
    const events = observedEventLog(createFileEventLog(eventsFile(runs, issue.id)), createRenderer(log));
    const runId = (deps.newId ?? randomId)();
    const resumedFrom = resumePoint(session, flow);
    const sha = await (deps.sha ?? gitShortSha(repoRoot))();
    const started = events.append({
      type: "run.start",
      at: clock().toISOString(),
      runId,
      pid: deps.pid ?? process.pid,
      host: deps.host ?? hostname(),
      sha,
      flow: flow.name,
      ...(resumedFrom !== undefined ? { resumedFrom } : {}),
      spec: spec.source,
    });
    segment = { events, runId, started };
    await started;
    if (sync !== undefined) await events.append({ type: "branch.sync", at: clock().toISOString(), runId, ...sync });

    // Neither side is lost: the run stays blocked where it was, without a visit, until a human reconciles them.
    if (sync?.outcome === "diverged") {
      session = await lifecycle.diverged(session, sandbox.worktreePath, { remote: sync.remote, branch: sync.branch, local: sync.heads.local, remoteHead: sync.heads.remote ?? "" });
      await persist(session);
      await endRun("blocked", undefined, "fix");
      log.info(`${issue.ref} blocked in ${session.current}; see the issue comment`);
      return 1;
    }

    // On the way into `blocked`, before the comment that names where the branch went.
    // A failed push leaves the run blocked as it is; the comment says the branch stayed here.
    const pushBranch = async (branch: string, remote: string): Promise<BranchPush> => {
      let sha = "";
      let error: string | undefined;
      try {
        sha = await git.headSha(sandbox.worktreePath);
        await git.push(sandbox.worktreePath, branch, remote);
      } catch (e: unknown) {
        error = messageOf(e);
      }
      await events.append({ type: "branch.push", at: clock().toISOString(), runId, remote, branch, sha, ...(error !== undefined ? { error } : {}) });
      return { remote, branch, ...(error !== undefined ? { error } : {}) };
    };

    // Claimed on every start, so a resumed run takes the issue back from `blocked`.
    await lifecycle.claim(session.branch);
    let final: Session;
    try {
      final = await runFlow(flow, session, {
        issue: { id: issue.id, ref: issue.ref, title: issue.title, body: issue.body, labels: issue.labels },
        // One file read per step, never a tracker call: the fallback is built from the issue fetched above.
        spec: (specDir) => readSpec(sandbox.worktreePath, specDir, issue).text,
        work: await workOf(tracker, issue, session.work),
        sandbox,
        git,
        tracker,
        events,
        persist,
        repoLock: createRepoLock(repoLockPath(root), { pid: deps.pid ?? process.pid, issue: issue.id }, deps.isAlive ?? isProcessAlive),
        clock,
        baseBranch: settings.baseBranch,
        ...(settings.remote !== undefined ? { remote: settings.remote } : {}),
        templatesDir: dirs.templates,
        logsDir: dirs.logs,
        repoRoot,
        onTransition: async (s, to) => {
          if (to !== BLOCKED) return;
          const push = settings.remote !== undefined ? await pushBranch(s.branch, settings.remote) : undefined;
          return lifecycle.block(s, sandbox.worktreePath, push);
        },
        log,
        runId,
      });
    } catch (error) {
      if (interruption !== undefined) return await interruption;
      await endRun("crashed", messageOf(error));
      throw error;
    }
    if (interruption !== undefined) return await interruption;
    if (final.current === DONE) {
      try {
        await finish(final);
      } catch (error) {
        await endRun("crashed", messageOf(error));
        throw error;
      }
    }
    if (!final.blocked) {
      await endRun("done");
      log.info(`${issue.ref}: ${final.current}`);
      return 0;
    }
    // A decision block did what it was asked and waits for a verdict taken elsewhere: not a failure.
    const kind = final.blockedKind ?? "fix";
    await endRun("blocked", undefined, kind);
    log.info(`${issue.ref} ${kind === "decision" ? "waiting" : "blocked"} in ${final.current}; see the issue comment`);
    return kind === "decision" ? 0 : 1;
  } catch (error) {
    if (interruption !== undefined) return await interruption;
    throw error;
  } finally {
    uninstallSignals();
    await lock.release();
    dropExitListener();
  }
};
