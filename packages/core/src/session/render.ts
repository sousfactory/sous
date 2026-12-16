/**
 * The run's events as log lines: the one place a moment of a run becomes
 * prose, so `sous run` and anything else that shows progress read the same
 * vocabulary and no moment is described twice. Events are the record; a
 * line is a view of one (ADR 0001).
 */
import type { Logger } from "../ports/logger.js";
import { formatCost } from "./cost.js";
import type { Event } from "./events.js";

/** `12 s` under a minute, `4 min` from there. */
export const formatDuration = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
};

type Cost = { usd?: number; unknown: number };

const addCost = (cost: Cost, usd: number | undefined): Cost =>
  usd === undefined ? { ...cost, unknown: cost.unknown + 1 } : { ...cost, usd: (cost.usd ?? 0) + usd };

/** What the open span's lines need. */
type OpenSpan = { step: string; openedAt: number; agentCalls: number; cost: Cost; summary: string };

const oneLine = (text: string): string => text.trim().replace(/\s*\n\s*/g, " ");

const short = (sha: string): string => sha.slice(0, 7);

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * A function that renders each event it is handed to `log`, every line
 * starting with `prefix` (`#83 `) when one is given. It keeps the little
 * state the lines need: the open spans, the run's start and cost, and the
 * step of the last closed span.
 */
export const createRenderer = (log: Logger, prefix = ""): ((event: Event) => void) => {
  const spans = new Map<string, OpenSpan>();
  let runStart: number | undefined;
  let runCost: Cost = { unknown: 0 };
  let lastClosed: { step: string; next: string } | undefined;

  const line = (text: string): string => `${prefix}${text}`;
  const withCost = (cost: Cost): string => {
    const text = formatCost(cost.usd, cost.unknown);
    return text === "" ? "" : `, ${text}`;
  };
  const elapsed = (at: string, since: number | undefined): string => formatDuration(since === undefined ? 0 : Date.parse(at) - since);
  /** Where the run stands: the open span's step, else where the last closed span went (its step when that is a terminal). */
  const where = (): string | undefined => {
    const open = [...spans.values()].at(-1);
    if (open !== undefined) return open.step;
    if (lastClosed === undefined) return undefined;
    return lastClosed.next === "done" || lastClosed.next === "blocked" ? lastClosed.step : lastClosed.next;
  };
  const stepOf = (spanId: string): string => spans.get(spanId)?.step ?? "?";

  return (event) => {
    switch (event.type) {
      case "run.start": {
        runStart = Date.parse(event.at);
        runCost = { unknown: 0 };
        spans.clear();
        lastClosed = undefined;
        const spec = event.spec !== undefined ? `, spec from the ${event.spec}` : "";
        const resumed = event.resumedFrom !== undefined ? `, resumed at ${event.resumedFrom.step} iteration ${event.resumedFrom.iteration}` : "";
        log.debug(line(`run ${event.runId}: flow ${event.flow} at ${event.sha}, pid ${event.pid} on ${event.host}${spec}${resumed}`));
        return;
      }
      case "span.open":
        spans.set(event.spanId, { step: event.step, openedAt: Date.parse(event.at), agentCalls: 0, cost: { unknown: 0 }, summary: "" });
        log.info(line(`${event.step}: start`));
        return;
      case "prepare.start":
      case "iteration.eval.start":
        return;
      case "prepare.end": {
        const step = stepOf(event.spanId);
        const why = event.reason !== undefined ? ` (${event.reason})` : "";
        if (event.agent === "never") log.debug(line(`${step}: agent skipped${why}`));
        else if (event.agent === "on-fail") log.debug(line(`${step}: eval first, agent only if it fails${why}`));
        else log.debug(line(`${step}: agent runs${why}`));
        return;
      }
      case "iteration.agent.start": {
        const span = spans.get(event.spanId);
        if (span !== undefined) span.agentCalls++;
        log.debug(line(`${stepOf(event.spanId)}: iteration ${event.n} (${event.kind} ${event.model})${event.resumedSession !== undefined ? ", resumed" : ""}`));
        return;
      }
      case "iteration.agent.end": {
        const step = stepOf(event.spanId);
        const span = spans.get(event.spanId);
        if (span !== undefined) span.cost = addCost(span.cost, event.costUsd);
        runCost = addCost(runCost, event.costUsd);
        if (event.outcome === "invalid-output") return log.warn(line(`${step}: iteration ${event.n}: the agent's output did not validate`));
        if (event.outcome === "process-failed") return log.warn(line(`${step}: iteration ${event.n}: the agent process failed`));
        const cost = event.costUsd !== undefined ? formatCost(event.costUsd, 0) : "no cost reported";
        const stopped = event.stopped === "after-answer" ? ", stopped after its answer" : "";
        log.debug(line(`${step}: iteration ${event.n} ok, ${plural(event.commits.length, "commit")}, ${cost}${stopped}`));
        return;
      }
      case "iteration.eval.end":
        log.debug(line(`${stepOf(event.spanId)}: eval ${event.n} ${event.ok ? "passed" : "failed"}`));
        return;
      case "output": {
        const summary = event.envelope.summary.trim();
        const span = spans.get(event.spanId);
        if (span !== undefined) span.summary = summary;
        if (summary !== "") log.debug(line(`${event.step}: ${summary}`));
        if (!event.eval.ok) for (const tail of event.eval.logTail.split("\n").filter((l) => l.trim() !== "")) log.debug(line(`  ${tail}`));
        return;
      }
      case "span.close": {
        const span = spans.get(event.spanId);
        spans.delete(event.spanId);
        const step = span?.step ?? "?";
        lastClosed = { step, next: event.next };
        const duration = formatDuration(span === undefined ? 0 : Date.parse(event.at) - span.openedAt);
        const cost = span === undefined ? "" : withCost(span.cost);
        const summary = span !== undefined && span.agentCalls === 0 && span.summary !== "" ? `: ${oneLine(span.summary)}` : "";
        log.info(line(`${step} -> ${event.next} (${duration}${cost})${summary}`));
        return;
      }
      case "branch.push":
        if (event.error !== undefined) log.warn(line(`could not push ${event.branch} to ${event.remote}: ${oneLine(event.error)}`));
        else log.info(line(`pushed ${event.branch} to ${event.remote}`));
        return;
      case "branch.sync": {
        const { branch, remote } = event;
        if (event.outcome === "fast-forwarded") log.info(line(`fast-forwarded ${branch} from ${remote}`));
        else if (event.outcome === "level") log.debug(line(`${branch} is level with ${remote} or ahead; nothing to fast-forward`));
        else if (event.outcome === "missing") log.debug(line(`${remote} has no ${branch}; nothing to fast-forward`));
        else log.warn(line(`${branch} diverged from ${remote}: local ${short(event.heads.local)}, remote ${short(event.heads.remote ?? "?")}`));
        return;
      }
      case "run.end": {
        const duration = elapsed(event.at, runStart);
        const cost = withCost(runCost);
        const at = where();
        const inStep = at !== undefined ? ` in ${at}` : "";
        if (event.outcome === "done") log.info(line(`done in ${duration}${cost}`));
        else if (event.outcome === "blocked" && event.kind === "decision") log.info(line(`waiting${inStep} after ${duration}${cost}`));
        else if (event.outcome === "blocked") log.warn(line(`blocked${inStep} after ${duration}${cost}`));
        else if (event.outcome === "interrupted") log.warn(line(`interrupted${inStep}`));
        else log.error(line(`crashed${inStep}${event.error !== undefined ? `: ${event.error}` : ""}`));
        return;
      }
    }
  };
};
