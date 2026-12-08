import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures");
export const fixture = (...parts: string[]): string => join(fixtures, ...parts);

/** The valid fixture project's steps: the `stepsDir` its flows resolve against. */
export const projectSteps = fixture("project", "steps");
export const options = { stepsDir: projectSteps };

/** The invalid fixture's steps: its own broken ones beside copies of `build` and `merge`. */
export const invalidOptions = { stepsDir: fixture("invalid", "steps") };

export const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, deps: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
};

/**
 * A tracker that also finds an issue by a short id, as beads finds `proj-abc.1` by `abc.1`:
 * an id the store does not hold is looked up as `<prefix><id>`; everything else is the tracker's own.
 */
export const shortIds = <T extends { getIssue(id: string): Promise<{ id: string }> }>(tracker: T, prefix: string): T => {
  const getIssue = tracker.getIssue.bind(tracker);
  return Object.assign(tracker, {
    getIssue: (async (id: string) => getIssue(id).catch(() => getIssue(`${prefix}${id}`))) as T["getIssue"],
  });
};
