/**
 * Skill pins. The `sous-run` skill ships in the engine package, which pins
 * its text; the starter lists it in `skills/INSTALL` and carries no copy,
 * so `sous init` installs the package's.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = dirname(root);

/** The package's skills folder: the installed engine's, beside the project. */
const packageSkills = join(root, "node_modules", "sous-factory", "skills");
const installedRun = join(repoRoot, ".claude", "skills", "sous-run", "SKILL.md");

describe("the /sous-run skill", () => {
  it("is the engine's: the starter carries no copy, the package does", () => {
    expect(existsSync(join(root, "skills", "sous-run"))).toBe(false);
    expect(existsSync(join(packageSkills, "sous-run", "SKILL.md"))).toBe(true);
  });

  // Absent until `sous init` installed it; the starter's own checkout has none.
  it.skipIf(!existsSync(installedRun))("the installed skill is the package's, unchanged", () => {
    expect(readFileSync(installedRun, "utf8")).toBe(readFileSync(join(packageSkills, "sous-run", "SKILL.md"), "utf8"));
  });
});

describe("skills/INSTALL, the list sous init installs", () => {
  const skillsDir = join(root, "skills");
  const entries = readFileSync(join(skillsDir, "INSTALL"), "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line !== "");
  const names = entries.map((entry) => entry.split(/\s+/)[0] ?? "");

  it("lists the eleven skills, the four the runs call marked model-invocable", () => {
    expect(entries).toEqual([
      "grill-with-docs model-invocable",
      "to-spec model-invocable",
      "to-tickets model-invocable",
      "implement model-invocable",
      "grilling",
      "domain-modeling",
      "tdd",
      "codebase-design",
      "code-review",
      "sous-plan",
      "sous-run",
    ]);
  });

  it("names only folders with a SKILL.md, here or in the package for sous-run, and every such folder is listed", () => {
    for (const name of names) expect(existsSync(join(name === "sous-run" ? packageSkills : skillsDir, name, "SKILL.md")), `${name}/SKILL.md`).toBe(true);
    const vendored = readdirSync(skillsDir).filter((name) => existsSync(join(skillsDir, name, "SKILL.md")));
    expect(names.filter((name) => name !== "sous-run").sort()).toEqual(vendored.sort());
  });

  it("is explained in VENDORED.md, with the dropped-lines rule", () => {
    const vendored = readFileSync(join(skillsDir, "VENDORED.md"), "utf8").replace(/\s+/g, " ");
    expect(vendored).toContain("`INSTALL`");
    expect(vendored).toContain("`model-invocable`");
    expect(vendored).toContain("`disable-model-invocation:`");
    expect(vendored).toContain("`allow_implicit_invocation:`");
  });
});
