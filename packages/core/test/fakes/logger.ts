import { LOG_LEVELS, silentLogger, type Logger, type LogLevel } from "../../src/ports/logger.js";

export type FakeLogger = Logger & {
  /** Every line logged, per level, in order. */
  readonly lines: Record<LogLevel, string[]>;
  /** Every line in order with its level, the view a renderer test asserts on. */
  readonly all: [LogLevel, string][];
};

/** A logger that keeps its lines, so a test can assert on what a component logged. */
export const fakeLogger = (): FakeLogger => {
  const lines = Object.fromEntries(LOG_LEVELS.map((level) => [level, [] as string[]])) as Record<LogLevel, string[]>;
  const all: [LogLevel, string][] = [];
  const at = (level: LogLevel) => (line: string) => {
    lines[level].push(line);
    all.push([level, line]);
  };
  return { lines, all, error: at("error"), warn: at("warn"), info: at("info"), debug: at("debug"), trace: at("trace") };
};

/** A logger that writes nothing, for tests that ignore what was logged. */
export const silentLog: Logger = silentLogger;
