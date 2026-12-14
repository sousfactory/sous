import { isIssueNotFound } from "../../src/ports/tracker.js";
import { describe, expect, it } from "vitest";
import type { Exec, ExecResult } from "../../src/adapters/exec.js";
import { createGitHubTracker, isTransient, toIssue } from "../../src/adapters/github.js";
import { labelPrefixOf, swapStateLabel } from "../../src/ports/tracker.js";
import { fakeLogger } from "../fakes/logger.js";

const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: "" });
const fail = (stderr: string): ExecResult => ({ code: 1, stdout: "", stderr });

/** Scripts `gh` by a handler over its argument list; records every call. */
const ghOf = (handler: (args: readonly string[]) => ExecResult | string, repo = "acme/web") => {
  const calls: string[][] = [];
  const slept: number[] = [];
  const warned: string[] = [];
  const exec: Exec = async (command, args) => {
    expect(command).toBe("gh");
    calls.push([...args]);
    const result = handler(args);
    return typeof result === "string" ? ok(result) : result;
  };
  const tracker = createGitHubTracker({
    exec,
    repo,
    sleep: async (ms) => {
      slept.push(ms);
    },
    warn: (m) => warned.push(m),
  });
  return { tracker, calls, slept, warned };
};

/** One line of the blocked_by listing as the adapter's jq prints it. */
const dependency = (number: number, state: "open" | "closed", repo = "acme/web"): string =>
  JSON.stringify({ id: 9000 + number, number, state, repository_url: `https://api.github.com/repos/${repo}` });

const DEPENDENCY_JQ = ".[] | {id, number, state, repository_url}";

const issueJson = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    number: 14,
    title: "Add export",
    body: "## Acceptance criteria\n- [ ] x\n",
    labels: [{ name: "type:task" }, { name: "sous:running" }],
    state: "OPEN",
    ...overrides,
  });

describe("swapStateLabel", () => {
  it("adds the new label and removes every other label of its prefix, whatever the prefix", () => {
    expect(swapStateLabel(["type:task", "sous:running", "sous:blocked"], "sous:merged")).toEqual({
      add: ["sous:merged"],
      remove: ["sous:running", "sous:blocked"],
      labels: ["type:task", "sous:merged"],
    });
    expect(swapStateLabel(["type:task", "factory:running", "sous:running"], "factory:blocked")).toEqual({
      add: ["factory:blocked"],
      remove: ["factory:running"],
      labels: ["type:task", "sous:running", "factory:blocked"],
    });
  });

  it("is a no-op when the label is already the only one of its prefix", () => {
    expect(swapStateLabel(["type:task", "sous:running"], "sous:running")).toEqual({ add: [], remove: [], labels: ["type:task", "sous:running"] });
  });

  it("removes nothing for a label without a prefix", () => {
    expect(labelPrefixOf("sous:running")).toBe("sous:");
    expect(labelPrefixOf("bug")).toBeUndefined();
    expect(swapStateLabel(["bug", "other"], "wip")).toEqual({ add: ["wip"], remove: [], labels: ["bug", "other", "wip"] });
  });
});

describe("toIssue", () => {
  it("flattens labels, defaults body and normalises state", () => {
    expect(toIssue({ number: 1, title: "t", body: null, labels: [{ name: "a" }], state: "CLOSED" })).toEqual({
      id: "1",
      ref: "#1",
      title: "t",
      body: "",
      state: "closed",
      labels: ["a"],
    });
    expect(toIssue({ number: 2, title: "t" }).state).toBe("open");
  });
});

describe("isTransient", () => {
  it("matches network and 5xx failures only", () => {
    expect(isTransient("HTTP 502: Bad Gateway (https://api.github.com/graphql)")).toBe(true);
    expect(isTransient("Post https://api.github.com: net/http: TLS handshake timeout")).toBe(true);
    expect(isTransient("API rate limit exceeded")).toBe(true);
    expect(isTransient("GraphQL: Could not resolve to an Issue with the number of 999.")).toBe(false);
    expect(isTransient("HTTP 404: Not Found")).toBe(false);
  });
});

