/**
 * The session file, `runs/<issue>/session.json`: the executor's control
 * state. Only the current schema version loads; another is an error, not a
 * migration.
 *
 * It is the run's only way to continue, so a checkpoint never truncates it:
 * the new state is written and flushed beside it, the previous file becomes
 * `session.json.bak`, and a rename puts the new one in place. A crash or a
 * full disk at any point leaves a complete file to load.
 */
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { BLOCK_KINDS } from "../config/flow.js";
import { checker, violations, type Violation } from "../config/schema.js";
import { SousError } from "../exec/errors.js";
import { SCHEMA_VERSION, type Session } from "../exec/scope.js";

const stepRecord = {
  type: "object",
  required: ["visits", "ok", "log", "commits", "costUnknown"],
  additionalProperties: false,
  properties: {
    visits: { type: "integer", minimum: 1 },
    ok: { type: "boolean" },
    log: { type: "string" },
    output: {},
    commits: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
    session: { type: "string" },
    costUsd: { type: "number", minimum: 0 },
    costUnknown: { type: "integer", minimum: 0 },
    prepared: {
      type: "object",
      required: ["agent", "output"],
      additionalProperties: false,
      properties: { agent: { enum: ["always", "on-fail", "never"] }, reason: { type: "string" }, output: {} },
    },
  },
};

export const SESSION_SCHEMA = {
  type: "object",
  required: ["schemaVersion", "flow", "issue", "title", "branch", "specDir", "current", "previous", "work", "scopes", "workProgress", "history", "iterations", "blocked", "closed"],
  additionalProperties: false,
  properties: {
    schemaVersion: { const: SCHEMA_VERSION },
    flow: { type: "string", minLength: 1 },
    issue: { type: "string", minLength: 1 },
    title: { type: "string" },
    branch: { type: "string", minLength: 1 },
    specDir: { type: "string" },
    current: { type: "string", minLength: 1 },
    previous: { type: ["string", "null"] },
    work: { type: "string", minLength: 1 },
    scopes: { type: "object", additionalProperties: { type: "object", additionalProperties: stepRecord } },
    workProgress: {
      type: "object",
      additionalProperties: {
        type: "object",
        required: ["state", "commits"],
        additionalProperties: false,
        properties: { state: { enum: ["open", "done"] }, commits: { type: "array", items: { type: "string" } } },
      },
    },
    history: {
      type: "array",
      items: {
        type: "object",
        required: ["step", "at", "ok", "next"],
        additionalProperties: false,
        properties: { step: { type: "string" }, at: { type: "string" }, ok: { type: "boolean" }, next: { type: "string" } },
      },
    },
    iterations: { type: "object", additionalProperties: { type: "integer", minimum: 0 } },
    blocked: { type: "boolean" },
    blockedKind: { enum: [...BLOCK_KINDS] },
    lastBlock: {
      type: "object",
      required: ["kind", "comment"],
      additionalProperties: false,
      properties: { kind: { enum: [...BLOCK_KINDS] }, comment: { type: "string" } },
    },
    closed: { type: "boolean" },
    engine: { type: "string" },
  },
};

const check = checker<Session>(SESSION_SCHEMA);

/** Throws a `SousError` naming `file` when `value` is not a current-schema session. */
export const parseSession = (value: unknown, file: string): Session => check(value, file);

const violationsOf = violations(SESSION_SCHEMA);

/**
 * A run record this engine cannot load: its message is the one sentence a
 * human acts on (the file, what is wrong, `--restart`), `detail` the full
 * validator list for the debug level.
 */
export class UnreadableSessionError extends SousError {
  constructor(
    message: string,
    readonly file: string,
    readonly detail: string,
  ) {
    super(message);
  }
}

const RESTART = "start the run over with --restart";

/** Where a violation is, for a reader of the record rather than of JSON Pointer. */
const placeOf = (path: readonly string[]): string => {
  const [top, scope, step, ...rest] = path;
  if (top === "scopes" && scope !== undefined && step !== undefined) {
    const where = `step ${step} of scope ${scope}`;
    return rest.length === 0 ? where : `${rest.join(".")} of ${where}`;
  }
  if (top === "scopes" && scope !== undefined) return `scope ${scope}`;
  return path.length === 0 ? "the record" : path.join(".");
};

const list = (values: unknown): string => (Array.isArray(values) ? values.map(String).join(", ") : String(values));

/** What is wrong, without the validator's `must` wording. */
const wrongOf = (v: Violation): string => {
  switch (v.keyword) {
    case "required":
      return `lacks ${String(v.params["missingProperty"])}`;
    case "additionalProperties":
      return `has the unknown field ${String(v.params["additionalProperty"])}`;
    case "type":
      return `is not of type ${list(v.params["type"]).replace(", ", " or ")}`;
    case "enum":
      return `is none of ${list(v.params["allowedValues"])}`;
    case "minimum":
      return `is below ${String(v.params["limit"])}`;
    case "minLength":
      return "is empty";
    default:
      return `is invalid (${v.message})`;
  }
};

const versionOf = (value: unknown): string => {
  const found = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)["schemaVersion"] : undefined;
  return found === undefined ? "none" : JSON.stringify(found);
};

/**
 * The session in `value`, or an `UnreadableSessionError`: a record of
 * another schema version names both versions, any other one its first
 * problem in plain words.
 */
const loadParsed = (value: unknown, file: string): Session => {
  const found = violationsOf(value);
  if (found === undefined) return value as Session;
  const version = versionOf(value);
  const message =
    version !== String(SCHEMA_VERSION)
      ? `${file}: this run record has schema version ${version} and this engine reads version ${SCHEMA_VERSION}; ${RESTART}`
      : `${file}: this run record does not fit this engine: ${placeOf(found.list[0]?.path ?? [])} ${found.list[0] === undefined ? "is invalid" : wrongOf(found.list[0])}; ${RESTART}`;
  throw new UnreadableSessionError(message, file, `${file}: ${found.text}`);
};

/** Where and how the executor writes the session; injected so tests need no file. */
export type Persist = (session: Session) => Promise<void>;

/** The checkpoint before the current one; what a run loads when a crash fell between the two renames of a save. */
export const backupFile = (path: string): string => `${path}.bak`;

const tempFile = (path: string): string => `${path}.tmp`;

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

const readIfPresent = async (path: string): Promise<string | undefined> => {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
};

/**
 * The session, or the previous checkpoint when only that is left, or
 * `undefined` when the run has none. A file that is present but not a
 * session is an error, an `UnreadableSessionError` when it is JSON: the run
 * is not silently started over.
 */
export const loadSession = async (path: string): Promise<Session | undefined> => {
  const raw = await readIfPresent(path);
  if (raw !== undefined) return loadParsed(JSON.parse(raw), path);
  const backup = await readIfPresent(backupFile(path));
  return backup === undefined ? undefined : loadParsed(JSON.parse(backup), backupFile(path));
};

/** Writes and flushes `content` to `path` before returning, so a rename of it moves complete data. */
const writeFlushed = async (path: string, content: string): Promise<void> => {
  const handle = await open(path, "w");
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
};

const moveIfPresent = async (from: string, to: string): Promise<void> => {
  try {
    await rename(from, to);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
};

export const saveSession = async (path: string, session: Session): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFlushed(tempFile(path), `${JSON.stringify(session, null, 2)}\n`);
  await moveIfPresent(path, backupFile(path));
  await rename(tempFile(path), path);
};

/** The session is never committed to git. */
export const filePersist =
  (path: string): Persist =>
  (session) =>
    saveSession(path, session);
