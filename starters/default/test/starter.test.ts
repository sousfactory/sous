/**
 * The starter kit: the generic part of this project, what `sous init` copies
 * into a new repository. Pinned here so repository-specific knowledge stays
 * in `steps/verify/eval.ts` (the commands) and `sous.yaml` (the branch),
 * never in another step; the flows read the branch as `ctx.baseBranch`.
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
  "flows/task.yaml",
  "flows/feature.yaml",
  "flows/bench.yaml",
  "steps/_shared.ts",
  "steps/init",
  "steps/check-issue",
  "steps/plan",
  "steps/next-work",
  "steps/close-work",
  "steps/merge",
  "steps/sync-resolve",
  "steps/implement",
  "steps/review",
  "steps/fix",
  "steps/verify",
  "steps/hello-world",
  "steps/tell-a-joke",
  "skills",
  "skills/INSTALL",
  "skills/sous-plan",
  "prompts/plan.md",
  "templates/spec.md",
  "templates/spec-amendment.md",
  "templates/child.md",
  "templates/task.md",
  "test/bench.test.ts",
  "test/checked-steps.ts",
  "test/flows.test.ts",
  "test/prompts.test.ts",
  "test/review.test.ts",
  "test/starter.test.ts",
  "test/verify.test.ts",
  "test/steps",
  "test/review-findings.test.ts",
  "test/skills.test.ts",
];

const filesUnder = (path: string): string[] => (statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => filesUnder(join(path, name))) : [path]);

const starterFiles = STARTER.flatMap((p) => filesUnder(join(root, p)));
/** The one step file meant to hold the project's commands. */
const CHECKS_FILE = join(root, "steps", "verify", "eval.ts");
const stepFiles = starterFiles.filter((f) => f.startsWith(`${join(root, "steps")}/`) && f !== CHECKS_FILE);

/** The retired prose file per tracker, by name or by path; the patterns do not match their own source. */
const RETIRED = [/\bsheets?\b/i, /trackers\/[^\s`]*\.md/];

/** Built from parts so this file does not match itself. */
const REPO_NAMES = new RegExp(["crypto", "analytics"].join("") + "|" + ["squa", "rito"].join(""), "i");

describe("starter", () => {
  it("names only paths that exist", () => {
    for (const p of STARTER) expect(existsSync(join(root, p)), p).toBe(true);
  });

  it("keeps every step folder in the list, so none is forgotten", () => {
    const steps = readdirSync(join(root, "steps"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `steps/${d.name}`);
    expect(steps.sort()).toEqual(STARTER.filter((p) => p.startsWith("steps/") && !p.endsWith(".ts")).sort());
  });

  it("keeps the build tool out of the steps: verify/eval.ts alone carries the commands", () => {
    for (const file of stepFiles) expect(readFileSync(file, "utf8"), file).not.toMatch(/gradle/i);
  });

  // The starter's own files only: in a project, .sous/ also holds a module adapter under trackers/, worktrees and run records.
  it("lists no trackers/ path, and no file it ships names a tracker's prose file: a session reaches the tracker through sous issue", () => {
    expect(STARTER.filter((p) => p.startsWith("trackers"))).toEqual([]);
    for (const file of starterFiles) for (const pattern of RETIRED) expect(readFileSync(file, "utf8"), file).not.toMatch(pattern);
  });

  it("names this repository nowhere", () => {
    for (const file of starterFiles) expect(readFileSync(file, "utf8"), file).not.toMatch(REPO_NAMES);
  });

  it("has the base branch in sous.yaml only: the flows and every step module read it as ctx.baseBranch", () => {
    for (const file of [...stepFiles, CHECKS_FILE].filter((f) => /\.(ts|yaml)$/.test(f))) expect(readFileSync(file, "utf8"), file).not.toMatch(/["'`]main["'`]/);
    // Built from parts so this file does not match itself: the removed verify constant.
    const removed = ["BASE", "BRANCH"].join("_");
    for (const file of starterFiles) expect(readFileSync(file, "utf8"), file).not.toContain(removed);
    for (const name of ["task", "feature"]) {
      const yaml = readFileSync(join(root, "flows", `${name}.yaml`), "utf8").split("\n").filter((line) => !line.trimStart().startsWith("#"));
      expect(yaml.filter((line) => /\bmain\b/.test(line)), name).toEqual([]);
    }
  });
});

describe("ctx.skillsDir is gone", () => {
  /** Every file init copies into a project, tests and installed packages aside. */
  const shipped = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return ["node_modules", "test"].includes(e.name) && dir === root ? [] : shipped(path);
      return [path];
    });

  it("no shipped file tells an author to use {{ctx.skillsDir}}, which sous validate refuses", () => {
    for (const file of shipped(root)) expect(readFileSync(file, "utf8"), file).not.toContain("ctx.skillsDir");
  });
});
