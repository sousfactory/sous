/**
 * The adoption skills `/sous-setup` and `/sous-migrate` in the repository's
 * `skills/`. A session follows them by hand, so nothing at run time would
 * notice one sending the human to a file nothing reads; these tests pin
 * that they reach the tracker through `sous issue` and the port.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const skill = (name: string): string => readFileSync(join(resolve(import.meta.dirname, "..", "..", ".."), "skills", name, "SKILL.md"), "utf8").replace(/\s+/g, " ");

/** The retired prose file per tracker, by name or by path; the patterns do not match their own source. */
const RETIRED = [/\bsheets?\b/i, /trackers\/[^\s`]*\.md/];

describe.each(["sous-setup", "sous-migrate"])("skills/%s", (name) => {
  const text = skill(name);

  it("asks for no tracker's prose file and points a module tracker at the manual's adapter chapter", () => {
    for (const pattern of RETIRED) expect(text).not.toMatch(pattern);
    expect(text).toContain("manual.md#18-write-an-adapter");
    expect(text).toContain("`sous issue`");
  });
});
