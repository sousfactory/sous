/**
 * Prompt pins. A step's inputs are exactly its prompt's placeholders, so the
 * flow decides only what varies per step; rules, spec path, skills folder and
 * test command reach the agent by convention, never as inputs.
 * `prompts/plan.md` is read only by a human-driven session, so nothing at run
 * time would notice it drifting from what the run phase expects; these
 * tests pin those parts.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadFlow, loadStep, type Step } from "sous-factory";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = dirname(root);

/** Every step folder the flows use, once each. */
const stepDirs = (flows: readonly string[]): string[] => [...new Set(flows.flatMap((name) => loadFlow(join(root, "flows", `${name}.yaml`), { stepsDir: join(root, "steps") }).steps.map((e) => e.step.dir)))].sort();

const LIFECYCLE_STEPS = ["close-work", "init", "merge", "next-work", "sync-resolve"];
// verify is not a flow step: its eval judges implement, fix and sync-resolve.
const WORK_STEPS = ["check-issue", "fix", "implement", "plan", "review"];

describe("step prompts", () => {
  it("the delivery flows use the five lifecycle steps and the five work steps; bench uses the two sample steps", () => {
    expect(stepDirs(["feature", "task"]).map((d) => d.replace(`${root}/`, ""))).toEqual([...LIFECYCLE_STEPS, ...WORK_STEPS].sort().map((n) => `steps/${n}`));
    expect(stepDirs(["bench"]).map((d) => d.replace(`${root}/`, ""))).toEqual(["steps/hello-world", "steps/tell-a-joke"]);
  });

  it.each(stepDirs(["bench", "feature", "task"]).map((dir) => [dir.replace(`${root}/`, ""), dir]))("%s: prompt placeholders equal the declared inputs", (_name, dir) => {
    const step: Step = loadStep(dir);
    // An input with prompt: false is read by prepare or eval, never by the prompt.
    const declared = Object.entries(step.inputs)
      .filter(([, input]) => input.prompt !== false)
      .map(([name]) => name)
      .sort();
    // {{prepared.*}} comes from the step's prepare, not from an input; validate checks it against prepare.output.
    const placeholders = [...step.placeholders].filter((p) => !p.startsWith("ctx.") && !p.startsWith("prepared.")).sort();
    if (step.run?.kind === "prompt") {
      expect(placeholders).toEqual(declared);
      expect(step.run.prompt).not.toMatch(/!`/);
    } else {
      expect(placeholders).toEqual([]);
    }
  });

  it.each(stepDirs(["bench", "feature", "task"]).map((dir) => [dir.replace(`${root}/`, ""), dir]))("%s: every input the prompt renders is required, since a placeholder without a value fails the render", (_name, dir) => {
    const step: Step = loadStep(dir);
    for (const p of step.placeholders) {
      if (p.startsWith("ctx.") || p.startsWith("prepared.")) continue;
      expect(step.inputs[p]?.required, `{{${p}}} is a required input`).toBe(true);
    }
  });

  it("verify is eval-only with no inputs: the checks are its own file's", () => {
    const verify = loadStep(join(root, "steps", "verify"));
    expect(verify.run).toBeUndefined();
    expect(verify.eval).toEqual({ kind: "module", module: join(root, "steps", "verify", "eval.ts") });
    expect(verify.inputs).toEqual({});
  });

  it("implement and fix are judged by the verify eval, not by the agent's word; review by its own eval", () => {
    const verifyEval = { kind: "module", module: join(root, "steps", "verify", "eval.ts") };
    for (const name of ["implement", "fix"]) {
      const step = loadStep(join(root, "steps", name));
      expect(step.eval, `${name} eval`).toEqual(verifyEval);
      expect(step.maxIterations).toBe(3);
      expect(step.loop).toBe(true);
    }
    const review = loadStep(join(root, "steps", "review"));
    expect(review.eval).toEqual({ kind: "module", module: join(root, "steps", "review", "eval.ts") });
    expect(review.maxIterations).toBe(2);
    expect(review.loop).toBe(false);
  });

  it("inputs are per-step decisions only: no rules, spec path, skills folder or check commands (convention over configuration)", () => {
    expect(Object.keys(loadStep(join(root, "steps", "implement")).inputs)).toEqual(["task", "divergence"]);
    expect(Object.keys(loadStep(join(root, "steps", "fix")).inputs)).toEqual(["input", "inputKind", "diffRange"]);
    expect(Object.keys(loadStep(join(root, "steps", "review")).inputs)).toEqual(["diffRange", "criteria"]);
    for (const dir of stepDirs(["feature", "task"])) {
      for (const banned of ["rules", "specPath", "skillsDir"]) expect(loadStep(dir).inputs, `${dir} has no ${banned} input`).not.toHaveProperty(banned);
    }
  });

  it("the project prompts are a thin layer over the skills: reach the skill through the Skill tool, keep the autonomous-agent rules, repeat no repository document", () => {
    const SKILL: Record<string, string> = { implement: "implement", review: "code-review", fix: "tdd" };
    for (const name of ["implement", "review", "fix"]) {
      const step = loadStep(join(root, "steps", name));
      if (step.run?.kind !== "prompt") throw new Error(`${name} is not a prompt step`);
      const text = step.run.prompt;
      expect(text.replace(/\s+/g, " "), `${name}: calls its skill`).toContain(`the Skill tool with "${SKILL[name]}"`);
      expect(text, `${name}: keeps the no-tracker rule`).toMatch(/issue tracker/);
      expect(text, `${name}: the output contract is core's`).not.toMatch(/<result>|Output contract/);
      expect(text, `${name}: no label names`).not.toMatch(/sous:|fcli:/);
      expect(text, `${name}: no test command; the eval runs it`).not.toMatch(/gradle/i);
      expect(text, `${name}: no commit-message rules; CONTRIBUTING has them`).not.toMatch(/Conventional subject|Co-Authored-By|Refs #/);
      expect(text, `${name}: no quoted rule files; CLAUDE.md links them`).not.toMatch(/CODING_STANDARDS|Repository rules/);
      expect(text, `${name}: knows the spec's ## Decisions section`).toContain("## Decisions");
      if (name === "review") {
        expect(text, "review is read-only").toMatch(/Read-only/);
        expect(text, "review judges a decision instead of the departure it explains").toMatch(/judge the decision, not\s+the diff/);
        expect(text, "review treats an assumption as no criterion").toMatch(/An assumption is not a criterion/);
      } else {
        expect(text, `${name}: the decisions section is the only edit under the spec folder`).toMatch(/Nothing else in the folder changes/);
        expect(text, `${name}: a decision carries its reason`).toMatch(/what you chose, and\s+why/);
        expect(text, `${name}: the branch rule the executor relies on`).toMatch(/never push/);
        expect(text, `${name}: no full test suite run; the eval runs it`).toMatch(/[Dd]o not run the full test suite/);
        expect(text, `${name}: a criterion naming the build or the suite defers to the eval`).toMatch(/criterion names a full build or the test suite, this\s+step's evaluation is the authority/);
        expect(text, `${name}: such a criterion is reported as covered, not unconfirmed`).toMatch(/covered by the evaluation, not as unconfirmed/);
      }
    }
  });
});

describe("the check-issue prompt", () => {
  const step = loadStep(join(root, "steps", "check-issue"));
  const text = step.run?.kind === "prompt" ? step.run.prompt : "";

  it("is autonomous, read-only on code and keeps away from the tracker", () => {
    expect(text).toMatch(/Nobody will answer questions/);
    expect(text).toMatch(/Read-only on the code/);
    expect(text).toMatch(/Do not touch the issue tracker/);
    expect(text).toMatch(/never closes an issue/);
    expect(text).toMatch(/never push/);
    expect(text).not.toMatch(/<result>|Output contract/);
    expect(text).not.toMatch(/sous:|fcli:|gradle|Co-Authored-By|CODING_STANDARDS/i);
  });

  it("asks for evidence, not assertions, and resolves doubt toward going on", () => {
    expect(text).toMatch(/never an assertion/);
    for (const verdict of ["holds", "fixed", "false-premise", "unclear"]) expect(text).toContain(`\`${verdict}\``);
    expect(text).toMatch(/never the full test suite/);
  });

  it("always reports a divergence in its output, and under ## Decisions too when the spec exists, never creating the spec", () => {
    expect(text).toContain("{{ctx.specDir}}/spec.md");
    expect(text).toContain("## Decisions");
    expect(text).toMatch(/Nothing else in the folder changes/);
    expect(text).toMatch(/Always list each line in `divergence`/);
    expect(text).toMatch(/Never create the spec file/);
  });
});

const plan = readFileSync(join(root, "prompts", "plan.md"), "utf8");
const sheet = (tracker: string): string => readFileSync(join(root, "trackers", `${tracker}.md`), "utf8");

/** The one plan prompt; `REF` stands for the issue as the tracker sheet writes it in text. */
const PLANS: [string, string, string][] = [["plan.md", plan, "REF"]];

/** The verbs the plan prompt uses in bold; every tracker sheet defines each of them. */
const TRACKER_VERBS = ["Read the issue", "Parent of the issue", "List the children", "Create the issue", "Set the kind", "Update the body", "Create a child", "Add a blocker", "Set the acceptance criteria", "Set the repo label", "Set ready"];

/** The skills the plan prompt calls through the Skill tool, in its steps 6, 7 and 8. */
const REQUIRED_SKILLS = ["grill-with-docs", "to-spec", "to-tickets"];

const template = (name: string): string => readFileSync(join(root, "templates", `${name}.md`), "utf8");

/** The spec headings of `templates/spec.md`, in this order; the plan session fills the first six, the run's steps the last three before Further Notes. */
const SPEC_HEADINGS = ["Problem Statement", "Solution", "User Stories", "Implementation Decisions", "Testing Decisions", "Out of Scope", "Assumptions", "Open questions", "Decisions", "Further Notes"];
/** The templates the plan prompt sends the session to. */
const REQUIRED_TEMPLATES = [".sous/templates/spec.md", ".sous/templates/spec-amendment.md", ".sous/templates/child.md", ".sous/templates/task.md"];

describe("step READMEs", () => {
  const stepNames = readdirSync(join(root, "steps"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

  it.each(stepNames)("steps/%s has a short README.md in the shared format", (name) => {
    const file = join(root, "steps", name, "README.md");
    expect(existsSync(file), `${file} exists`).toBe(true);
    const text = readFileSync(file, "utf8");
    expect(text.startsWith(`# ${name}\n`)).toBe(true);
    for (const row of ["Kind", "Inputs", "Output", "Eval", "Used by"]) expect(text, `${name}: ${row} row`).toContain(`| ${row} |`);
    expect(text.split("\n").length).toBeLessThanOrEqual(20);
  });
});

describe("the prompts agree with the vendored skills' wording", () => {
  const prompt = (name: string): string => {
    const step = loadStep(join(root, "steps", name));
    if (step.run?.kind !== "prompt") throw new Error(`${name} is not a prompt step`);
    return step.run.prompt;
  };
  const flat = (text: string): string => text.replace(/\s+/g, " ");

  it("no step prompt nor the plan prompt quotes /tdd or /code-review as a call", () => {
    for (const [name, text] of [...WORK_STEPS.map((n) => [n, prompt(n)]), ["sync-resolve", prompt("sync-resolve")], ["plan.md", plan]]) {
      expect(text, `${name} quotes /tdd`).not.toMatch(/`\/tdd`|\/tdd\b(?!\/)/);
      expect(text, `${name} quotes /code-review`).not.toMatch(/`\/code-review`|(?<![\w/}])\/code-review\b(?!\/)/);
    }
  });

  it("each agentic step reaches its skills through the Skill tool, the way their authors wrote it, and never by path", () => {
    const SKILLS: Record<string, string[]> = { implement: ["implement"], fix: ["tdd"], review: ["code-review"], plan: ["domain-modeling", "grilling", "to-spec"], "sync-resolve": [] };
    for (const [name, skills] of Object.entries(SKILLS)) {
      const text = prompt(name);
      for (const skill of skills) expect(flat(text), `${name} calls ${skill}`).toContain(`the Skill tool with "${skill}"`);
      if (skills.length === 0) expect(text, `${name} names no skill`).not.toMatch(/Skill tool|skill/i);
    }
  });

  it("no starter prompt reaches a skill by path or maps a Skill tool call or /<name> to a file", () => {
    const files = [...readdirSync(join(root, "steps"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(root, "steps", d.name, "prompt.md")), ...readdirSync(join(root, "prompts")).map((f) => join(root, "prompts", f))].filter((f) => existsSync(f));
    for (const file of files) {
      const text = flat(readFileSync(file, "utf8"));
      expect(text, file).not.toContain("{{ctx.skillsDir}}");
      expect(text, file).not.toMatch(/SKILL\.md/);
      expect(text, file).not.toMatch(/the Skill tool with "<name>"|`\/<name>`/);
    }
  });

  it("implement and fix keep the overrides that change behaviour", () => {
    const implement = flat(prompt("implement"));
    expect(implement).toMatch(/the acceptance criteria are the pre-agreed seams; do not ask for confirmation/);
    expect(implement).toMatch(/do not run the full test suite/);
    expect(implement).toMatch(/Run single test classes/);
    expect(implement).toMatch(/Do not touch the issue tracker/);
    expect(flat(prompt("fix"))).toMatch(/Do not run the code-review skill/);
  });

  it("review keeps no tracker and no /setup-* command", () => {
    expect(flat(prompt("review"))).toMatch(/do not look for an issue tracker and do not run any `\/setup-\*` command/);
  });

  it("implement skips the skill's ticket fetch and its final code-review", () => {
    const text = flat(prompt("implement"));
    expect(text).toMatch(/Skip fetching the ticket and its spec/);
    expect(text).toMatch(/Skip its final call to the Skill tool with "code-review"/);
  });

  it("review replaces the skill's diff command and report shape with the step's", () => {
    const text = flat(prompt("review"));
    expect(text).toMatch(/replaces the skill's `git diff --merge-base` form/);
    expect(text).toMatch(/The output contract at the end replaces the skill's report/);
  });

  it("sync-resolve carries its own conflict instructions: no skill folder, both intents, never abort", () => {
    const text = prompt("sync-resolve");
    expect(text).not.toMatch(/\{\{ctx\.skillsDir\}\}/);
    expect(text).not.toContain("resolving-merge-conflicts");
    expect(text).toContain("Preserve both intents");
    expect(text).toMatch(/never abort/);
    expect(text).toMatch(/Never `git merge --abort`/);
  });

  it("plan.md grills in rounds, maps no Skill tool call to a file and reads an older CONTEXT.md as the glossary", () => {
    const text = flat(plan);
    expect(text).not.toMatch(/one question at a time/);
    expect(text).toMatch(/in rounds/);
    expect(text).toMatch(/worded so "yes" accepts it/);
    expect(text).not.toMatch(/call the Skill tool with its name|by slash command/);
    expect(text).toMatch(/installed by `sous init` from `\.sous\/skills\/INSTALL`/);
    expect(text).toMatch(/Where `GLOSSARY\.md` \(`GLOSSARY-MAP\.md`\) is missing and the old file exists, read the old file as the glossary/);
    expect(plan.match(/CONTEXT\.md/g)?.length, "CONTEXT.md only in the older-glossary note").toBe(2);
  });
});

describe("the /sous-plan skill and the plan prompts", () => {
  // Absent until `sous init` installed them; the starter's own checkout has none.
  it.skipIf(!existsSync(join(repoRoot, ".claude", "skills", "sous-plan", "SKILL.md")))("the installed skill is the starter's, unchanged", () => {
    expect(readFileSync(join(repoRoot, ".claude", "skills", "sous-plan", "SKILL.md"), "utf8")).toBe(readFileSync(join(root, "skills", "sous-plan", "SKILL.md"), "utf8"));
  });

  it.each(PLANS)("%s keeps its ADAPT notes, so a new project sees what to change", (_name, text) => {
    expect(text.match(/<!-- ADAPT: /g)?.length ?? 0).toBeGreaterThanOrEqual(5);
  });
});

describe.each(PLANS)("prompts/%s", (_name, text, ref) => {
  /** The prompt with every run of whitespace as one space, so a phrase matches however it is wrapped. */
  const flat = text.replace(/\s+/g, " ");
  it("exists, is not empty and no longer names fcli", () => {
    expect(text.trim().length).toBeGreaterThan(0);
    expect(text).not.toMatch(/fcli|\.factory-cli/);
    expect(text).toContain("github.com/sousfactory/sous/blob/main/docs/manual.md");
  });

  it("calls every vendored skill it relies on through the Skill tool, and names the ADR and glossary formats beside domain-modeling", () => {
    for (const skill of REQUIRED_SKILLS) expect(flat, `does not call ${skill}`).toContain(`the Skill tool with "${skill}"`);
    expect(flat).toMatch(/`ADR-FORMAT\.md` beside the `domain-modeling` skill/);
    expect(flat).toMatch(/`GLOSSARY-FORMAT\.md` beside it/);
    for (const file of ["ADR-FORMAT.md", "GLOSSARY-FORMAT.md"]) expect(existsSync(join(root, "skills", "domain-modeling", file)), file).toBe(true);
  });

  it("names no path into a skill folder under .sous/skills/; the list init installs from is the one path there", () => {
    expect(text).not.toMatch(/\.sous\/skills\/[\w-]+\//);
    const referenced = [...new Set([...text.matchAll(/\.sous\/skills\/[\w./-]+/g)].map((m) => m[0]))];
    expect(referenced).toEqual([".sous/skills/INSTALL"]);
  });

  it("writes the spec, the children and a task's criteria in the shape of the templates, and names no heading list of its own", () => {
    for (const path of REQUIRED_TEMPLATES) expect(text, `missing reference to ${path}`).toContain(path);
    const referenced = [...new Set([...text.matchAll(/\.sous\/templates\/[\w./-]+/g)].map((m) => m[0]))];
    for (const path of referenced) expect(existsSync(join(root, path.replace(/^\.sous\//, ""))), `${path} does not exist`).toBe(true);
    expect(text).not.toContain("# Spec: <issue title>");
    for (const h of SPEC_HEADINGS) expect(text, `does not explain ## ${h}; the template does`).not.toContain(`## ${h}`);
    expect(text).not.toMatch(/numbered list of user stories|file paths or code snippets/);
  });

  it("spells out the spec header values and the slug rule", () => {
    expect(text).toContain(`- **Issue:** ${ref}`);
    expect(text).toContain("- **Status:** draft");
    expect(text).toContain("specs/<ISSUE>-<slug>/spec.md");
    expect(text).toContain("first four words");
    expect(text).toMatch(/specs\/(42|bd-a3f8)-add-csv-export-for\/spec\.md/);
  });

  it("keeps the repository's gate commands out of acceptance criteria, for slices and for a task/bug checklist", () => {
    expect(text).toContain("Criteria never name the repository's gate commands.");
    expect(text).toContain("observable behaviour or a named test");
    for (const command of ["./gradlew clean build", "./gradlew test", "npm test", "npm run typecheck"]) expect(text, `names ${command} as forbidden`).toContain(`\`${command}\``);
    expect(text).toContain("the run phase's evals own the gate");
    const rule = text.indexOf("Criteria never name the repository's gate commands.");
    const tasks = text.indexOf("### Tasks and bugs");
    expect(rule).toBeGreaterThan(text.indexOf("### Features"));
    expect(tasks).toBeGreaterThan(rule);
    expect(text.slice(tasks)).toContain("never a gate command");
  });

  it("covers the amend mode and the state labels the run phase owns", () => {
    expect(text).toContain("## Amendment — <short title>");
    expect(text).toContain("the run phase owns the state labels");
  });

  it("has the GO gate before commit and push, without trailers or branches, for both targets", () => {
    const gate = text.indexOf("ask for an explicit GO");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("git push origin <baseBranch>")).toBeGreaterThan(gate);
    expect(text).toContain(`git commit -m "spec(${ref}): spec"`);
    expect(text).toContain(`spec(${ref}): amend — <short title>`);
    expect(text).toContain("git pull --rebase origin <baseBranch>");
    expect(text).toContain("git -C <worktree> commit");
    expect(text).not.toMatch(/git -C <worktree> push/);
    expect(text).toContain("no `Co-Authored-By`");
    expect(text).toContain("never run `./sous`");
    expect(text).toContain("./sous run <ISSUE>");
    expect(text).not.toContain("sous run <flow>");
    expect(text).not.toContain("`allowedLabels` include the");
    expect(text).not.toMatch(/sous run (task|feature)\b/);
  });

  it("decides the target from the run state: running refuses, blocked amends in the worktree here, no run amends the base", () => {
    expect(text).toContain("## 3. Run state and target");
    expect(text).toContain("<labels>:running");
    expect(text).toContain("<labels>:blocked");
    expect(text).toContain("git worktree list --porcelain");
    expect(text).toContain("No worktree here:** stop");
    expect(text).toContain("never pushed");
  });

  it("reconciles existing children before drafting, and leaves without a commit when nothing changed", () => {
    expect(text).toContain("Reconcile the existing children");
    expect(text).toContain("`## What to build` unchanged");
    expect(text).toContain("Amend mode with nothing new");
    expect(text).toContain("Nothing to commit:** skip the gate");
    expect(text.indexOf("Reconcile the existing children")).toBeLessThan(text.indexOf("**Draft** tracer-bullet"));
  });

  it("speaks to the tracker only through the sheet's verbs: no gh, bd or file commands of its own", () => {
    expect(text).toContain(".sous/trackers/<type>.md");
    expect(text).not.toContain("<tracker>.md");
    for (const verb of TRACKER_VERBS) expect(text.toLowerCase(), `uses **${verb}**`).toContain(`**${verb.toLowerCase()}**`);
    expect(text).not.toMatch(/\bgh (issue|api|label)\b|\bbd (create|show|update|dep)\b|sub_issue/);
  });

  it("reads the tracker: block of sous.yaml: tracker.type picks the sheet, tracker.labels is the label prefix", () => {
    expect(flat).toContain("Read `tracker.type` from the `tracker:` block of `.sous/sous.yaml`");
    expect(flat).toContain("`tracker.labels`, the state-label prefix (no default; `sous` in the starter), written `<labels>` below");
    expect(flat).not.toContain("unless changed), written");
    expect(flat).toContain("`tracker.shared`");
    expect(text).not.toMatch(/labelPrefix|trackerOptions/);
  });

  it("sets repo:<name> only on an issue of a shared tracker, and none on a repository's own tracker", () => {
    expect(flat).toContain("only on an issue of a shared tracker (`tracker.shared: true`)");
    expect(flat).toContain("On an unshared tracker (`tracker.shared: false`) the tracker itself says where the issue runs, and the session sets no `repo:*` label");
    const go = flat.indexOf("ask for an explicit GO");
    const set = flat.slice(go, flat.indexOf("## 10. Second gate"));
    expect(set).toContain("On a shared tracker, still after GO, **set the repo label**");
    expect(set).toContain("On an unshared tracker set none");
  });

  it("labels every planned issue of a shared tracker repo:<name> at GO, from the repository's own name or the chosen repos: entry", () => {
    const gate = flat.indexOf("ask for an explicit GO");
    expect(flat.indexOf("**set the repo label**", gate)).toBeGreaterThan(gate);
    expect(flat).toContain("exactly one `repo:<name>` label");
    expect(flat).toContain("`name:` in `sous.yaml`, else the repository part of the `origin` remote, else the folder");
    expect(flat).toContain("creating the label in the tracker when it is missing");
  });

  it("in a home repository asks which repos: entry the work targets and works in that checkout only", () => {
    const issue = flat.indexOf("## 1. The issue");
    const ask = flat.indexOf("which entry of `repos:`");
    expect(ask).toBeGreaterThan(issue);
    expect(ask).toBeLessThan(flat.indexOf("## 2. Preconditions"));
    expect(flat).toContain("recommending one");
    expect(flat).toContain("that checkout's `.sous/sous.yaml`");
    expect(flat).toContain("Nothing is written in the home repository");
  });

  it("gives a feature's children the parent's repo label and refuses to split a feature across repositories", () => {
    expect(flat).toContain("On a shared tracker a feature's children carry the parent's `repo:<name>` label");
    expect(flat).toMatch(/never has children in different repositories/);
    expect(flat).toMatch(/an epic/);
  });

  it("names the repo label in the task and bug shape too", () => {
    const tasks = flat.slice(flat.indexOf("### Tasks and bugs"), flat.indexOf("## 9. GO gate"));
    expect(tasks).toContain("`repo:<name>`");
  });

  it("sets the ready label only at the second gate: after GO and the repo label, one question recommending yes, on the issue and never on children", () => {
    const rules = flat.slice(flat.indexOf("## 5. Ground rules"), flat.indexOf("## 6. Clarify"));
    expect(rules).toContain("the run phase owns the state labels apart from `<labels>:ready` (`sous:ready`), which you set only on a yes at the second gate in step 10");
    expect(rules).toContain("never run `./sous`");
    expect(rules).not.toContain("Never set `<labels>:ready`");
    const go = flat.indexOf("ask for an explicit GO");
    const repoLabel = flat.indexOf("**set the repo label**", go);
    const gate = flat.indexOf("## 10. Second gate");
    const report = flat.indexOf("## 11. Sanity report");
    expect(gate).toBeGreaterThan(repoLabel);
    expect(report).toBeGreaterThan(gate);
    const second = flat.slice(gate, report);
    expect(second).toContain("may the work start now?");
    expect(second).toContain("recommending yes");
    expect(second).toContain("**set ready** on `ISSUE`");
    expect(second).toContain("never on a feature's children");
    expect(second).toContain("Ask nothing further on either answer");
    expect(flat.slice(flat.indexOf("## 9. GO gate"), gate)).toContain("Nothing to commit:** skip the gate and the second gate");
  });

  it("names the ready label as the manual step when nothing is to commit and both gates are skipped", () => {
    const bullet = flat.slice(flat.indexOf("- **Nothing to commit:**"), flat.indexOf("- **Something to commit:**"));
    expect(bullet).toContain("skip the gate and the second gate");
    expect(bullet).toContain("naming `<labels>:ready` as the manual step, as after a no");
  });

  it("names the ready label in the report beside the run command: the manual step on a no, set on a yes", () => {
    const report = flat.slice(flat.indexOf("## 11. Sanity report"));
    expect(report).toContain("the next command: `./sous run <ISSUE>` in the target repository");
    expect(report).toContain("`<labels>:ready`");
    expect(report.indexOf("`<labels>:ready`")).toBeGreaterThan(report.indexOf("./sous run <ISSUE>"));
    expect(report).toContain("On a no, or when the second gate was skipped, a human sets `<labels>:ready`");
    expect(report).toContain("On a yes, the issue now carries it");
  });

  it("contains no shell-expansion sequences", () => {
    expect(text).not.toMatch(/!`/);
  });
});

describe.each(["github", "beads", "local"])("trackers/%s.md", (tracker) => {
  const text = sheet(tracker);

  it("defines REF, the kind, the state labels and the child shape", () => {
    for (const heading of ["## Identity", "## Verbs", "## Child shape"]) expect(text).toContain(heading);
    expect(text).toContain("**`REF`:**");
    expect(text).toContain("**Kind:**");
    expect(text).toContain("**State labels:**");
    expect(text).toContain("<labels>:blocked");
  });

  it("defines every verb the plan prompt uses", () => {
    for (const verb of TRACKER_VERBS) expect(text, `defines **${verb}**`).toContain(`- **${verb}:**`);
  });

  it("reads the tracker: block: the label prefix is tracker.labels, the repo label only on a shared tracker", () => {
    const flatSheet = text.replace(/\s+/g, " ");
    expect(text).not.toMatch(/labelPrefix|trackerOptions/);
    expect(flatSheet).toContain("`<labels>` is `tracker.labels`, the state-label prefix; it has no default");
    expect(flatSheet).toContain("`.sous/trackers/<type>.md`");
    expect(flatSheet).not.toContain("by default");
    expect(flatSheet).toContain("set only on an issue of a shared tracker (`tracker.shared: true`)");
  });

  it("says how the repo label is set and, where labels must exist first, created", () => {
    const verb = text.slice(text.indexOf("- **Set the repo label:**")).replace(/\s+/g, " ");
    expect(verb.slice(0, verb.indexOf(" - **", 1) > 0 ? verb.indexOf(" - **", 1) : undefined)).toContain("repo:<name>");
    expect(text).toContain("**Repo label:**");
  });

  it("says how the ready label is set, and that /sous-plan sets it only through set ready", () => {
    const verb = text.slice(text.indexOf("- **Set ready:**")).replace(/\s+/g, " ");
    expect(verb.slice(0, verb.indexOf(" - **", 1) > 0 ? verb.indexOf(" - **", 1) : undefined)).toContain("<labels>:ready");
    expect(text).not.toContain("never by `/sous-plan`");
    expect(text.replace(/\s+/g, " ")).toContain("`/sous-plan` sets it only through **set ready**");
  });

  it("contains no shell-expansion sequences", () => {
    expect(text).not.toMatch(/!`/);
  });
});

describe("trackers/github.md speaks gh", () => {
  const text = sheet("github");

  it("has the sub-issue body template the GitHub tracker parses", () => {
    expect(text).toContain("## Parent");
    expect(text).toContain("## What to build");
    expect(text).toContain("## Acceptance criteria");
    expect(text).toContain("## Blocked by");
    expect(text).toContain("None — can start immediately");
    expect(text).toContain("--label type:task");
    expect(text).toContain("/sub_issues");
    expect(text).toContain('-F sub_issue_id="$cid"');
    expect(text).toContain("gh issue create");
    expect(text).not.toMatch(/\bbd (create|show|update|dep)\b/);
    expect(text.replace(/\s+/g, " ")).toContain("`<repo>` is `tracker.repo`");
    expect(text).toContain("gh issue view <n> -R <repo>");
    expect(text).not.toContain("{owner}/{repo}");
    expect(text).toContain("gh label create repo:<name>");
    expect(text).toContain("--add-label repo:<name>");
    expect(text).toContain("gh label create <labels>:ready");
    expect(text).toContain("--add-label <labels>:ready");
  });
});

describe("trackers/beads.md speaks bd", () => {
  const text = sheet("beads");

  it("creates the parent as an epic, the slices as children with blocks edges, and sets no label", () => {
    expect(text).toContain("bd create --title \"<title>\" --type epic");
    expect(text).toContain("--type task --parent <ISSUE>");
    expect(text).toContain("--acceptance");
    expect(text).toContain("bd dep add <child> --blocked-by <m>");
    expect(text).toContain("bd show <id> --json");
    expect(text).toContain("Never set a label");
    expect(text).not.toMatch(/\bgh\b|## Blocked by|sub_issue/);
  });

  it("names the type-to-label mapping the beads tracker applies", () => {
    for (const label of ["type:feature", "type:task", "type:bug"]) expect(text).toContain(label);
    expect(text).toContain("epic or feature");
  });
});

describe("templates/", () => {
  it("spec.md lists the spec headings in order, each with a placeholder saying what it holds, and the header block", () => {
    const text = template("spec");
    expect(text.startsWith("# Spec: <issue title>\n")).toBe(true);
    expect(text).toContain("- **Issue:** <issue ref>");
    expect(text).toMatch(/- \*\*Status:\*\* <draft .+ derived .+>/);
    const positions = SPEC_HEADINGS.map((h) => text.indexOf(`## ${h}`));
    for (const [i, pos] of positions.entries()) expect(pos, `## ${SPEC_HEADINGS[i]} not found`).toBeGreaterThanOrEqual(0);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    for (const h of SPEC_HEADINGS) expect(text, `## ${h} has a placeholder`).toMatch(new RegExp(`## ${h}\\n\\n(- |1\\. )?<[^\\n]+>\\n`));
    expect(text).toMatch(/## Decisions\n\n<empty when the spec is written; implement and fix append/);
    expect(text).toMatch(/## Open questions\n\n- <[^\n]*blocked while any other item is listed>/);
    expect(text).toContain("Copy the headings, not this");
  });

  it("spec-amendment.md is the amend block: the same sections as ### headings with placeholders, no Assumptions, Open questions or Decisions", () => {
    const text = template("spec-amendment");
    expect(text.startsWith("## Amendment — <short title>\n")).toBe(true);
    expect(text).toContain("- **Status:** draft");
    for (const h of [...SPEC_HEADINGS.slice(0, 6), "Further Notes"]) expect(text).toMatch(new RegExp(`### ${h}\\n\\n(1\\. )?<[^\\n]+>\\n`));
    for (const h of ["Assumptions", "Open questions", "Decisions"]) expect(text).not.toContain(`### ${h}`);
  });

  it("child.md has the four sections and names what the trackers parse; task.md is the same without parent and blockers", () => {
    const child = template("child");
    for (const h of ["## Parent", "## What to build", "## Acceptance criteria", "## Blocked by"]) expect(child).toContain(h);
    expect(child).toContain("None — can start immediately");
    expect(child).toMatch(/up to the next\s+`## ` heading/);
    expect(child).toMatch(/never the\s+repository's build or test commands/);
    expect(child).toMatch(/`repo:<name>`[^]*parent's/);
    const task = template("task");
    for (const h of ["## What to build", "## Acceptance criteria"]) expect(task).toContain(h);
    for (const h of ["## Parent", "## Blocked by"]) expect(task).not.toContain(h);
    expect(task).toContain("**set the acceptance criteria**");
    expect(task).toMatch(/`repo:<name>`/);
  });

  it("the plan step writes the spec in the template's shape and its eval reads sections the template has", () => {
    const step = loadStep(join(root, "steps", "plan"));
    if (step.run?.kind !== "prompt") throw new Error("plan is not a prompt step");
    expect(step.run.prompt).toContain("{{ctx.templatesDir}}/spec.md");
    expect(step.run.prompt).toContain("- **Status:** derived");
    expect(step.run.prompt).toContain("replaced with what it asks for");
    for (const h of SPEC_HEADINGS.filter((h) => !["Assumptions", "Open questions"].includes(h))) expect(step.run.prompt, `does not explain ## ${h}`).not.toContain(`## ${h}`);
    const evalSource = readFileSync(join(root, "steps", "plan", "eval.ts"), "utf8");
    for (const section of ["Open questions", "Assumptions"]) {
      expect(evalSource).toContain(`"${section}"`);
      expect(template("spec")).toContain(`## ${section}`);
    }
  });

  it("every tracker sheet sends the child shape to the template", () => {
    for (const tracker of ["github", "beads", "local"]) expect(sheet(tracker)).toContain(".sous/templates/child.md");
  });
});

describe("skills/sous-plan/SKILL.md", () => {
  const path = join(root, "skills", "sous-plan", "SKILL.md");

  it("exists, has frontmatter and points at .sous/prompts/plan.md", () => {
    expect(existsSync(path)).toBe(true);
    const skill = readFileSync(path, "utf8");
    expect(skill.startsWith("---\n")).toBe(true);
    expect(skill).toMatch(/^name: sous-plan$/m);
    expect(skill).toMatch(/^description: .+/m);
    expect(skill).toContain(".sous/prompts/plan.md");
    expect(skill).not.toMatch(/!`/);
  });
});

describe("skills/", () => {
  const skills = ["code-review", "codebase-design", "domain-modeling", "grill-with-docs", "grilling", "implement", "tdd", "to-spec", "to-tickets"];
  const vendored = readFileSync(join(root, "skills", "VENDORED.md"), "utf8");

  it("holds the vendored skills the prompts point at, with the vendoring note", () => {
    expect(existsSync(join(root, "skills", "LICENSE-mattpocock-skills"))).toBe(true);
    for (const skill of skills) expect(existsSync(join(root, "skills", skill, "SKILL.md")), `${skill}/SKILL.md`).toBe(true);
    for (const file of ["DEEPENING.md", "DESIGN-IT-TWICE.md"]) expect(existsSync(join(root, "skills", "codebase-design", file)), `codebase-design/${file}`).toBe(true);
    for (const skill of skills) expect(vendored, `VENDORED.md lists ${skill}`).toContain(`\`${skill}\``);
  });

  it("holds exactly the vendored skills and sous's own, nothing upstream dropped", () => {
    const folders = readdirSync(join(root, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(folders).toEqual([...skills, "sous-plan", "sous-run"].sort());
    expect(vendored, "the table no longer lists the removed skill").not.toMatch(/^\|.*resolving-merge-conflicts/m);
  });
});
