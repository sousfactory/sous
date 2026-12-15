/**
 * The minimal starter: what `sous init --starter minimal` copies into a new
 * repository. Pinned here so it stays the smallest project that runs one
 * flow end to end, with planning left to the default starter.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Paths under `.sous/` that make up the starter; folders are copied whole. */
export const STARTER = [
  "README.md",
  "sous",
  "sous.yaml",
  "package.json",
  "tsconfig.json",
  "vitest.config.ts",
  "flows/bench.yaml",
  "steps/hello-world",
  "steps/tell-a-joke",
  "steps/remember",
  "skills/INSTALL",
  "test/bench.test.ts",
  "test/flows.test.ts",
  "test/starter.test.ts",
];

/** A path of the list, a folder expanded to its files. */
const filesUnder = (path: string): string[] => (statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => filesUnder(join(path, name))) : [path]);

/** The retired prose file per tracker, by name or by path; the patterns do not match their own source. */
const RETIRED = [/\bsheets?\b/i, /trackers\/[^\s`]*\.md/];

/** The entries of `skills/INSTALL`, comments and blank lines aside. */
const installed = (): string[] =>
  readFileSync(join(root, "skills", "INSTALL"), "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line !== "");

describe("minimal starter", () => {
  it("names only paths that exist", () => {
    for (const p of STARTER) expect(existsSync(join(root, p)), p).toBe(true);
  });

  it("keeps every step folder and every flow in the list, so none is forgotten", () => {
    const steps = readdirSync(join(root, "steps"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `steps/${d.name}`);
    expect(steps.sort()).toEqual(STARTER.filter((p) => p.startsWith("steps/")).sort());
    expect(readdirSync(join(root, "flows")).map((f) => `flows/${f}`)).toEqual(["flows/bench.yaml"]);
  });

  it("leaves planning to the default starter: no prompts, templates or vendored skills, sous-run alone installed, from the package", () => {
    for (const absent of ["prompts", "templates", "skills/sous-plan", "skills/sous-run", "skills/VENDORED.md", "steps/_shared.ts"]) expect(existsSync(join(root, absent)), absent).toBe(false);
    expect(readdirSync(join(root, "skills")).sort()).toEqual(["INSTALL"]);
    expect(installed()).toEqual(["sous-run"]);
    expect(existsSync(join(root, "node_modules", "sous-factory", "skills", "sous-run", "SKILL.md")), "the package's sous-run").toBe(true);
  });

  // The starter's own files only: in a project, .sous/ also holds a module adapter under trackers/, worktrees and run records.
  it("lists no trackers/ path, and no file it ships names a tracker's prose file: a session reaches the tracker through sous issue", () => {
    expect(STARTER.filter((p) => p.startsWith("trackers"))).toEqual([]);
    for (const file of STARTER.flatMap((p) => filesUnder(join(root, p)))) for (const pattern of RETIRED) expect(readFileSync(file, "utf8"), file).not.toMatch(pattern);
  });

  it("has a README that says how to add a step and a flow and links the manual", () => {
    const readme = readFileSync(join(root, "README.md"), "utf8");
    expect(readme).toContain("steps/<name>/step.yaml");
    expect(readme).toContain("flows/<name>.yaml");
    expect(readme).toMatch(/\]\(https:\/\/github\.com\/sousfactory\/sous\/blob\/main\/docs\/manual\.md#[^)]+\)/);
  });
});
