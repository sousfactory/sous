import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { Exec, ExecResult } from "../../src/adapters/exec.js";
import { bundledStartersDir, defaultStarterDir, packageSkillsDir, engineLine, GITIGNORE, initCommand, parseInitArgs, setupChecklist, trackerBlock } from "../../src/commands/init.js";
import { loadSettings } from "../../src/config/settings.js";
import { homeRunCommand, type RunChild } from "../../src/commands/homerun.js";
import { runEngineRefusal } from "../../src/commands/run.js";
import { validateCommand } from "../../src/commands/validate.js";
import { createWatcher, watchReposOf, type Spawn } from "../../src/commands/watch.js";
import { validateProject } from "../../src/config/validate.js";
import { fakeTracker, issue } from "../fakes/tracker.js";
import { fixture, io } from "../helpers.js";

/** The running engine's CLI, as the home repository's commands are handed it. */
const ENGINE = ["/usr/bin/node", "/engine/cli.js"];

const ok: ExecResult = { code: 0, stdout: "", stderr: "" };

/** What `sous validate` and the engine check of `sous run` say about the project at `root`, on the engine init ran with. */
const checked = async (root: string): Promise<{ validate: number; err: string[]; refusal: string | undefined }> => {
  const { deps, err } = io();
  const validate = await validateCommand([], { root, engineVersion: "0.9.0", ...deps });
  return { validate, err, refusal: runEngineRefusal(root, join(root, ".."), "0.9.0") };
};

/** A user-invoked skill's `SKILL.md`, as upstream writes it. */
const FLAGGED = "---\nname: implement\ndescription: Implement it.\ndisable-model-invocation: true\n---\n\nUse /tdd.\n";
const OPENAI_YAML = "interface:\n  display_name: Implement\npolicy:\n  allow_implicit_invocation: false\n";
const PLAN = "---\nname: sous-plan\ndisable-model-invocation: true\n---\n# plan\n";

/**
 * A starter with the fixture project's flows and steps (one claude and one
 * codex agent), skills listed in `skills/INSTALL` and one left out, and
 * leftovers a copy must skip. It lists `sous-run` without a folder of that
 * name, so init takes the package's (`packageSkillsOf`).
 */
const starterOf = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "sous-starter-"));
  await cp(fixture("project"), dir, { recursive: true });
  const files: [string, string][] = [
    ["sous-plan/SKILL.md", PLAN],
    ["implement/SKILL.md", FLAGGED],
    ["implement/agents/openai.yaml", OPENAI_YAML],
    ["tdd/SKILL.md", "# tdd\n"],
    ["tdd/tests.md", "# tests\n"],
    ["retro/SKILL.md", "# not listed\n"],
  ];
  for (const [file, text] of files) {
    await mkdir(dirname(join(dir, "skills", file)), { recursive: true });
    await writeFile(join(dir, "skills", file), text, "utf8");
  }
  await writeFile(join(dir, "skills", "INSTALL"), "# what init installs\nimplement model-invocable\n\ntdd\nsous-plan\nsous-run\n", "utf8");
  // As the real starter's: its steps are ES modules.
  await writeFile(join(dir, "package.json"), '{ "name": "starter", "type": "module" }\n', "utf8");
  await writeFile(join(dir, "sous"), "#!/usr/bin/env bash\nexec npx sous \"$@\"\n", "utf8");
  for (const leftover of ["node_modules/x", "logs/1", "runs/1"]) {
    await mkdir(join(dir, leftover), { recursive: true });
    await writeFile(join(dir, leftover, "junk"), "", "utf8");
  }
  return dir;
};

/** A package skills folder holding `sous-run`, as the engine ships it. */
const packageSkillsOf = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "sous-package-skills-"));
  await mkdir(join(dir, "sous-run"), { recursive: true });
  await writeFile(join(dir, "sous-run", "SKILL.md"), "# run\n", "utf8");
  return dir;
};

/** A checkout whose origin is `origin` (none when `null`); records every command but `git remote`. */
const setup = async (origin: string | null = "git@github.com:acme/web.git") => {
  const repoRoot = await mkdtemp(join(tmpdir(), "sous-repo-"));
  const calls: { command: string; args: string[]; cwd?: string }[] = [];
  const exec: Exec = async (command, args, options) => {
    if (command === "git" && args[0] === "remote") return origin === null ? { code: 2, stdout: "", stderr: "error: No such remote 'origin'" } : { ...ok, stdout: `${origin}\n` };
    calls.push({ command, args: [...args], ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}) });
    return ok;
  };
  const lines = io();
  const packageSkills = await packageSkillsOf();
  return { repoRoot, calls, exec, packageSkills, ...lines, deps: { repoRoot, exec, engineVersion: "0.9.0", packageSkills, ...lines.deps } };
};

