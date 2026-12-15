import { describe, expect, it } from "vitest";
import { claude, claudeToolCalls } from "../../src/adapters/agents/claude.js";
import { codex } from "../../src/adapters/agents/codex.js";
import { copilot } from "../../src/adapters/agents/copilot.js";
import { opencode } from "../../src/adapters/agents/opencode.js";
import { parseJsonLine } from "../../src/adapters/agents/provider.js";
import { selectAgent } from "../../src/adapters/agent.js";

describe("selectAgent", () => {
  it("maps the entry's agent kind to its provider module", () => {
    expect(selectAgent({ kind: "claude", model: "claude-x" })).toBe(claude);
    expect(selectAgent({ kind: "codex", model: "gpt-x" })).toBe(codex);
    expect(selectAgent({ kind: "opencode", model: "anthropic/claude-x" })).toBe(opencode);
    expect(selectAgent({ kind: "copilot", model: "claude-sonnet-4.5" })).toBe(copilot);
  });

  it("gives no env to the Claude, Codex and OpenCode commands", () => {
    for (const provider of [claude, codex, opencode]) {
      expect(provider.buildCommand({ model: "m", prompt: "p" })).not.toHaveProperty("env");
      expect(provider.buildCommand({ model: "m", prompt: "p", resumeSession: "s" })).not.toHaveProperty("env");
    }
  });
});

describe("parseJsonLine", () => {
  it("returns the object of a JSON line and nothing for anything else", () => {
    expect(parseJsonLine('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonLine("[1]")).toBeUndefined();
    expect(parseJsonLine("{not json")).toBeUndefined();
    expect(parseJsonLine("plain text")).toBeUndefined();
  });
});

describe("claude", () => {
  it("builds the print command with the prompt on stdin, bypassing permissions, resuming when asked", () => {
    expect(claude.buildCommand({ model: "claude-x", prompt: "Implement #12" })).toEqual({
      argv: ["claude", "--print", "--verbose", "--permission-mode", "bypassPermissions", "--output-format", "stream-json", "--model", "claude-x", "-p", "-"],
      stdin: "Implement #12",
    });
    expect(claude.buildCommand({ model: "claude-x", prompt: "again", resumeSession: "s1" }).argv).toContain("--resume");
    expect(claude.buildCommand({ model: "claude-x", prompt: "again", resumeSession: "s1" }).argv.join(" ")).toContain("--resume s1 -p -");
  });

  it("reads the session id, the assistant's text and tool calls with their full input, and the result with its usage", () => {
    expect(claude.parseLine(JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }))).toEqual([{ type: "session", id: "s1" }]);
    const assistant = JSON.stringify({
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "hm" },
          { type: "tool_use", name: "Read", input: { file_path: "/r/skills/tdd/SKILL.md" } },
          { type: "tool_use", name: "Skill", input: { skill: "tdd" } },
        ],
      },
    });
    expect(claude.parseLine(assistant)).toEqual([
      { type: "text", text: "hm" },
      { type: "tool", call: { name: "Read", input: { file_path: "/r/skills/tdd/SKILL.md" } } },
      { type: "tool", call: { name: "Skill", input: { skill: "tdd" } } },
    ]);
    expect(claudeToolCalls(assistant)).toEqual([
      { name: "Read", input: { file_path: "/r/skills/tdd/SKILL.md" } },
      { name: "Skill", input: { skill: "tdd" } },
    ]);
    const result = JSON.stringify({
      type: "result",
      result: "<result>{}</result>",
      usage: { input_tokens: 1200, output_tokens: 340, cache_creation_input_tokens: 50, cache_read_input_tokens: 9000 },
    });
    expect(claude.parseLine(result)).toEqual([
      { type: "result", text: "<result>{}</result>" },
      { type: "usage", usage: { inputTokens: 1200, outputTokens: 340, cacheCreationInputTokens: 50, cacheReadInputTokens: 9000 } },
      { type: "done" },
    ]);
    expect(claude.parseLine(JSON.stringify({ type: "result", subtype: "error_max_turns" }))).toEqual([{ type: "done" }]);
    expect(claude.parseLine('{"type":"user","message":{"content":[]}}')).toEqual([]);
    expect(claude.parseLine("plain text")).toEqual([]);
  });

  it("reads the call's cost from total_cost_usd on the result line, and none when the line has no cost", () => {
    const usage = { input_tokens: 10, output_tokens: 2 };
    expect(claude.parseLine(JSON.stringify({ type: "result", result: "ok", usage, total_cost_usd: 1.25 }))).toEqual([
      { type: "result", text: "ok" },
      { type: "usage", usage: { inputTokens: 10, outputTokens: 2, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } },
      { type: "cost", usd: 1.25 },
      { type: "done" },
    ]);
    expect(claude.parseLine(JSON.stringify({ type: "result", result: "ok", usage })).some((e) => e.type === "cost")).toBe(false);
  });
});

