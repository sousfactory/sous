/**
 * OpenCode in `run` mode with `--format json`: one event per line, each
 * carrying `sessionID`. `text` parts are the prose (the joined text is the
 * answer and holds the envelope), `tool_use` parts the tool calls with
 * OpenCode's own names and inputs, `step_finish` the usage and cost (the
 * runner keeps the last), and `error` the cause of a failure. OpenCode has no
 * terminal event: no `done`, the process exit ends the call. The prompt goes
 * on stdin with no message argument; `run` reads stdin in full then.
 */
import type { TokenUsage } from "../../session/events.js";
import { isRecord, parseJsonLine, type Provider, type StreamEvent } from "./provider.js";

const num = (value: unknown): number => (typeof value === "number" ? value : 0);

const usageOf = (tokens: unknown): TokenUsage | undefined => {
  if (!isRecord(tokens)) return undefined;
  const cache = isRecord(tokens["cache"]) ? tokens["cache"] : {};
  return { inputTokens: num(tokens["input"]), outputTokens: num(tokens["output"]), cacheCreationInputTokens: num(cache["write"]), cacheReadInputTokens: num(cache["read"]) };
};

/** OpenCode's error is a named error, `{ name, data: { message } }`; a plain string or message is taken as well. */
const errorMessage = (error: unknown): string | undefined => {
  if (typeof error === "string") return error;
  if (!isRecord(error)) return undefined;
  if (isRecord(error["data"]) && typeof error["data"]["message"] === "string") return error["data"]["message"];
  if (typeof error["message"] === "string") return error["message"];
  return typeof error["name"] === "string" ? error["name"] : undefined;
};

const eventsOf = (obj: Record<string, unknown>): StreamEvent[] => {
  const part = isRecord(obj["part"]) ? obj["part"] : {};
  switch (obj["type"]) {
    case "text":
      return typeof part["text"] === "string" ? [{ type: "text", text: part["text"] }] : [];
    case "tool_use": {
      const state = isRecord(part["state"]) ? part["state"] : {};
      return typeof part["tool"] === "string" ? [{ type: "tool", call: { name: part["tool"], input: isRecord(state["input"]) ? state["input"] : {} } }] : [];
    }
    case "step_finish": {
      const usage = usageOf(part["tokens"]);
      return [...(usage !== undefined ? [{ type: "usage", usage } as const] : []), ...(typeof part["cost"] === "number" ? [{ type: "cost", usd: part["cost"] } as const] : [])];
    }
    case "error": {
      const message = errorMessage(obj["error"]);
      return message !== undefined ? [{ type: "result", text: message }] : [];
    }
    default:
      return [];
  }
};

export const opencode: Provider = {
  name: "opencode",
  skillsDir: ".agents/skills",
  buildCommand: ({ model, prompt, resumeSession }) => ({
    argv: ["opencode", "run", "--format", "json", "--auto", "--model", model, ...(resumeSession !== undefined ? ["-s", resumeSession] : [])],
    stdin: prompt,
  }),
  parseLine: (line) => {
    const obj = parseJsonLine(line);
    if (obj === undefined) return [];
    const session: StreamEvent[] = typeof obj["sessionID"] === "string" ? [{ type: "session", id: obj["sessionID"] }] : [];
    return [...session, ...eventsOf(obj)];
  },
};