describe("parseInitArgs", () => {
  it("takes --starter <name|dir>, --force, --no-install and one path, nothing else", () => {
    expect(parseInitArgs([])).toEqual({ force: false, install: true });
    expect(parseInitArgs(["--starter", "/s", "--force"])).toEqual({ starter: "/s", force: true, install: true });
    expect(parseInitArgs(["--no-install", "../api"])).toEqual({ force: false, install: false, path: "../api" });
    expect(parseInitArgs(["../api", "../web"])).toMatchObject({ error: expect.stringContaining("one path at most") });
    expect(parseInitArgs(["--starter"])).toMatchObject({ error: expect.stringContaining("--starter needs a bundled starter's name or a folder") });
    expect(parseInitArgs(["--starter", "--force"])).toMatchObject({ error: expect.stringContaining("--starter needs a bundled starter's name or a folder") });
    expect(parseInitArgs(["-x"])).toMatchObject({ error: expect.stringContaining("unknown option -x") });
  });

  it("looks for the bundled starters next to the package, the default among them", () => {
    expect(bundledStartersDir()).toMatch(/packages\/core\/starter$/);
    expect(packageSkillsDir()).toMatch(/packages\/core\/skills$/);
    expect(defaultStarterDir()).toMatch(/packages\/core\/starter\/default$/);
  });
});

describe("setupChecklist", () => {
  it("names the four files to adapt and the checks to run", () => {
    const lines = setupChecklist(".sous");
    expect(lines).toHaveLength(6);
    expect(lines[0]).toBe("init: still to do by hand:");
    expect(lines[1]).toContain(".sous/steps/verify/eval.ts: fill CHECKS (until then every verify passes with a WARN in the log)");
    expect(lines[1]).not.toContain("BASE_BRANCH");
    expect(lines[2]).toContain(".sous/sous.yaml: tracker, baseBranch, branch template, lifecycle");
    expect(lines[2]).toContain("engine: names the engines these definitions run on");
    expect(lines[3]).toContain(".sous/flows/*.yaml: agent models and allowedLabels");
    expect(lines[3]).toContain("type:task, type:bug, type:feature");
    expect(lines[4]).toContain(".sous/prompts/plan.md: follow its ADAPT notes");
    expect(lines[4]).toContain("it speaks to the tracker through sous issue");
    expect(lines[4]).not.toMatch(/trackers\/|\bsheet/);
    expect(lines[5]).toContain("cd .sous && ./sous validate && npx vitest run");
    expect(lines[5]).toContain("./sous run <issue> --flow bench");
  });

  it("leaves out the items whose files the project lacks, numbering the rest", () => {
    const lines = setupChecklist(".sous", undefined, (file) => !["steps/verify/eval.ts", "prompts/plan.md"].includes(file));
    expect(lines).toHaveLength(4);
    expect(lines.join("\n")).not.toContain("eval.ts");
    expect(lines.join("\n")).not.toContain("plan.md");
    expect(lines[1]).toMatch(/^  1\. \.sous\/sous\.yaml: tracker/);
    expect(lines[2]).toMatch(/^  2\. \.sous\/flows\/\*\.yaml/);
    expect(lines[3]).toMatch(/^  3\. cd \.sous && \.\/sous validate/);
  });
});


/** `files` relative to `dir`, sorted, `/`-separated. */
const tree = async (dir: string): Promise<string[]> => {
  const { readdir } = await import("node:fs/promises");
  return (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name))).sort();
};

/** `starter` with its codex agent replaced by a claude one, so every agent of its flows is claude. */
const claudeOnly = async (starter: string): Promise<string> => {
  const flow = join(starter, "flows", "good.yaml");
  await writeFile(flow, (await readFile(flow, "utf8")).replace("{ kind: codex, model: gpt-5.5 }", "{ kind: claude, model: claude-opus-5-5 }"), "utf8");
  return starter;
};