describe("codex", () => {
  it("builds the exec command with the prompt on stdin, and the resume subcommand when asked", () => {
    expect(codex.buildCommand({ model: "gpt-x", prompt: "Implement #12" })).toEqual({
      argv: ["codex", "exec", "--json", "--dangerously-bypass-approvals-and-sandbox", "-m", "gpt-x", "-"],
      stdin: "Implement #12",
    });
    expect(codex.buildCommand({ model: "gpt-x", prompt: "again", resumeSession: "t1" }).argv).toEqual([
      "codex",
      "exec",
      "resume",
      "t1",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "-m",
      "gpt-x",
      "-",
    ]);
  });

  it("reads the thread id, agent messages as text and result, commands as Bash calls, errors, and usage and the finished signal on turn.completed", () => {
    expect(codex.parseLine(JSON.stringify({ type: "thread.started", thread_id: "t1" }))).toEqual([{ type: "session", id: "t1" }]);
    expect(codex.parseLine(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "done" } }))).toEqual([
      { type: "text", text: "done" },
      { type: "result", text: "done" },
    ]);
    // A turn may carry several messages: an agent message is never the finished signal.
    expect(codex.parseLine(JSON.stringify({ type: "item.started", item: { type: "command_execution", command: "cat skills/tdd/SKILL.md" } }))).toEqual([
      { type: "tool", call: { name: "Bash", input: { command: "cat skills/tdd/SKILL.md" } } },
    ]);
    expect(codex.parseLine(JSON.stringify({ type: "error", error: { message: "unsupported model" } }))).toEqual([{ type: "result", text: "unsupported model" }]);
    expect(codex.parseLine(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50 } }))).toEqual([
      { type: "usage", usage: { inputTokens: 600, outputTokens: 50, cacheCreationInputTokens: 0, cacheReadInputTokens: 400 } },
      { type: "done" },
    ]);
    expect(codex.parseLine(JSON.stringify({ type: "turn.completed" }))).toEqual([{ type: "done" }]);
    expect(codex.parseLine(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 3 })).some((e) => e.type === "cost")).toBe(false);
    expect(codex.parseLine(JSON.stringify({ type: "item.completed", item: { type: "reasoning" } }))).toEqual([]);
  });
});

/**
 * Fixture lines written from the OpenCode cli source at 1.19.6
 * (`packages/opencode/src/cli/cmd/run.ts`, its `--format json` emitter):
 * every line is `{ type, timestamp, sessionID, ... }`, a part under `part`,
 * an error under `error` as a named error `{ name, data: { message } }`.
 */
