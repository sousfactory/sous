/** The bench flow's sample steps, over a `Ctx` from `sous-factory/testing`. */
import { describe, expect, it } from "vitest";
import { ctxOf } from "sous-factory/testing";
import helloWorld, { greet } from "../steps/hello-world/run.js";
import jokeEval, { MAX_LINE, problems } from "../steps/tell-a-joke/eval.js";
import rememberEval, { CHECKPOINT, firstWord } from "../steps/remember/eval.js";

const joke = (setup: string, punchline: string) => ({ summary: "told", commits: [], output: { setup, punchline } });

describe("hello-world", () => {
  it("greets the given name and reports the work item and worktree", async () => {
    const { ctx } = ctxOf({ worktree: "/tmp/wt" });
    const out = await helloWorld(ctx, { name: "  Some feature " });
    expect(out).toEqual({ summary: "hello-world: Hello, Some feature! (work #1 in /tmp/wt)", commits: [], output: { greeting: "Hello, Some feature!", name: "Some feature", work: "1" } });
  });

  it("greets the world without a usable name", async () => {
    const { ctx } = ctxOf();
    expect((await helloWorld(ctx, {}))?.output).toMatchObject({ greeting: "Hello, world!", name: "world" });
    expect((await helloWorld(ctx, { name: "   " }))?.output).toMatchObject({ name: "world" });
    expect(greet("x")).toBe("Hello, x!");
  });
});

describe("tell-a-joke eval", () => {
  const { ctx } = ctxOf();

  it("passes a joke with a punchline of its own", async () => {
    expect(problems({ setup: "Why did the issue cross the road?", punchline: "To get merged." })).toEqual([]);
    expect(await jokeEval(ctx, { topic: "issues" }, joke("Why did the issue cross the road?", "To get merged."))).toEqual({ ok: true, log: "a joke with a setup and a punchline" });
  });

  it("fails a punchline that repeats the setup, or a line over the limit, naming each problem", async () => {
    expect(problems({ setup: "Knock knock.", punchline: " knock KNOCK. " })).toEqual(["the punchline repeats the setup"]);
    const long = "x".repeat(MAX_LINE + 1);
    expect(problems({ setup: long, punchline: long })).toEqual(["the punchline repeats the setup", `the setup is ${MAX_LINE + 1} characters, more than ${MAX_LINE}`, `the punchline is ${MAX_LINE + 1} characters, more than ${MAX_LINE}`]);
    expect(await jokeEval(ctx, { topic: "t" }, joke("Same line.", "Same line."))).toEqual({ ok: false, log: "- the punchline repeats the setup" });
  });

  it("fails without a result", async () => {
    expect(await jokeEval(ctx, { topic: "t" })).toEqual({ ok: false, log: "no joke was told" });
  });
});

describe("remember eval", () => {
  const answer = (word: string, recalled: boolean) => ({ summary: "answered", commits: [], output: { word, recalled } });
  /** The run record after iteration 1 of `remember` answered `word` in scope "1". */
  const recorded = (word: string) => [{ type: "output" as const, at: "2026-01-01T00:00:00.000Z", spanId: "s-1", step: "remember", iteration: 1, scope: "1", envelope: answer(word, false), eval: { ok: false, logTail: CHECKPOINT } }];
  const at = (iteration: number, events = recorded("quartz")) => ({ ...ctxOf({ events }).ctx, iteration });

  it("rejects iteration 1 with the checkpoint message, whatever the word", async () => {
    expect(await rememberEval(at(1, []), {}, answer("quartz", false))).toEqual({ ok: false, log: CHECKPOINT });
  });

  it("passes iteration 2 when it repeats iteration 1's word and says so", async () => {
    expect(firstWord(recorded("quartz"), "1")).toBe("quartz");
    expect(await rememberEval(at(2), {}, answer("quartz", true))).toEqual({ ok: true, log: 'recalled "quartz" from the first iteration' });
  });

  it("fails iteration 2 on another word, on recalled false, and without a first answer on record", async () => {
    expect(await rememberEval(at(2), {}, answer("zither", true))).toEqual({ ok: false, log: 'the first answer was "quartz", this one is "zither": the session was not resumed' });
    expect(await rememberEval(at(2), {}, answer("quartz", false))).toEqual({ ok: false, log: "the word matches, but recalled is false" });
    expect(firstWord(recorded("quartz"), "2")).toBeUndefined();
    expect(await rememberEval(at(2, []), {}, answer("quartz", true))).toEqual({ ok: false, log: "no first answer on record: the eval ran outside a retry" });
  });

  it("fails without a result", async () => {
    expect(await rememberEval(at(1), {})).toEqual({ ok: false, log: "no answer" });
  });
});
