/**
 * Event log over a JSON Lines file. A process killed mid-write leaves a
 * partial last line; reading drops it, since everything before it is intact
 * and nothing after it was ever written.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { EventLog } from "../ports/eventlog.js";
import { isEvent, RETIRED_EVENT_TYPES, type Event } from "../session/events.js";

const parseLine = (line: string, last: boolean): unknown => {
  try {
    return JSON.parse(line);
  } catch (error) {
    if (last) return undefined;
    throw error;
  }
};

export const isRetiredEvent = (raw: unknown): boolean =>
  typeof raw === "object" && raw !== null && RETIRED_EVENT_TYPES.includes((raw as { type?: unknown }).type as string);

/** A retired event type is dropped; any other line that is not an event is an error. */
const toEvents = (raw: unknown, index: number): Event[] => {
  if (isRetiredEvent(raw)) return [];
  if (!isEvent(raw)) throw new Error(`events.jsonl line ${index + 1} is not an event: ${JSON.stringify(raw)}`);
  return [raw];
};

export const parseEvents = (text: string): Event[] => {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  return lines.flatMap((line, i) => {
    const raw = parseLine(line, i === lines.length - 1);
    return raw === undefined ? [] : toEvents(raw, i);
  });
};

export const createFileEventLog = (path: string): EventLog => ({
  async append(event) {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, `${JSON.stringify(event)}\n`, "utf8");
  },
  async readAll() {
    try {
      return parseEvents(await readFile(path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  },
});

/**
 * `log` that also hands each appended event to `observe` once it is
 * written: how `sous run` renders its progress from the record itself.
 */
export const observedEventLog = (log: EventLog, observe: (event: Event) => void): EventLog => ({
  async append(event) {
    await log.append(event);
    observe(event);
  },
  readAll: () => log.readAll(),
});
