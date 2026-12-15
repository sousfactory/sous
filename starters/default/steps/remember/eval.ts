/**
 * Pins the session resume: rejects iteration 1 on purpose and passes
 * iteration 2 only when the agent repeats the word it chose in iteration 1.
 * The retry message never names the word, so a match proves the second call
 * continued the first call's conversation.
 */
import type { Envelope, EvalFn, Event } from "sous-factory";

export type Answer = { word: string; recalled: boolean };

/** What iteration 1 gets back: a checkpoint, not a complaint, so the agent answers again instead of investigating. */
export const CHECKPOINT = "Checkpoint, not a failure: answer once more with the same word you chose a moment ago, with recalled: true. No tools, no files, just the answer.";

/** The word iteration 1 of `remember` answered in `scope`, from the run's events; undefined when it is not on record. */
export const firstWord = (events: readonly Event[], scope: string): string | undefined => {
  const first = events.find((e) => e.type === "output" && e.step === "remember" && e.iteration === 1 && e.scope === scope);
  const output = first?.type === "output" ? (first.envelope as Envelope<Partial<Answer>>).output : undefined;
  return typeof output?.word === "string" ? output.word : undefined;
};

const evaluate: EvalFn = async (ctx, _inputs, result) => {
  if (result === undefined) return { ok: false, log: "no answer" };
  const { word, recalled } = (result as Envelope<Answer>).output;
  if (ctx.iteration === 1) return { ok: false, log: CHECKPOINT };
  const before = firstWord(await ctx.events.readAll(), ctx.work.id);
  if (before === undefined) return { ok: false, log: "no first answer on record: the eval ran outside a retry" };
  if (word !== before) return { ok: false, log: `the first answer was "${before}", this one is "${word}": the session was not resumed` };
  if (!recalled) return { ok: false, log: `the word matches, but recalled is false` };
  return { ok: true, log: `recalled "${word}" from the first iteration` };
};

export default evaluate;
