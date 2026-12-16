/**
 * `sous-factory` for step authors: the types a step module, prepare or eval is
 * written against, plus the loaders and helpers a project's own tests use.
 * Nothing outside this entry and `sous-factory/testing` is meant to be imported.
 */
import type { Git } from "./ports/git.js";
import type { Tracker } from "./ports/tracker.js";
import type { Event } from "./session/events.js";

export type { Git, Tracker, Event };

export { BLOCK_KINDS, loadFlow, type BlockKind, type LoadedEntry, type Flow, type FlowEntry, type FlowFile, type Route } from "./config/flow.js";
export { loadStep, type Step, type StepInput } from "./config/step.js";
export { validateProject, type ProjectReport, type ValidationError } from "./config/validate.js";
export { renderGraph } from "./commands/graph.js";
export { SousError } from "./exec/errors.js";
export { ISSUE_NOT_FOUND, IssueNotFoundError, isIssueNotFound } from "./ports/tracker.js";
export type { IssueComment, NewChild, NewIssue } from "./ports/tracker.js";
export { isOutput } from "./session/events.js";
export type { TrackerEnv, TrackerFactory } from "./tracker.js";
export { existingSpecDirName, specDirName } from "./session/paths.js";
export { readSpec, specFromIssue, type Spec, type SpecSource } from "./session/spec.js";

/**
 * What a step hands back. An agent writes it as its final answer; a `run`
 * module may return one. `output` must match the step's `run.output` schema;
 * `commits` lists the shas the step created, oldest first.
 */
export type Envelope<Output = unknown> = { summary: string; commits: string[]; output: Output };

/** The verdict of an eval. `log` is what a retrying agent and a human see, so make it say what to fix. */
export type EvalResult = { ok: boolean; log: string };

/** What a flow expression sees as `steps.<id>`: the latest visit of that entry for the current work item. */
export type StepRecord = {
  visits: number;
  ok: boolean;
  log: string;
  output: unknown;
  commits: string[];
  /** The `summary` of the visit's last envelope; absent when it had none, and in records from before it was kept. */
  summary?: string;
  /** The agent session, so a later entry can continue it with `resume:`. */
  session?: string;
  /** What the step's `prepare` returned on this visit. */
  prepared?: Prepared;
  /**
   * US dollars of every agent call of the step for this work item, over all
   * visits and iterations, as the agent CLI reported them; `undefined` until
   * a call reported a cost.
   */
  costUsd?: number;
  /** The step's agent calls for this work item that reported no cost; `costUsd` is then a lower bound. */
  costUnknown: number;
};

/** An entry not yet visited for this work item is `undefined`; read with `?.`. */
export type StepsScope = Record<string, StepRecord | undefined>;

/**
 * The tracker issue the run was started for. `id` is the tracker's own id
 * (`96` on GitHub, `proj-a.1` in bd) and names the run everywhere; `ref` is
 * how the tracker writes it in text (`#96`), for messages and commits.
 */
export type Issue = {
  id: string;
  ref: string;
  title: string;
  body: string;
  labels: string[];
  /** What the tracker records the issue as; absent when it records none of the three. */
  kind?: IssueKind;
};

/** The kinds an issue can be created as: a feature is planned into children, a task or a bug is built as it is. */
export type IssueKind = "feature" | "task" | "bug";

/** The item being worked on: the run's issue, or a sub-issue a step put on the bench. */
export type Work = { id: string; ref: string; title: string; body: string };

export type ExecResult = { code: number; stdout: string; stderr: string };

/** `cwd` defaults to the worktree root. */
export type ExecOptions = { cwd?: string; env?: Record<string, string> };

/** Progress of one work item in the run, as recorded by `ctx.workDone`. */
export type WorkRecord = { state: "open" | "done"; commits: string[] };

/**
 * Everything a step can know about and do in the run. Prompts reach a few
 * fields as `{{ctx.*}}`; modules, prepares and evals get the whole object.
 *
 * Writes (`work`, `specDir`, `workDone`) take effect only from a `run`
 * module or a `prepare`; elsewhere they are ignored or throw.
 */