describe("opencode", () => {
  const S = "ses_1";
  const line = (type: string, rest: Record<string, unknown>): string => JSON.stringify({ type, timestamp: 1765700000000, sessionID: S, ...rest });

  it("builds the run command with the prompt on stdin and no message argument, the model verbatim, -s when resuming", () => {
    expect(opencode.skillsDir).toBe(".agents/skills");
    expect(opencode.buildCommand({ model: "anthropic/claude-sonnet-4-5", prompt: "Implement #12" })).toEqual({
      argv: ["opencode", "run", "--format", "json", "--auto", "--model", "anthropic/claude-sonnet-4-5"],
      stdin: "Implement #12",
    });
    expect(opencode.buildCommand({ model: "openai/gpt-5#high", prompt: "again", resumeSession: S })).toEqual({
      argv: ["opencode", "run", "--format", "json", "--auto", "--model", "openai/gpt-5#high", "-s", S],
      stdin: "again",
    });
  });

  it("reads the session from sessionID and yields nothing else for step_start, reasoning, retry and background_wait", () => {
    const session = { type: "session", id: S };
    expect(opencode.parseLine(line("step_start", { part: { id: "prt_1", sessionID: S, messageID: "msg_1", type: "step-start" } }))).toEqual([session]);
    expect(opencode.parseLine(line("reasoning", { part: { id: "prt_2", type: "reasoning", text: "thinking" } }))).toEqual([session]);
    expect(opencode.parseLine(line("retry", { attempt: 1, error: { name: "APIError", data: { message: "overloaded" } } }))).toEqual([session]);
    expect(opencode.parseLine(line("background_wait", { part: { type: "tool", tool: "task" } }))).toEqual([session]);
    expect(opencode.parseLine("Performing one time database migration...")).toEqual([]);
  });

  it("reads text deltas as text, tool_use parts as tool calls with OpenCode's own names and inputs, untranslated", () => {
    const events = (l: string) => opencode.parseLine(l).filter((e) => e.type !== "session");
    expect(events(line("text", { part: { id: "prt_3", type: "text", text: "<result>{" } }))).toEqual([{ type: "text", text: "<result>{" }]);
    const tool = (name: string, input: Record<string, unknown>) =>
      line("tool_use", { part: { id: "prt_4", type: "tool", callID: "call_1", tool: name, state: { status: "completed", input, output: "…", title: "", metadata: {} } } });
    expect(events(tool("read", { path: "src/a.ts" }))).toEqual([{ type: "tool", call: { name: "read", input: { path: "src/a.ts" } } }]);
    expect(events(tool("bash", { command: "npm test", description: "Run tests" }))).toEqual([{ type: "tool", call: { name: "bash", input: { command: "npm test", description: "Run tests" } } }]);
    expect(events(tool("skill", { id: "grilling" }))).toEqual([{ type: "tool", call: { name: "skill", input: { id: "grilling" } } }]);
  });

  it("reads usage and cost from step_finish, an error's message as the result, and never emits done", () => {
    const finish = line("step_finish", {
      part: { id: "prt_5", type: "step-finish", reason: "stop", cost: 0.0123, tokens: { input: 1200, output: 340, reasoning: 20, cache: { read: 9000, write: 50 } } },
    });
    expect(opencode.parseLine(finish)).toEqual([
      { type: "session", id: S },
      { type: "usage", usage: { inputTokens: 1200, outputTokens: 340, cacheCreationInputTokens: 50, cacheReadInputTokens: 9000 } },
      { type: "cost", usd: 0.0123 },
    ]);
    expect(opencode.parseLine(line("error", { error: { name: "ProviderModelNotFoundError", data: { message: "Model not found: anthropic/nope" } } }))).toEqual([
      { type: "session", id: S },
      { type: "result", text: "Model not found: anthropic/nope" },
    ]);
    expect([finish, line("text", { part: { type: "text", text: "x" } })].flatMap((l) => opencode.parseLine(l)).some((e) => e.type === "done")).toBe(false);
  });
});

/**
 * Fixture lines written from the shapes reported for GitHub Copilot CLI at
 * 1.0.125 (`copilot --output-format json`, JSONL): the Copilot CLI
 * documentation's programmatic-use page and the public issues of
 * github/copilot-cli on the JSON output. `session.start` and the final
 * `result` carry `sessionId` at the top level, an event's payload sits under
 * `data`, and `result.usage` carries neither tokens nor cost. The stream is
 * undocumented beyond those reports; the tool mapping is lenient on purpose.
 */