describe("initCommand: the skills of skills/INSTALL", () => {
  it("installs exactly the listed folders, side files included, into .claude/skills/ when every agent is claude", async () => {
    const starter = await claudeOnly(await starterOf());
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    const skills = join(s.repoRoot, ".claude", "skills");
    expect(await tree(skills)).toEqual(["implement/SKILL.md", "implement/agents/openai.yaml", "sous-plan/SKILL.md", "sous-run/SKILL.md", "tdd/SKILL.md", "tdd/tests.md"]);
    expect(existsSync(join(s.repoRoot, ".agents")), "no .agents/ without a codex agent").toBe(false);
    expect(s.out).toContain(`init: installed implement, tdd, sous-plan, sous-run in ${skills}`);
  });

  it("drops the two flag lines of a model-invocable entry and copies everything else byte for byte; a bare entry keeps its flag", async () => {
    const starter = await claudeOnly(await starterOf());
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    const skills = join(s.repoRoot, ".claude", "skills");
    expect(await readFile(join(skills, "implement", "SKILL.md"), "utf8")).toBe("---\nname: implement\ndescription: Implement it.\n---\n\nUse /tdd.\n");
    expect(await readFile(join(skills, "implement", "agents", "openai.yaml"), "utf8")).toBe("interface:\n  display_name: Implement\npolicy:\n");
    expect(await readFile(join(skills, "sous-plan", "SKILL.md"), "utf8")).toBe(PLAN);
    expect(await readFile(join(skills, "tdd", "tests.md"), "utf8")).toBe("# tests\n");
    // The project's own copy stays verbatim.
    expect(await readFile(join(s.repoRoot, ".sous", "skills", "implement", "SKILL.md"), "utf8")).toBe(FLAGGED);
  });

  it("installs into .agents/skills/ as well when a flow names a codex agent", async () => {
    const starter = await starterOf();
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    expect(await tree(join(s.repoRoot, ".agents", "skills"))).toEqual(await tree(join(s.repoRoot, ".claude", "skills")));
    expect(await readFile(join(s.repoRoot, ".agents", "skills", "implement", "agents", "openai.yaml"), "utf8")).not.toContain("allow_implicit_invocation");
  });

  it("installs into .agents/skills/ when a flow names an opencode agent", async () => {
    const starter = await claudeOnly(await starterOf());
    const flow = join(starter, "flows", "good.yaml");
    await writeFile(flow, (await readFile(flow, "utf8")).replace("{ kind: claude, model: claude-opus-5-5 }", "{ kind: opencode, model: anthropic/claude-sonnet-4-5 }"), "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    expect(await tree(join(s.repoRoot, ".agents", "skills"))).toEqual(["implement/SKILL.md", "implement/agents/openai.yaml", "sous-plan/SKILL.md", "sous-run/SKILL.md", "tdd/SKILL.md", "tdd/tests.md"]);
  });

  it("installs into .agents/skills/ when a flow names a copilot agent", async () => {
    const starter = await claudeOnly(await starterOf());
    const flow = join(starter, "flows", "good.yaml");
    await writeFile(flow, (await readFile(flow, "utf8")).replace("{ kind: claude, model: claude-opus-5-5 }", "{ kind: copilot, model: claude-sonnet-4.5 }"), "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    expect(await tree(join(s.repoRoot, ".agents", "skills"))).toEqual(["implement/SKILL.md", "implement/agents/openai.yaml", "sous-plan/SKILL.md", "sous-run/SKILL.md", "tdd/SKILL.md", "tdd/tests.md"]);
  });

  it("installs for claude when the starter has no flows", async () => {
    const starter = await starterOf();
    const { rm } = await import("node:fs/promises");
    await rm(join(starter, "flows"), { recursive: true });
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    expect(existsSync(join(s.repoRoot, ".claude", "skills", "tdd", "SKILL.md"))).toBe(true);
    expect(existsSync(join(s.repoRoot, ".agents"))).toBe(false);
  });

  it("--no-install <path> installs into <path>'s folders and nothing into the repository it ran in", async () => {
    const starter = await starterOf();
    const s = await setup();
    const api = await mkdtemp(join(tmpdir(), "sous-api-"));
    expect(await initCommand(["--no-install", "--starter", starter, api], s.deps)).toBe(0);
    expect(existsSync(join(api, ".claude", "skills", "implement", "SKILL.md"))).toBe(true);
    expect(existsSync(join(api, ".agents", "skills", "implement", "SKILL.md"))).toBe(true);
    expect(await tree(s.repoRoot)).toEqual([]);
  });

  it("refuses an entry naming a folder absent from skills/, quoting the line, before anything is written", async () => {
    const starter = await starterOf();
    await writeFile(join(starter, "skills", "INSTALL"), "tdd\nretrospective model-invocable\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(2);
    expect(s.err).toEqual([`sous init: ${join(starter, "skills", "INSTALL")}:2: "retrospective model-invocable" names no folder of ${join(starter, "skills")} or ${s.packageSkills}`]);
    expect(await tree(s.repoRoot)).toEqual([]);
  });

  it("installs the package's copy of an entry the starter has no folder for, and copies no skill of the package into .sous/", async () => {
    const starter = await claudeOnly(await starterOf());
    const s = await setup();
    await writeFile(join(s.packageSkills, "sous-run", "notes.md"), "# notes\n", "utf8");
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    expect(await tree(join(s.repoRoot, ".claude", "skills", "sous-run"))).toEqual(["SKILL.md", "notes.md"]);
    expect(await readFile(join(s.repoRoot, ".claude", "skills", "sous-run", "SKILL.md"), "utf8")).toBe("# run\n");
    expect(existsSync(join(s.repoRoot, ".sous", "skills", "sous-run"))).toBe(false);
  });

  it("installs the starter's folder over the package's skill of the same name", async () => {
    const starter = await claudeOnly(await starterOf());
    await mkdir(join(starter, "skills", "sous-run"), { recursive: true });
    await writeFile(join(starter, "skills", "sous-run", "SKILL.md"), "# our run\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    expect(await tree(join(s.repoRoot, ".claude", "skills", "sous-run"))).toEqual(["SKILL.md"]);
    expect(await readFile(join(s.repoRoot, ".claude", "skills", "sous-run", "SKILL.md"), "utf8")).toBe("# our run\n");
  });

  it("refuses a package skill the repository already has, as any listed skill; --force replaces it", async () => {
    const starter = await claudeOnly(await starterOf());
    const s = await setup();
    const own = join(s.repoRoot, ".claude", "skills", "sous-run");
    await mkdir(own, { recursive: true });
    await writeFile(join(own, "SKILL.md"), "# our own run\n", "utf8");
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(1);
    expect(s.err).toEqual([`sous init: ${own} exists; pass --force to replace it with the listed skill`]);
    expect(await initCommand(["--no-install", "--force", "--starter", starter], s.deps)).toBe(0);
    expect(await readFile(join(own, "SKILL.md"), "utf8")).toBe("# run\n");
  });

  it("refuses a skill folder the repository already has, naming it, before anything is written; --force replaces it whole", async () => {
    const starter = await claudeOnly(await starterOf());
    const s = await setup();
    const own = join(s.repoRoot, ".claude", "skills", "tdd");
    await mkdir(own, { recursive: true });
    await writeFile(join(own, "SKILL.md"), "# our own tdd\n", "utf8");
    await writeFile(join(own, "extra.md"), "# ours\n", "utf8");
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(1);
    expect(s.err).toEqual([`sous init: ${own} exists; pass --force to replace it with the listed skill`]);
    expect(await tree(s.repoRoot)).toEqual([".claude/skills/tdd/SKILL.md", ".claude/skills/tdd/extra.md"]);

    expect(await initCommand(["--no-install", "--force", "--starter", starter], s.deps)).toBe(0);
    expect(await tree(own)).toEqual(["SKILL.md", "tests.md"]);
    expect(await readFile(join(own, "SKILL.md"), "utf8")).toBe("# tdd\n");
  });

  it("refuses a line that is not <name> or <name> model-invocable", async () => {
    const starter = await starterOf();
    await writeFile(join(starter, "skills", "INSTALL"), "tdd invocable\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(2);
    expect(s.err[0]).toContain(`:1: "tdd invocable" is not <name> or <name> model-invocable`);
    expect(await tree(s.repoRoot)).toEqual([]);
  });
});

describe("initCommand", () => {
  it("copies the starter into .sous/ without its leftovers, writes the gitignore, installs, places the skill and prints the checklist; the result validates", async () => {
    const starter = await starterOf();
    const s = await setup();
    expect(await initCommand(["--starter", starter], s.deps)).toBe(0);

    const root = join(s.repoRoot, ".sous");
    expect(await readFile(join(root, "sous.yaml"), "utf8")).toBe((await readFile(join(starter, "sous.yaml"), "utf8")).replace('engine: ">=0.1.0"', engineLine("0.9.0")));
    expect(existsSync(join(root, "flows", "good.yaml"))).toBe(true);
    expect(existsSync(join(root, "steps", "build", "step.yaml"))).toBe(true);
    for (const skipped of ["node_modules", "logs", "runs"]) expect(existsSync(join(root, skipped)), `${skipped} not copied`).toBe(false);
    expect(await readFile(join(root, ".gitignore"), "utf8")).toBe(GITIGNORE);
    expect(existsSync(join(root, "sous")), "the wrapper").toBe(true);
    expect(s.calls).toEqual([{ command: "npm", args: ["install"], cwd: root }]);
    expect(await readFile(join(s.repoRoot, ".claude", "skills", "sous-plan", "SKILL.md"), "utf8")).toBe(PLAN);
    expect(await readFile(join(s.repoRoot, ".claude", "skills", "sous-run", "SKILL.md"), "utf8")).toBe("# run\n");
    expect(s.out).toContain(`init: installed implement, tdd, sous-plan, sous-run in ${join(s.repoRoot, ".claude", "skills")} and ${join(s.repoRoot, ".agents", "skills")}`);
    expect(s.out.slice(-4)).toEqual(setupChecklist(".sous", undefined, () => false));
    expect(validateProject(root).errors).toEqual([]);
    expect(await checked(root)).toEqual({ validate: 0, err: [], refusal: undefined });
  });

  it("--no-install writes the definitions and engine: but no wrapper, installs nothing, and says what package.json is for", async () => {
    const starter = await starterOf();
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);

    const root = join(s.repoRoot, ".sous");
    for (const kept of ["flows", "steps", "package.json", ".gitignore", join("skills", "tdd", "SKILL.md")]) expect(existsSync(join(root, kept)), kept).toBe(true);
    expect(await readFile(join(root, "sous.yaml"), "utf8")).toContain(engineLine("0.9.0"));
    expect(await readFile(join(root, ".gitignore"), "utf8")).toContain("node_modules/");
    expect(existsSync(join(root, "sous")), "no wrapper").toBe(false);
    expect(existsSync(join(root, "node_modules")), "no node_modules").toBe(false);
    expect(s.calls).toEqual([]);
    const checklist = s.out.join("\n");
    expect(checklist).toContain(".sous/package.json: serves the editor and the project's tests");
    expect(checklist).not.toContain("./sous");
    expect(checklist).not.toContain("repos:");
    expect(validateProject(root).errors).toEqual([]);
    expect(await checked(root)).toEqual({ validate: 0, err: [], refusal: undefined });
  });

  it("--no-install <path> initialises that repository and names the repos: entry to add here", async () => {
    const starter = await starterOf();
    const s = await setup();
    const api = await mkdtemp(join(tmpdir(), "sous-api-"));
    expect(await initCommand(["--no-install", "--starter", starter, api], s.deps)).toBe(0);

    expect(existsSync(join(api, ".sous", "flows", "good.yaml"))).toBe(true);
    expect(existsSync(join(api, ".sous", "sous"))).toBe(false);
    expect(existsSync(join(s.repoRoot, ".sous"))).toBe(false);
    const name = basename(api);
    expect(s.out).toContain(`  add to .sous/sous.yaml here, the home repository: repos: { ${name}: ${relative(s.repoRoot, api)} }`);
    expect(s.out.join("\n")).toContain(`sous run ${name}#<issue> --flow bench`);
  });

  it("a repository initialised with --no-install is run by the home repository's engine, from sous watch and from sous run there", async () => {
    const starter = await starterOf();
    await writeFile(join(starter, "sous.yaml"), "tracker: { type: local, dir: issues, shared: false, labels: sous }\n", "utf8");
    await writeFile(join(starter, "flows", "task.yaml"), `allowedLabels: [type:task]\n${await readFile(join(starter, "flows", "good.yaml"), "utf8")}`, "utf8");
    const dir = await mkdtemp(join(tmpdir(), "sous-served-"));
    const home = join(dir, "home", ".sous");
    await mkdir(home, { recursive: true });
    await writeFile(join(home, "sous.yaml"), "repos: { api: ../api }\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", starter, "../api"], { ...s.deps, repoRoot: join(dir, "home"), cwd: join(dir, "home") })).toBe(0);
    const api = { repoRoot: join(dir, "api"), root: join(dir, "api", ".sous") };

    const tracker = fakeTracker({ issues: [issue({ id: "7", labels: ["type:task", "repo:api", "sous:ready"] })] });
    const built = await watchReposOf(home, undefined, "0.9.0");
    expect(built.unrunnable).toEqual([]);
    const children: { command: string; args: string[]; cwd: string; env?: Record<string, string> }[] = [];
    const spawn: Spawn = (command, args, { cwd, env }) => {
      children.push({ command, args: [...args], cwd, ...(env !== undefined ? { env } : {}) });
      return { pid: 1000, exited: new Promise(() => undefined), kill: () => undefined };
    };
    const watcher = createWatcher({ root: home, ...built, repos: built.repos.map((r) => ({ ...r, tracker })), engine: ENGINE, spawn, engineVersion: "0.9.0", isAlive: () => false, out: () => undefined, err: () => undefined });
    await watcher.pass();

    const ran: { command: string; args: string[]; cwd: string; env: Record<string, string> }[] = [];
    const runChild: RunChild = async (command, args, { cwd, env }) => (ran.push({ command, args: [...args], cwd, env }), 0);
    const homeRun = { root: home, lookup: async () => ({ ...built, repos: built.repos.map((r) => ({ ...r, tracker })) }), engine: ENGINE, engineVersion: "0.9.0", runChild, runHere: async () => 1, out: () => undefined, err: () => undefined };
    expect(await homeRunCommand(["7", "--flow", "task"], homeRun)).toBe(0);

    const started = { command: "/usr/bin/node", args: ["/engine/cli.js", "run", "7", "--flow", "task"], cwd: api.repoRoot, env: { SOUS_ROOT: api.root } };
    expect(children).toEqual([started]);
    expect(ran).toEqual([started]);
  });

  it("refuses a non-empty .sous/ unless --force, and names a missing starter", async () => {
    const starter = await starterOf();
    const s = await setup();
    await mkdir(join(s.repoRoot, ".sous"), { recursive: true });
    await writeFile(join(s.repoRoot, ".sous", "keep.txt"), "x", "utf8");
    expect(await initCommand(["--starter", starter], s.deps)).toBe(1);
    expect(s.err[0]).toMatch(/\.sous is not empty; pass --force/);
    expect(s.calls).toEqual([]);
    expect(await initCommand(["--starter", starter, "--force"], s.deps)).toBe(0);
    expect(existsSync(join(s.repoRoot, ".sous", "keep.txt"))).toBe(true);
    expect(existsSync(join(s.repoRoot, ".sous", "sous.yaml"))).toBe(true);

    const fresh = await setup();
    expect(await initCommand([], { ...fresh.deps, starters: join(fresh.repoRoot, "nowhere") })).toBe(2);
    expect(fresh.err[0]).toMatch(/sous init: no starter at .*nowhere\/default; pass --starter <name\|dir>/);
  });

  it("writes engine: as a caret on the exact version of the engine that ran it, whatever the starter's sous.yaml holds", async () => {
    expect(engineLine("0.9.0")).toMatch(/^engine: \^0\.9\.0 +# /);
    const commented = await mkdtemp(join(tmpdir(), "sous-commented-"));
    await writeFile(join(commented, "sous.yaml"), "# settings\n\nbaseBranch: main\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--starter", commented], { ...s.deps, engineVersion: "1.2.3-rc.1" })).toBe(0);
    expect(await readFile(join(s.repoRoot, ".sous", "sous.yaml"), "utf8")).toBe(`# settings\n\n${engineLine("1.2.3-rc.1")}\nbaseBranch: main\n${trackerBlock("acme/web")}`);
    expect(engineLine("1.2.3-rc.1")).toMatch(/^engine: \^1\.2\.3-rc\.1 +# /);

    const none = await mkdtemp(join(tmpdir(), "sous-none-"));
    const t = await setup();
    expect(await initCommand(["--starter", none], t.deps)).toBe(0);
    expect(await readFile(join(t.repoRoot, ".sous", "sous.yaml"), "utf8")).toBe(`${engineLine("0.9.0")}\n${trackerBlock("acme/web")}`);
  });

  it("writes the tracker block in full, with the repo of the checkout's origin, shared: false and labels: sous", async () => {
    const starter = await mkdtemp(join(tmpdir(), "sous-blockless-"));
    await writeFile(join(starter, "sous.yaml"), "baseBranch: main\n", "utf8");
    for (const origin of ["git@github.com:acme/web.git", "https://github.com/acme/web", "https://github.com/acme/web.git/"]) {
      const s = await setup(origin);
      expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
      expect(loadSettings(join(s.repoRoot, ".sous", "sous.yaml")).tracker).toEqual({ type: "github", repo: "acme/web", shared: false, labels: "sous" });
    }
  });

  it("fills the owner/name placeholder of a starter's block from the origin, and leaves a block naming another location alone", async () => {
    const placeholder = await mkdtemp(join(tmpdir(), "sous-placeholder-"));
    await writeFile(join(placeholder, "sous.yaml"), "tracker:\n  type: github  # where\n  repo: owner/name  # the repo\n  shared: false\n  labels: sous\nbaseBranch: main\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", placeholder], s.deps)).toBe(0);
    expect(await readFile(join(s.repoRoot, ".sous", "sous.yaml"), "utf8")).toContain("  repo: acme/web  # the repo\n");

    const local = await mkdtemp(join(tmpdir(), "sous-local-"));
    await writeFile(join(local, "sous.yaml"), "tracker: { type: local, dir: issues, shared: true, labels: work }\n", "utf8");
    const t = await setup();
    expect(await initCommand(["--no-install", "--starter", local], t.deps)).toBe(0);
    expect(loadSettings(join(t.repoRoot, ".sous", "sous.yaml")).tracker).toEqual({ type: "local", dir: "issues", shared: true, labels: "work" });
  });

  it("without an origin writes the owner/name placeholder, says so, and validate names it", async () => {
    const starter = await mkdtemp(join(tmpdir(), "sous-blockless-"));
    await writeFile(join(starter, "sous.yaml"), "baseBranch: main\n", "utf8");
    const s = await setup(null);
    expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
    const root = join(s.repoRoot, ".sous");
    expect(await readFile(join(root, "sous.yaml"), "utf8")).toContain(trackerBlock("owner/name"));
    expect(s.out).toContain(`init: the checkout has no github.com origin; set tracker.repo in ${join(".sous", "sous.yaml")} to the owner/name of the repository the issues live in`);
    const { err } = await checked(root);
    expect(err.join("\n")).toContain("tracker.repo is required for github: the owner/name of the repository the issues live in, not the owner/name placeholder");
  });

  it("writes the placeholder and warns for an origin that is not a github.com owner/name", async () => {
    const starter = await mkdtemp(join(tmpdir(), "sous-blockless-"));
    await writeFile(join(starter, "sous.yaml"), "baseBranch: main\n", "utf8");
    for (const origin of ["git@gitlab.com:acme/web.git", "https://github.com/acme/team/web.git"]) {
      const s = await setup(origin);
      expect(await initCommand(["--no-install", "--starter", starter], s.deps)).toBe(0);
      expect(await readFile(join(s.repoRoot, ".sous", "sous.yaml"), "utf8")).toContain(trackerBlock("owner/name"));
      expect(s.out.join("\n")).toContain(`set tracker.repo in ${join(".sous", "sous.yaml")} to the owner/name of the repository the issues live in`);
    }
  });

  it("warns only when the written repo: is the placeholder, not for owner/name in a comment", async () => {
    const commented = await mkdtemp(join(tmpdir(), "sous-commented-"));
    await writeFile(join(commented, "sous.yaml"), "# repo: owner/name of the repository\ntracker: { type: local, dir: issues, shared: false, labels: sous }\n", "utf8");
    for (const origin of [null, "git@github.com:acme/web.git"]) {
      const s = await setup(origin);
      expect(await initCommand(["--no-install", "--starter", commented], s.deps)).toBe(0);
      expect(s.out.join("\n")).not.toContain("set tracker.repo");
    }
  });

  it("refuses a starter whose sous.yaml has an old tracker key, naming the line, and writes nothing", async () => {
    const old = await mkdtemp(join(tmpdir(), "sous-old-"));
    await writeFile(join(old, "sous.yaml"), "baseBranch: main\ntracker: beads\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", old], s.deps)).toBe(2);
    expect(s.err).toEqual([`sous init: ${join(old, "sous.yaml")}:2: tracker is now a block: tracker: { type: beads, shared: false, labels: sous }`]);
    expect(existsSync(join(s.repoRoot, ".sous"))).toBe(false);
  });

  it("installs no skill when the starter has no skills/INSTALL, says so in one line, and reports a failed install", async () => {
    const bare = await mkdtemp(join(tmpdir(), "sous-bare-"));
    await writeFile(join(bare, "sous.yaml"), "", "utf8");
    await mkdir(join(bare, "skills", "tdd"), { recursive: true });
    await writeFile(join(bare, "skills", "tdd", "SKILL.md"), "# tdd\n", "utf8");
    const s = await setup();
    expect(await initCommand(["--starter", bare], s.deps)).toBe(0);
    expect(existsSync(join(s.repoRoot, ".claude"))).toBe(false);
    expect(s.out.filter((l) => l.includes("skills/INSTALL"))).toEqual([`init: no skills/INSTALL in the starter; installed no skill`]);

    const failing = await setup();
    const exec: Exec = async () => ({ code: 1, stdout: "", stderr: "npm ERR! boom" });
    expect(await initCommand(["--starter", bare], { ...failing.deps, exec })).toBe(1);
    expect(failing.err[0]).toMatch(/npm install failed in .*\.sous \(exit 1\); the project is in place.*\nnpm ERR! boom/);
    // The files are there, so the checklist still applies.
    expect(failing.out.slice(-4)).toEqual(setupChecklist(".sous", undefined, () => false));
  });
});

