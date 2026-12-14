/**
 * Where a component writes a line for the person watching. Injected, never
 * global, so a test sees what a component logged. One method per level; a
 * line is one line of text without a level name or a time stamp, which the
 * adapter adds.
 */
export type Logger = {
  error(line: string): void;
  warn(line: string): void;
  info(line: string): void;
  debug(line: string): void;
  trace(line: string): void;
};

/** In order of verbosity: a level shows its own lines and those before it. */
export const LOG_LEVELS = ["error", "warn", "info", "debug", "trace"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** The names `--log` and `SOUS_LOG` accept: the levels, and `quiet` for `warn`. */
export const LOG_NAMES = ["quiet", ...LOG_LEVELS] as const;

/** The level a name stands for, `undefined` for a name that is none. */
export const levelOf = (name: string): LogLevel | undefined =>
  name === "quiet" ? "warn" : (LOG_LEVELS as readonly string[]).includes(name) ? (name as LogLevel) : undefined;

/** A logger that writes nothing, for a component built without one. */
export const silentLogger: Logger = { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined, trace: () => undefined };

/**
 * The level of a command that takes `--log`: the flag's name, else
 * `SOUS_LOG`, else `info`. An unknown name, in either, is a usage error
 * that names the known ones.
 */
export const chooseLevel = (flag: string | undefined, env: string | undefined): { level: LogLevel } | { error: string } => {
  const [name, source] = flag !== undefined ? [flag, "--log"] : env !== undefined && env !== "" ? [env, "SOUS_LOG"] : ["info", "default"];
  const level = levelOf(name);
  return level !== undefined ? { level } : { error: `${source}: unknown level "${name}" (known: ${LOG_NAMES.join(", ")})` };
};
