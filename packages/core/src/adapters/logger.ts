/**
 * The logger over two sinks: `error` and `warn` go to the error sink, so a
 * redirected stdout still leaves what went wrong on the terminal; the rest
 * to the output sink. Every line starts with the local date and time, so it
 * can be placed hours later.
 */
import { LOG_LEVELS, type Logger, type LogLevel } from "../ports/logger.js";

export type LoggerOptions = {
  level: LogLevel;
  out: (line: string) => void;
  err: (line: string) => void;
  clock?: () => Date;
};

const pad = (n: number): string => String(n).padStart(2, "0");

/** `YYYY-MM-DDTHH:MM:SS` in local time. */
export const localStamp = (at: Date): string =>
  `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;

export const createLogger = ({ level, out, err, clock = () => new Date() }: LoggerOptions): Logger => {
  const limit = LOG_LEVELS.indexOf(level);
  const writer = (at: LogLevel, sink: (line: string) => void) => (line: string) => {
    if (LOG_LEVELS.indexOf(at) <= limit) sink(`${localStamp(clock())} ${line}`);
  };
  return { error: writer("error", err), warn: writer("warn", err), info: writer("info", out), debug: writer("debug", out), trace: writer("trace", out) };
};
