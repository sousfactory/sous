/**
 * GitHub Copilot CLI with `--output-format json`: JSONL, undocumented beyond
 * public reports (1.0.125). `session.start` and the final `result` carry
 * `sessionId` at the top level, `assistant.message` the answer at
 * `data.content`, and `result` is the finished signal (`done`), preceded by
 * a result text when it reports a failure. A failed turn names its reason in
 * a `session.error` line (`data.message`) before that `result`: the message
 * is the call's result text, and the `result` after it adds no generic
 * `copilot exited with code N`, which would replace it. Any `tool.`-prefixed event that
 * names a tool is a tool call with its arguments as given. `result.usage`
 * holds neither tokens nor cost, so none are reported. The prompt is piped
 * on stdin without `-p` (Copilot ignores piped input when `-p` is given),
 * and auto-update is off so a headless run never stops for one.
 */
import { isRecord, parseJsonLine, type LineParser, type Provider, type StreamEvent } from "./provider.js";

const errorMessage = (error: unknown): string | undefined => {
  if (typeof error === "string") return error;
  if (isRecord(error) && typeof error["message"] === "string") return error["message"];
  return undefined;
};

/**
 * The failure a `result` line reports, or undefined for a successful one.
 * `named` says a `session.error` already gave the reason, so a bare non-zero
 * exit code adds nothing.
 */
const failureOf = (obj: Record<string, unknown>, named: boolean): string | undefined => {
  const exitCode = typeof obj["exitCode"] === "number" && obj["exitCode"] !== 0 ? obj["exitCode"] : undefined;
  const message = errorMessage(obj["error"]);
  if (message !== undefined) return exitCode !== undefined ? `${message} (exit code ${exitCode})` : message;
  if (exitCode !== undefined) return named ? undefined : `copilot exited with code ${exitCode}`;
  return obj["error"] !== undefined && obj["error"] !== null && obj["error"] !== false ? `copilot failed: ${JSON.stringify(obj["error"])}` : undefined;
};

const toolOf = (data: Record<string, unknown>): StreamEvent[] => {
  const name = typeof data["toolName"] === "string" ? data["toolName"] : typeof data["name"] === "string" ? data["name"] : undefined;
  if (name === undefined) return [];
  const input = isRecord(data["arguments"]) ? data["arguments"] : isRecord(data["input"]) ? data["input"] : {};
  return [{ type: "tool", call: { name, input } }];
};

/** What one call's stream has said so far that a later line depends on. */
type CallState = { errorNamed: boolean };

const parseCopilotLine = (line: string, state: CallState): StreamEvent[] => {
  const obj = parseJsonLine(line);
  if (obj === undefined || typeof obj["type"] !== "string") return [];
  const type = obj["type"];
  const data = isRecord(obj["data"]) ? obj["data"] : {};
  const session: StreamEvent[] = typeof obj["sessionId"] === "string" ? [{ type: "session", id: obj["sessionId"] }] : [];
  if (type === "session.start") return session;
  if (type === "session.error") {
    if (typeof data["message"] !== "string") return [];
    state.errorNamed = true;
    return [{ type: "result", text: data["message"] }];
  }
  if (type === "result") {
    const failure = failureOf(obj, state.errorNamed);
    return [...session, ...(failure !== undefined ? [{ type: "result", text: failure } as const] : []), { type: "done" }];
  }
  if (type === "assistant.message" && typeof data["content"] === "string") {
    return [
      { type: "text", text: data["content"] },
      { type: "result", text: data["content"] },
    ];
  }
  if (type.startsWith("tool.")) return toolOf(data);
  return [];
};

export const copilot = {
  name: "copilot",
  skillsDir: ".agents/skills",
  buildCommand: ({ model, prompt, resumeSession }) => ({
    argv: ["copilot", "--output-format", "json", "--allow-all-tools", "--model", model, ...(resumeSession !== undefined ? [`--resume=${resumeSession}`] : [])],
    stdin: prompt,
    env: { COPILOT_AUTO_UPDATE: "false" },
  }),
  /** One line read on its own, as the first of a call. */
  parseLine: (line) => parseCopilotLine(line, { errorNamed: false }),
  parser: (): LineParser => {
    const state: CallState = { errorNamed: false };
    return { parse: (line) => parseCopilotLine(line, state) };
  },
} satisfies Provider;