describe("createGitHubTracker", () => {
  it("getIssue maps gh issue view --json", async () => {
    const { tracker, calls } = ghOf(() => issueJson());
    expect(await tracker.getIssue("#14")).toEqual({
      id: "14",
      ref: "#14",
      title: "Add export",
      body: "## Acceptance criteria\n- [ ] x\n",
      state: "open",
      labels: ["type:task", "sous:running"],
      kind: "task",
    });
    expect(calls).toEqual([["issue", "view", "14", "--json", "number,title,body,labels,state", "-R", "acme/web"]]);
  });

  it("comments reads the issue's comments, oldest first, as time and body", async () => {
    const comments = { comments: [{ createdAt: "2026-12-01T10:00:00Z", body: "First" }, { createdAt: "2026-12-02T10:00:00Z", body: "Blocked in `fix`." }] };
    const { tracker, calls } = ghOf(() => JSON.stringify(comments));
    expect(await tracker.comments("#14")).toEqual([
      { at: "2026-12-01T10:00:00Z", body: "First" },
      { at: "2026-12-02T10:00:00Z", body: "Blocked in `fix`." },
    ]);
    expect(calls).toEqual([["issue", "view", "14", "--json", "comments", "-R", "acme/web"]]);
  });

  it("create makes the type:<kind> label if missing, creates the issue carrying it and returns its number", async () => {
    const { tracker, calls } = ghOf((args) => (args[0] === "label" ? fail('label with name "type:feature" already exists; use `--force` to update') : JSON.stringify({ id: 9053, number: 53 })));
    expect(await tracker.create({ title: "Export", body: "## What\nCSV.", kind: "feature" })).toBe("53");
    expect(calls).toEqual([
      ["label", "create", "type:feature", "--color", "ededed", "--description", "", "-R", "acme/web"],
      ["api", "--method", "POST", "repos/acme/web/issues", "-f", "title=Export", "-f", "body=## What\nCSV.", "-f", "labels[]=type:feature", "--jq", "{id, number}"],
    ]);
  });

  it("create fails when the label cannot be made for another reason, and creates nothing", async () => {
    const { tracker, calls } = ghOf(() => fail("HTTP 403: Resource not accessible"));
    await expect(tracker.create({ title: "t", body: "", kind: "task" })).rejects.toThrow(/HTTP 403/);
    expect(calls.filter((c) => c[0] === "api")).toEqual([]);
  });

  it("createChild creates a task, links it as the parent's sub-issue and records each blocker as a blocked_by dependency", async () => {
    const { tracker, calls } = ghOf((args) => {
      if (args[0] === "label") return "";
      if (args.includes("repos/acme/web/issues")) return JSON.stringify({ id: 9060, number: 60 });
      if (args[1] === "repos/acme/web/issues/12") return "9012\n";
      if (args[1] === "repos/acme/web/issues/13") return "9013\n";
      return "{}";
    });
    expect(await tracker.createChild("#47", { title: "Slice", body: "b", blockedBy: ["12", "#13"] })).toBe("60");
    expect(calls).toEqual([
      ["label", "create", "type:task", "--color", "ededed", "--description", "", "-R", "acme/web"],
      ["api", "--method", "POST", "repos/acme/web/issues", "-f", "title=Slice", "-f", "body=b", "-f", "labels[]=type:task", "--jq", "{id, number}"],
      ["api", "--method", "POST", "repos/acme/web/issues/47/sub_issues", "-F", "sub_issue_id=9060"],
      ["api", "repos/acme/web/issues/12", "--jq", ".id"],
      ["api", "--method", "POST", "repos/acme/web/issues/60/dependencies/blocked_by", "-F", "issue_id=9012"],
      ["api", "repos/acme/web/issues/13", "--jq", ".id"],
      ["api", "--method", "POST", "repos/acme/web/issues/60/dependencies/blocked_by", "-F", "issue_id=9013"],
    ]);
  });

  it("setKind adds type:<kind> and removes every other type:* label in one edit, and does nothing when already so", async () => {
    const { tracker, calls } = ghOf((args) => (args[1] === "view" ? issueJson({ labels: [{ name: "type:task" }, { name: "type:bug" }, { name: "repo:web" }] }) : ""));
    await tracker.setKind("14", "feature");
    expect(calls.slice(1)).toEqual([
      ["label", "create", "type:feature", "--color", "ededed", "--description", "", "-R", "acme/web"],
      ["issue", "edit", "14", "--add-label", "type:feature", "--remove-label", "type:task", "--remove-label", "type:bug", "-R", "acme/web"],
    ]);
    const { tracker: same, calls: none } = ghOf(() => issueJson({ labels: [{ name: "type:bug" }] }));
    await same.setKind("14", "bug");
    expect(none).toHaveLength(1);
  });

  it("setBody replaces the body", async () => {
    const { tracker, calls } = ghOf(() => "");
    await tracker.setBody("#14", "## What to build\nAll of it.");
    expect(calls).toEqual([["issue", "edit", "14", "--body", "## What to build\nAll of it.", "-R", "acme/web"]]);
  });

  it("addLabel creates a missing label first, once, and removeLabel removes one the issue carries", async () => {
    const { tracker, calls } = ghOf((args) => (args[1] === "view" ? issueJson({ labels: [{ name: "repo:web" }] }) : ""));
    await tracker.addLabel("14", "repo:api");
    await tracker.addLabel("15", "repo:api");
    await tracker.removeLabel("14", "repo:web");
    await tracker.removeLabel("14", "absent");
    expect(calls).toEqual([
      ["label", "create", "repo:api", "--color", "ededed", "--description", "", "-R", "acme/web"],
      ["issue", "edit", "14", "--add-label", "repo:api", "-R", "acme/web"],
      ["issue", "edit", "15", "--add-label", "repo:api", "-R", "acme/web"],
      ["issue", "view", "14", "--json", "number,title,body,labels,state", "-R", "acme/web"],
      ["issue", "edit", "14", "--remove-label", "repo:web", "-R", "acme/web"],
      ["issue", "view", "14", "--json", "number,title,body,labels,state", "-R", "acme/web"],
    ]);
  });

  it("setBlockers makes the dependency set equal to the ids: adds the missing, removes the extra, keeps the rest", async () => {
    const { tracker, calls } = ghOf((args) => {
      if (args.includes("--paginate")) return [dependency(12, "open"), dependency(13, "closed"), dependency(4, "open", "acme/api")].join("\n");
      if (args[1] === "repos/acme/web/issues/15") return "9015\n";
      return "{}";
    });
    await tracker.setBlockers("14", ["#12", "15"]);
    expect(calls).toEqual([
      ["api", "--paginate", "repos/acme/web/issues/14/dependencies/blocked_by", "--jq", DEPENDENCY_JQ],
      ["api", "repos/acme/web/issues/15", "--jq", ".id"],
      ["api", "--method", "POST", "repos/acme/web/issues/14/dependencies/blocked_by", "-F", "issue_id=9015"],
      ["api", "--method", "DELETE", "repos/acme/web/issues/14/dependencies/blocked_by/9013"],
      ["api", "--method", "DELETE", "repos/acme/web/issues/14/dependencies/blocked_by/9004"],
    ]);
  });

  it("children pages the REST sub_issues endpoint and orders by number", async () => {
    const { tracker, calls } = ghOf(() => "13\n12\n\n14\n");
    expect(await tracker.children("10")).toEqual(["12", "13", "14"]);
    expect(calls[0]).toEqual(["api", "--paginate", "repos/acme/web/issues/10/sub_issues", "--jq", ".[].number"]);
    const { tracker: empty } = ghOf(() => "");
    expect(await empty.children("10")).toEqual([]);
  });

  it("setStateLabel creates the label once, then adds it and removes the other prefixed labels in one edit", async () => {
    const { tracker, calls } = ghOf((args) =>
      args[0] === "issue" && args[1] === "view" ? issueJson({ labels: [{ name: "type:task" }, { name: "sous:running" }, { name: "sous:blocked" }] }) : "",
    );
    await tracker.setStateLabel("14", "sous:merged");
    expect(calls[1]).toEqual(["label", "create", "sous:merged", "--color", "0e8a16", "--description", "sous squashed the branch into main", "-R", "acme/web"]);
    expect(calls[2]).toEqual(["issue", "edit", "14", "--add-label", "sous:merged", "--remove-label", "sous:running", "--remove-label", "sous:blocked", "-R", "acme/web"]);
    await tracker.setStateLabel("14", "sous:merged");
    expect(calls.filter((c) => c[0] === "label")).toHaveLength(1);
  });

  it("setStateLabel keeps a state label a human already made: 'already exists' is not a failure", async () => {
    const { tracker, calls } = ghOf((args) =>
      args[0] === "label" ? fail('label with name "sous:running" already exists; use `--force` to update') : args[1] === "view" ? issueJson({ labels: [] }) : "",
    );
    await tracker.claim("14", { branch: "feature/14-x" });
    expect(calls[1]).toEqual(["label", "create", "sous:running", "--color", "1d76db", "--description", "sous run in progress", "-R", "acme/web"]);
    expect(calls[2]).toEqual(["issue", "edit", "14", "--add-label", "sous:running", "-R", "acme/web"]);
  });

  it("claim sets <prefix>:running and block sets <prefix>:blocked with the comment", async () => {
    const { tracker, calls } = ghOf((args) => (args[0] === "issue" && args[1] === "view" ? issueJson({ labels: [{ name: "type:task" }] }) : ""));
    await tracker.claim("14", { branch: "feature/14-x" });
    expect(calls[1]).toEqual(["label", "create", "sous:running", "--color", "1d76db", "--description", "sous run in progress", "-R", "acme/web"]);
    expect(calls[2]).toEqual(["issue", "edit", "14", "--add-label", "sous:running", "-R", "acme/web"]);
    await tracker.block("14", "Blocked in `fix`.");
    expect(calls.at(-2)).toEqual(["issue", "edit", "14", "--add-label", "sous:blocked", "-R", "acme/web"]);
    expect(calls.at(-1)).toEqual(["issue", "comment", "14", "--body", "Blocked in `fix`.", "-R", "acme/web"]);
  });

  it("setStateLabel skips the edit when the label is already in place", async () => {
    const { tracker, calls } = ghOf(() => issueJson({ labels: [{ name: "sous:running" }] }));
    await tracker.setStateLabel("14", "sous:running");
    expect(calls).toHaveLength(1);
  });

  it("comment, close and isClosed issue the expected gh calls", async () => {
    const { tracker, calls } = ghOf((args) => (args[1] === "view" ? issueJson({ state: "CLOSED" }) : ""));
    await tracker.comment("14", "hello");
    await tracker.close("14");
    await tracker.close("#14", "bye");
    expect(await tracker.isClosed("14")).toBe(true);
    expect(calls.slice(0, 4)).toEqual([
      ["issue", "comment", "14", "--body", "hello", "-R", "acme/web"],
      ["issue", "close", "14", "-R", "acme/web"],
      ["issue", "comment", "14", "--body", "bye", "-R", "acme/web"],
      ["issue", "close", "14", "-R", "acme/web"],
    ]);
  });

  it("list pages through every open issue with every label, leaves pull requests out and keeps only matches", async () => {
    const rows = [
      { number: 22, title: "Half", body: "", labels: [{ name: "sous:ready" }], state: "open" },
      { number: 21, title: "Ready", body: "b", labels: [{ name: "sous:ready" }, { name: "type:task" }], state: "open" },
      { number: 24, title: "A pull request", body: "", labels: [{ name: "sous:ready" }, { name: "type:task" }], state: "open", pull_request: { url: "x" } },
      { number: 23, title: "Done", body: "", labels: [{ name: "sous:ready" }, { name: "type:task" }], state: "closed" },
    ];
    const { tracker, calls } = ghOf(() => rows.filter((r) => r.pull_request === undefined).map((r) => `${JSON.stringify(r)}\n`).join(""));
    const listed = await tracker.list({ labels: ["sous:ready", "type:task"] });
    expect(calls).toEqual([["api", "--paginate", "repos/acme/web/issues?state=open&per_page=100&labels=sous%3Aready%2Ctype%3Atask", "--jq", ".[] | select(.pull_request == null)"]]);
    expect(listed).toEqual([{ id: "21", ref: "#21", title: "Ready", body: "b", labels: ["sous:ready", "type:task"], state: "open", kind: "task" }]);
  });

  it("list returns more than 1000 matching issues, in ascending number order", async () => {
    const numbers = Array.from({ length: 1205 }, (_, i) => 1205 - i);
    const { tracker } = ghOf(() => numbers.map((n) => `${JSON.stringify({ number: n, title: `t${n}`, body: "", labels: [{ name: "sous:ready" }], state: "open" })}\n`).join(""));
    const listed = await tracker.list({ labels: ["sous:ready"] });
    expect(listed).toHaveLength(1205);
    expect(listed.slice(0, 3).map((i) => i.id)).toEqual(["1", "2", "3"]);
    expect(listed.at(-1)?.id).toBe("1205");
  });

  it("retries transient failures with backoff and then succeeds", async () => {
    let attempt = 0;
    const { tracker, calls, slept, warned } = ghOf(() => (++attempt < 3 ? fail("HTTP 502: Bad Gateway") : issueJson()));
    expect((await tracker.getIssue("14")).id).toBe("14");
    expect(calls).toHaveLength(3);
    expect(slept).toEqual([2000, 4000]);
    expect(warned).toHaveLength(2);
  });

  it("gives up after the retries are exhausted", async () => {
    const { tracker, calls } = ghOf(() => fail("HTTP 503: Service Unavailable"));
    await expect(tracker.getIssue("14")).rejects.toThrow(/HTTP 503/);
    expect(calls).toHaveLength(4);
    expect(isIssueNotFound(await tracker.getIssue("14").catch((e: unknown) => e))).toBe(false);
  });

  it("throws immediately with stderr on a non-transient failure", async () => {
    const { tracker, calls, slept } = ghOf(() => fail("GraphQL: Could not resolve to an Issue with the number of 999."));
    await expect(tracker.getIssue("999")).rejects.toThrow(/gh issue view failed \(exit 1\): GraphQL: Could not resolve/);
    expect(calls).toHaveLength(1);
    expect(slept).toEqual([]);
    // The one answer that says the repository has no such issue: sous run in a home counts it as a miss.
    expect(isIssueNotFound(await tracker.getIssue("999").catch((e: unknown) => e))).toBe(true);
  });

  it("parent returns the parent id, undefined on 404, and throws otherwise", async () => {
    const { tracker, calls } = ghOf(() => "10\n");
    expect(await tracker.parent("14")).toBe("10");
    expect(calls[0]).toEqual(["api", "repos/acme/web/issues/14/parent", "--jq", ".number"]);

    const { tracker: orphan } = ghOf(() => fail("gh: Not Found (HTTP 404)"));
    expect(await orphan.parent("14")).toBeUndefined();

    const { tracker: broken } = ghOf(() => fail("gh: Forbidden (HTTP 403)"));
    await expect(broken.parent("14")).rejects.toThrow(/HTTP 403/);
  });

  it("blockers are the open issues among the native blocked_by dependencies, one in another repository as owner/repo#n", async () => {
    const deps = [
      dependency(12, "closed"),
      dependency(13, "open"),
      dependency(19, "open", "sousfactory/planning"),
      dependency(20, "closed", "sousfactory/planning"),
    ];
    const { tracker, calls } = ghOf(() => deps.join("\n"));
    expect(await tracker.blockers("#14")).toEqual(["13", "sousfactory/planning#19"]);
    expect(calls).toEqual([["api", "--paginate", "repos/acme/web/issues/14/dependencies/blocked_by", "--jq", DEPENDENCY_JQ]]);
  });

  it("isClosed asks the named repository for an owner/repo#n issue", async () => {
    const { tracker, calls } = ghOf((args) => issueJson({ number: Number(args[2]), state: args[2] === "19" ? "CLOSED" : "OPEN" }));
    expect(await tracker.isClosed("sousfactory/planning#19")).toBe(true);
    expect(await tracker.isClosed("sousfactory/planning#20")).toBe(false);
    expect(calls[0]).toEqual(["issue", "view", "19", "-R", "sousfactory/planning", "--json", "number,title,body,labels,state"]);
  });

  describe("the repo, required", () => {
    /** One call of every method, answering each gh command with something it can parse. */
    const everyCall = async (repo: string) => {
      const { tracker, calls } = ghOf((args) => {
        if (args[0] === "api" && args[2]?.includes("/issues?")) return "";
        if (args[0] === "issue" && args[1] === "view") return issueJson({ labels: [{ name: "type:task" }, { name: "repo:web" }] });
        if (args.some((a) => a.endsWith("/dependencies/blocked_by")) && args.includes("--paginate")) return [dependency(12, "open"), dependency(4, "open", "acme/api")].join("\n");
        if (args.includes("{id, number}")) return JSON.stringify({ id: 9060, number: 60 });
        if (args[0] === "api") return args.includes("--paginate") ? "12\n" : "10\n";
        return "";
      }, repo);
      await tracker.getIssue("14");
      await tracker.children("14");
      await tracker.parent("14");
      await tracker.blockers("14");
      await tracker.claim("14", { branch: "feature/14-x" });
      await tracker.block("14", "stop");
      await tracker.comment("14", "hi");
      await tracker.close("14", "bye");
      await tracker.isClosed("14");
      await tracker.isClosed("acme/api#4");
      await tracker.list({ labels: ["sous:ready"] });
      await tracker.comments("14");
      await tracker.create({ title: "t", body: "b", kind: "feature" });
      await tracker.createChild("14", { title: "t", body: "b", blockedBy: ["12"] });
      await tracker.setKind("14", "bug");
      await tracker.setBody("14", "b");
      await tracker.addLabel("14", "repo:api");
      await tracker.removeLabel("14", "repo:web");
      await tracker.setBlockers("14", ["13"]);
      return calls;
    };

    it("addresses owner/name on every gh call: -R on each command, the path of each api endpoint", async () => {
      const calls = await everyCall("sousfactory/planning");
      expect(calls.length).toBeGreaterThan(25);
      for (const call of calls) {
        if (call[0] === "api") expect(call.join(" ")).toMatch(/ repos\/sousfactory\/planning\/issues([/?]| |$)/);
        else if (call.includes("acme/api")) expect(call).toEqual(["issue", "view", "4", "-R", "acme/api", "--json", "number,title,body,labels,state"]);
        else expect(call.slice(-2)).toEqual(["-R", "sousfactory/planning"]);
      }
    });
  });
});

describe("GitHub tracker logging", () => {
  it("logs one debug line per request, naming the verb and the issue", async () => {
    const log = fakeLogger();
    const exec: Exec = async () => ok(issueJson({ number: 83 }));
    const tracker = createGitHubTracker({ exec, repo: "acme/web", log });
    await tracker.getIssue("#83");
    expect(log.all).toEqual([["debug", "gh issue view 83"]]);
  });

  it("names an api request by its method and path", async () => {
    const log = fakeLogger();
    const exec: Exec = async () => ok("12\n");
    await createGitHubTracker({ exec, repo: "acme/web", log }).parent("83");
    expect(log.all).toEqual([["debug", "gh api GET repos/acme/web/issues/83/parent"]]);
  });

  it("warns of a retry through the logger when no warn is given", async () => {
    const log = fakeLogger();
    let n = 0;
    const exec: Exec = async () => (n++ === 0 ? fail("HTTP 502") : ok(issueJson({ number: 83 })));
    await createGitHubTracker({ exec, repo: "acme/web", log, sleep: async () => undefined }).getIssue("83");
    expect(log.lines.warn).toHaveLength(1);
    expect(log.lines.debug).toEqual(["gh issue view 83"]);
  });
});
