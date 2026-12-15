/**
 * Walks the bench flow through the real executor over in-memory fakes. The
 * module step runs for real; only the agent is scripted, so the flow's
 * routing and wiring are what is tested.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadFlow, validateProject, type Flow } from "sous-factory";
import { agentResult, fakeGit, fakeTracker, fakeSandbox, issue, portsOf, walk, type AgentScript, type FakePorts } from "sous-factory/testing";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flowFile = (name: string): string => join(root, "flows", `${name}.yaml`);
const stepsDir = join(root, "steps");

const ISSUE = "12";
const BRANCH = "feature/12-some-feature";

const worktrees: string[] = [];
afterEach(() => Promise.all(worktrees.splice(0).map((w) => rm(w, { recursive: true, force: true }))));

/** Ports for a run of issue 12, "Some feature", whose agent answers `agent` in order. */
const setup = async (agent: AgentScript[]): Promise<FakePorts> => {
  const worktree = await mkdtemp(join(tmpdir(), "sous-project-"));
  worktrees.push(worktree);
  const target = issue({ id: ISSUE, title: "Some feature", body: "Make it so.", labels: [] });
  const tracker = fakeTracker({ issues: [target] });
  const repoRoot = dirname(root);
  const git = fakeGit({ existing: ["main", BRANCH], branches: { [worktree]: BRANCH, [repoRoot]: "main" } });
  const sandbox = fakeSandbox({ worktreePath: worktree, branch: BRANCH, agent });
  return portsOf(sandbox, { baseBranch: "main", repoRoot, tracker, git, issue: { id: target.id, ref: target.ref, title: target.title, body: target.body, labels: target.labels } });
};

describe("validate", () => {
  it("passes sous.yaml and the bench flow against the real steps", () => {
    const report = validateProject(root);
    expect(report.errors).toEqual([]);
    expect(report.flows).toEqual([flowFile("bench")]);
    expect(report.note).toBeUndefined();
  });

  it("bench takes any issue", () => {
    expect(loadFlow(flowFile("bench"), { stepsDir })).not.toHaveProperty("allowedLabels");
  });
});

describe("bench", () => {
  const bench = (): Flow => loadFlow(flowFile("bench"), { stepsDir });
  const told = (session: string, setup: string, punchline: string): AgentScript => agentResult(session, { summary: "told", commits: [], output: { setup, punchline } });
  const said = (session: string, word: string, recalled: boolean): AgentScript => agentResult(session, { summary: "answered", commits: [], output: { word, recalled } });

  it("greets the issue, asks for a joke about it, retries a joke the eval rejects in the same session, has a word remembered across a resumed session, and is done", async () => {
    const ports = await setup([told("j1", "Same line.", "Same line."), told("j2", "Why did the feature cross the road?", "To get merged."), said("r1", "quartz", false), said("r2", "quartz", true)]);

    const session = await walk(bench(), ports);

    expect(ports.transitions.map((t) => t.from)).toEqual(["hello-world", "tell-a-joke", "remember"]);
    expect(session).toMatchObject({ current: "done", blocked: false, work: ISSUE, iterations: { "tell-a-joke": 2, remember: 2 } });
    expect(session.scopes[ISSUE]?.["hello-world"]).toMatchObject({ ok: true, output: { greeting: "Hello, Some feature!", name: "Some feature", work: ISSUE } });
    expect(session.scopes[ISSUE]?.["tell-a-joke"]).toMatchObject({ ok: true, session: "j2", output: { setup: "Why did the feature cross the road?", punchline: "To get merged." } });
    expect(session.scopes[ISSUE]?.["remember"]).toMatchObject({ ok: true, session: "r2", output: { word: "quartz", recalled: true } });

    const requests = ports.sandbox.requests;
    expect(requests).toHaveLength(4);
    expect(requests[0]).toMatchObject({ agent: { kind: "claude", model: "claude-haiku-4-5-20251001" } });
    expect(requests[0]?.prompt).toContain(`# A joke for issue #${ISSUE}`);
    expect(requests[0]?.prompt).toContain("joke about **Some feature**");
    expect(requests[0]?.prompt).toContain("## Output contract");
    expect(requests[1]).toMatchObject({ resumeSession: "j1" });
    expect(requests[1]?.prompt).toContain("the punchline repeats the setup");
    expect(requests[2]?.prompt).toContain(`# Remember a word for issue #${ISSUE}`);
    expect(requests[2]).not.toHaveProperty("resumeSession");
    expect(requests[3]).toMatchObject({ resumeSession: "r1" });
    expect(requests[3]?.prompt).toContain("Checkpoint, not a failure");
    expect(requests[3]?.prompt).not.toContain("quartz");

    expect(ports.sandbox.execs).toEqual([]);
    expect(ports.git.committed).toEqual([]);
    expect(ports.tracker.posted).toEqual([]);
    // The harness runs no lifecycle, so no label here; `lifecycle: steps` keeps `sous run` from claiming the issue too.
    expect(ports.tracker.issues.get(ISSUE)).toMatchObject({ state: "open", labels: [] });
  });
});
