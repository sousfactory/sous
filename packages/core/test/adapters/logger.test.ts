import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/adapters/logger.js";
import { chooseLevel, levelOf, type LogLevel } from "../../src/ports/logger.js";

const at = new Date(2026, 11, 4, 9, 5, 7);

const written = (level: LogLevel) => {
  const out: string[] = [];
  const err: string[] = [];
  const log = createLogger({ level, out: (l) => out.push(l), err: (l) => err.push(l), clock: () => at });
  log.error("e");
  log.warn("w");
  log.info("i");
  log.debug("d");
  log.trace("t");
  return { out, err };
};

describe("createLogger", () => {
  it("starts every line with the local date and time and a space", () => {
    expect(written("trace")).toEqual({ err: ["2026-12-04T09:05:07 e", "2026-12-04T09:05:07 w"], out: ["2026-12-04T09:05:07 i", "2026-12-04T09:05:07 d", "2026-12-04T09:05:07 t"] });
  });

  it("writes error and warn to the error sink, the rest to the output sink, and nothing above the level", () => {
    const strip = ({ out, err }: { out: string[]; err: string[] }) => ({ out: out.map((l) => l.slice(20)), err: err.map((l) => l.slice(20)) });
    expect(strip(written("error"))).toEqual({ err: ["e"], out: [] });
    expect(strip(written("warn"))).toEqual({ err: ["e", "w"], out: [] });
    expect(strip(written("info"))).toEqual({ err: ["e", "w"], out: ["i"] });
    expect(strip(written("debug"))).toEqual({ err: ["e", "w"], out: ["i", "d"] });
  });
});

describe("log levels", () => {
  it("knows quiet as warn and no other name", () => {
    expect(levelOf("quiet")).toBe("warn");
    expect(levelOf("trace")).toBe("trace");
    expect(levelOf("verbose")).toBeUndefined();
  });

  it("takes the flag, else SOUS_LOG, else info, and refuses an unknown name in either", () => {
    expect(chooseLevel("debug", "error")).toEqual({ level: "debug" });
    expect(chooseLevel(undefined, "quiet")).toEqual({ level: "warn" });
    expect(chooseLevel(undefined, undefined)).toEqual({ level: "info" });
    expect(chooseLevel(undefined, "")).toEqual({ level: "info" });
    expect(chooseLevel("loud", undefined)).toEqual({ error: '--log: unknown level "loud" (known: quiet, error, warn, info, debug, trace)' });
    expect(chooseLevel(undefined, "loud")).toEqual({ error: 'SOUS_LOG: unknown level "loud" (known: quiet, error, warn, info, debug, trace)' });
  });
});