export type Ctx = {
  readonly issue: Issue;
  /** Name of the running flow. */
  readonly flow: string;
  /**
   * The item being worked on. Assign another item to start working on it:
   * `steps.*` then shows that item's visits, so loops count per item.
   */
  work: Work;
  readonly branch: string;
  /** The `baseBranch` setting: the branch the run's worktree forked from and lands on. Not a prompt placeholder; a prompt that needs it declares an input. */
  readonly baseBranch: string;
  /**
   * The `remote` setting: where a blocked run's branch is pushed and a re-entry
   * fast-forwards it from. Undefined when the project sets none.
   */
  readonly remote?: string;
  /** Absolute path of the worktree the run works in. */
  readonly worktree: string;
  /** The main repository checkout, for work that must happen outside the worktree, such as landing the branch. */
  readonly repoRoot: string;
  /**
   * The spec, as markdown: `spec.md` from the spec folder in the run's
   * worktree as it stands when the step starts, or the issue's title and
   * body when there is no file. A step that writes the file (the starter's
   * `plan` writes it, `implement` and `fix` append their decisions) is
   * seen by every step after it.
   */
  readonly spec: string;
  /** Spec folder, relative to the repository root. Assign it to point later steps at another folder. */
  specDir: string;
  /** Absolute path of the project's templates folder: the shapes a prompt writes (`spec.md`, `child.md`, `task.md`). */
  readonly templatesDir: string;
  /** The entry visited before this one; `null` at the start. */
  readonly previous: string | null;
  /** Which attempt of the visit an eval judges; 0 when a resumed run re-checks earlier work. Absent outside evals and routes. */
  readonly iteration?: number;
  readonly workProgress: Readonly<Record<string, WorkRecord>>;
  /** Records the current work item as done with its commits. */
  workDone(commits: readonly string[]): void;
  /** The given worktree files, each as `### <path>` and its content; directories are expanded. Handy as prompt input. */
  repoFiles(paths: readonly string[]): string;
  /** A worktree file; a relative path is read from the worktree root. */
  readFile(path: string): string;
  /**
   * Runs a shell command in the worktree. A failing command is a result,
   * not an exception, so check `code`; only an interrupted run throws.
   */
  exec(cmd: string, opts?: ExecOptions): Promise<ExecResult>;
  readonly git: Git;
  readonly tracker: Tracker;
  /** The run's event log so far, for steps that report on earlier visits. */
  readonly events: { readAll(): Promise<Event[]> };
  /** Close it once nothing else will run in the worktree, before removing it. */
  readonly sandbox: { close(): Promise<void> };
  /**
   * Runs `fn` as the only run working on the repository checkout. Runs on
   * other issues share that checkout, so anything that reads its state and
   * then changes it, like checking a branch is fresh and squashing it,
   * belongs in one call. Waits for the holder; keep the section short.
   */
  repoLock<T>(fn: () => Promise<T>): Promise<T>;
};

/** The entry's resolved `with:` values, keyed by input name. */
export type Inputs = Record<string, unknown>;

/**
 * Default export of a `run.module`: the step's deterministic work. Return an
 * envelope to expose `output` to evals and routes, or nothing.
 */
export type RunFn = (ctx: Ctx, inputs: Inputs) => Promise<Envelope | void>;

/**
 * What a `prepare` decides: when the agent runs. `always`: now. `on-fail`:
 * the eval runs first and the agent starts only if it fails, with the eval
 * log appended to its prompt. `never`: the eval runs once without an agent
 * result and the visit routes on it; for a step whose eval cannot fail after
 * this prepare and that has no prompt for a repair. `output` must match the
 * step's `prepare.output` schema; its fields fill `{{prepared.*}}` in the
 * prompt. `reason` is shown when the agent does not run.
 */
export type PrepareVerdict = "always" | "on-fail" | "never";

export type Prepared<Output = unknown> = { agent: PrepareVerdict; reason?: string; output: Output };

/**
 * Default export of a `prepare` module: deterministic work before the agent,
 * once per visit, deciding whether the agent is needed at all. It may write
 * to `ctx` like a `run` module. A resumed run reuses its earlier result.
 */
export type PrepareFn<Output = unknown> = (ctx: Ctx, inputs: Inputs) => Promise<Prepared<Output>>;

/**
 * Default export of an `eval` module: judges the visit. A failure sends
 * `log` back to the agent for another attempt, or lets the flow route on it.
 * `result` is missing when there was no agent or module result to judge;
 * `prepared` is the visit's prepare result, if the step has one.
 */
export type EvalFn = (ctx: Ctx, inputs: Inputs, result?: Envelope, prepared?: Prepared) => Promise<EvalResult>;