describe("copilot", () => {
  const S = "8f6c2d1e-3b4a-4c5d-9e6f-0a1b2c3d4e5f";
  const line = (type: string, rest: Record<string, unknown>): string => JSON.stringify({ type, timestamp: "2026-12-14T10:00:00.000Z", ...rest });

  it("builds the command with the prompt piped on stdin and no -p, auto-update off in env, --resume= when resuming", () => {
    expect(copilot.skillsDir).toBe(".agents/skills");
    expect(copilot.buildCommand({ model: "claude-sonnet-4.5", prompt: "Implement #12" })).toEqual({
      argv: ["copilot", "--output-format", "json", "--allow-all-tools", "--model", "claude-sonnet-4.5"],
      stdin: "Implement #12",
      env: { COPILOT_AUTO_UPDATE: "false" },
    });
    const resumed = copilot.buildCommand({ model: "gpt-5", prompt: "again", resumeSession: S });
    expect(resumed).toEqual({
      argv: ["copilot", "--output-format", "json", "--allow-all-tools", "--model", "gpt-5", `--resume=${S}`],
      stdin: "again",
      env: { COPILOT_AUTO_UPDATE: "false" },
    });
    expect(resumed.argv).not.toContain("-p");
  });

  it("reads the session from session.start and from the result's sessionId", () => {
    expect(copilot.parseLine(line("session.start", { sessionId: S, data: { model: "claude-sonnet-4.5", cwd: "/repo" } }))).toEqual([{ type: "session", id: S }]);
    expect(copilot.parseLine(line("result", { sessionId: S, exitCode: 0, usage: { premiumRequests: 1, totalApiDurationMs: 4200, sessionDurationMs: 5100 } }))).toEqual([
      { type: "session", id: S },
      { type: "done" },
    ]);
  });

  it("reads assistant.message content as the text and the result", () => {
    expect(copilot.parseLine(line("assistant.message", { data: { messageId: "m1", content: "<result>{}</result>" } }))).toEqual([
      { type: "text", text: "<result>{}</result>" },
      { type: "result", text: "<result>{}</result>" },
    ]);
  });

  it("names a failed result before done: a non-zero exitCode, an error field", () => {
    expect(copilot.parseLine(line("result", { sessionId: S, exitCode: 1 }))).toEqual([
      { type: "session", id: S },
      { type: "result", text: "copilot exited with code 1" },
      { type: "done" },
    ]);
    expect(copilot.parseLine(line("result", { exitCode: 1, error: { message: "Model not available: nope" } }))).toEqual([
      { type: "result", text: "Model not available: nope (exit code 1)" },
      { type: "done" },
    ]);
    expect(copilot.parseLine(line("result", { error: "Authentication required" }))).toEqual([
      { type: "result", text: "Authentication required" },
      { type: "done" },
    ]);
  });

  it("reads a session.error message as the result, and a failing result after it adds no generic text", () => {
    const failed = '{"type":"session.error","timestamp":"2026-12-15T09:12:03.418Z","data":{"message":"Execution failed: Model \\"x\\" is not available."}}';
    expect(copilot.parser().parse(failed)).toEqual([{ type: "result", text: 'Execution failed: Model "x" is not available.' }]);
    const call = copilot.parser();
    const events = [failed, line("result", { sessionId: S, exitCode: 1 })].flatMap((l) => call.parse(l));
    expect(events).toEqual([{ type: "result", text: 'Execution failed: Model "x" is not available.' }, { type: "session", id: S }, { type: "done" }]);
    expect(copilot.parser().parse(line("result", { sessionId: S, exitCode: 1 }))).toContainEqual({ type: "result", text: "copilot exited with code 1" });
  });

  it("keeps a result's own error after a session.error", () => {
    const call = copilot.parser();
    call.parse('{"type":"session.error","timestamp":"2026-12-15T09:12:03.418Z","data":{"message":"Execution failed: Model \\"x\\" is not available."}}');
    expect(call.parse(line("result", { sessionId: S, exitCode: 1, error: { message: "Model not available: x" } }))).toEqual([
      { type: "session", id: S },
      { type: "result", text: "Model not available: x (exit code 1)" },
      { type: "done" },
    ]);
  });

  it("ignores a session.error without a message", () => {
    const call = copilot.parser();
    expect(call.parse('{"type":"session.error","timestamp":"2026-12-15T09:12:03.418Z","data":{}}')).toEqual([]);
    expect(call.parse('{"type":"session.error","timestamp":"2026-12-15T09:12:03.418Z"}')).toEqual([]);
    expect(call.parse(line("result", { sessionId: S, exitCode: 1 }))).toContainEqual({ type: "result", text: "copilot exited with code 1" });
  });

  it("reads a tool.-prefixed event naming a tool as a tool call with its arguments as given", () => {
    expect(copilot.parseLine(line("tool.execution_start", { data: { toolCallId: "c1", toolName: "bash", arguments: { command: "npm test" } } }))).toEqual([
      { type: "tool", call: { name: "bash", input: { command: "npm test" } } },
    ]);
    expect(copilot.parseLine(line("tool.call", { data: { name: "view", input: { path: "src/a.ts" } } }))).toEqual([{ type: "tool", call: { name: "view", input: { path: "src/a.ts" } } }]);
    expect(copilot.parseLine(line("tool.execution_complete", { data: { toolName: "skill" } }))).toEqual([{ type: "tool", call: { name: "skill", input: {} } }]);
    expect(copilot.parseLine(line("tool.execution_complete", { data: { toolCallId: "c1", success: true } }))).toEqual([]);
  });

  it("yields no usage or cost, and nothing for other lines or a non-JSON line", () => {
    const all = [
      line("session.start", { sessionId: S }),
      line("assistant.message", { data: { content: "x" } }),
      line("result", { sessionId: S, exitCode: 0, usage: { premiumRequests: 1 } }),
    ].flatMap((l) => copilot.parseLine(l));
    expect(all.some((e) => e.type === "usage" || e.type === "cost")).toBe(false);
    expect(copilot.parseLine(line("assistant.reasoning", { data: { content: "thinking" } }))).toEqual([]);
    expect(copilot.parseLine(line("assistant.message_delta", { data: { deltaContent: "x" } }))).toEqual([]);
    expect(copilot.parseLine("Checking for updates...")).toEqual([]);
  });
});