describe("initCommand: --starter <name|dir>", () => {
  /** A folder of bundled starters: `default` and `minimal`, each the test starter with a marker file; the default has the files its checklist names. */
  const startersOf = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), "sous-starters-"));
    for (const name of ["default", "minimal"]) {
      await cp(await starterOf(), join(dir, name), { recursive: true });
      await writeFile(join(dir, name, "WHICH"), name, "utf8");
    }
    await mkdir(join(dir, "default", "prompts"), { recursive: true });
    await writeFile(join(dir, "default", "prompts", "plan.md"), "# plan\n", "utf8");
    await mkdir(join(dir, "default", "steps", "verify"), { recursive: true });
    await writeFile(join(dir, "default", "steps", "verify", "eval.ts"), "export const CHECKS = [];\n", "utf8");
    return dir;
  };

  it("copies the bundled default without the flag, and the bundled starter a bare name names", async () => {
    const starters = await startersOf();
    const plain = await setup();
    expect(await initCommand(["--no-install"], { ...plain.deps, starters })).toBe(0);
    expect(await readFile(join(plain.repoRoot, ".sous", "WHICH"), "utf8")).toBe("default");

    for (const name of ["default", "minimal"]) {
      const s = await setup();
      expect(await initCommand(["--no-install", "--starter", name], { ...s.deps, starters })).toBe(0);
      expect(await readFile(join(s.repoRoot, ".sous", "WHICH"), "utf8")).toBe(name);
      expect(s.out).toContain(`init: copied ${join(starters, name)} to ${join(s.repoRoot, ".sous")}`);
    }
  });

  it("copies a folder given as a path, relative ones included", async () => {
    const starters = await startersOf();
    const own = await starterOf();
    await writeFile(join(own, "WHICH"), "own", "utf8");
    const s = await setup();
    expect(await initCommand(["--no-install", "--starter", own], { ...s.deps, starters })).toBe(0);
    expect(await readFile(join(s.repoRoot, ".sous", "WHICH"), "utf8")).toBe("own");

    const t = await setup();
    expect(await initCommand(["--no-install", "--starter", `./${relative(process.cwd(), own)}`], { ...t.deps, starters })).toBe(0);
    expect(await readFile(join(t.repoRoot, ".sous", "WHICH"), "utf8")).toBe("own");
  });

  it("refuses a bare name that is no bundled starter, naming the bundled ones, and writes nothing", async () => {
    const starters = await startersOf();
    const s = await setup();
    expect(await initCommand(["--starter", "minimall"], { ...s.deps, starters })).toBe(2);
    expect(s.err).toEqual(["sous init: no bundled starter minimall; pick one of default, minimal, or pass a folder as --starter <dir>"]);
    expect(existsSync(join(s.repoRoot, ".sous"))).toBe(false);
    expect(s.calls).toEqual([]);
  });

  it("prints the checklist without the items whose files the copied starter lacks", async () => {
    const starters = await startersOf();
    const full = await setup();
    expect(await initCommand([], { ...full.deps, starters })).toBe(0);
    expect(full.out.slice(-6)).toEqual(setupChecklist(".sous"));

    const s = await setup();
    expect(await initCommand(["--starter", "minimal"], { ...s.deps, starters })).toBe(0);
    const absent = (file: string): boolean => !existsSync(join(s.repoRoot, ".sous", file));
    expect(absent("prompts/plan.md") && absent("steps/verify/eval.ts")).toBe(true);
    expect(s.out.slice(-4)).toEqual(setupChecklist(".sous", undefined, () => false));
  });
});
