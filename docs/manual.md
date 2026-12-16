# The sous manual

The reference for people who run, extend and adapt a sous project. The
[README](../README.md) is the short version; this is the long one.

**Part I: Getting started**
1. [Install and init](#1-install-and-init)
2. [Engine, project, UI](#2-engine-project-ui)
3. [Your first run](#3-your-first-run)

**Part II: Concepts and reference**
4. [Concepts](#4-concepts)
5. [Steps](#5-steps)
6. [Flows](#6-flows)
7. [Variables and expressions](#7-variables-and-expressions)
8. [Execution](#8-execution)
9. [Settings: `sous.yaml`](#9-settings-sousyaml)
10. [Trackers](#10-trackers)
11. [Run record, lifecycle, resume](#11-run-record-lifecycle-resume)
12. [CLI](#12-cli)

**Part III: How-tos**
13. [Change the check commands](#13-change-the-check-commands)
14. [Change the agent or model per step](#14-change-the-agent-or-model-per-step)
15. [Add a step](#15-add-a-step)
16. [Add or change a flow](#16-add-or-change-a-flow)
17. [Adapt the plan phase](#17-adapt-the-plan-phase)
18. [Write an adapter](#18-write-an-adapter)
19. [Run with `lifecycle: steps`](#19-run-with-lifecycle-steps)
20. [Run as an automated loop](#20-run-as-an-automated-loop)
21. [Multi-repo setup](#21-multi-repo-setup)
22. [Test steps and flows](#22-test-steps-and-flows)
23. [Vendored skills](#23-vendored-skills)
24. [Troubleshooting](#24-troubleshooting)

---

# Part I: Getting started

## 1. Install and init

### One repository or several

**One repository.** Run `sous init` in the repository. The engine and the
definitions live there: `.sous/` holds the flows, steps and settings, the
`sous` wrapper and the installed `sous-factory`, and `./sous run` in it
runs the repository's own engine. Most projects start here.

**Several repositories.** One home repository holds the engine and lists
the others under `repos:` in its `sous.yaml`
([how-to 21](#21-multi-repo-setup)); `sous watch` and `sous run` there run
every listed repository with that engine. Each listed repository gets a
definitions-only `.sous/`, written by `sous init --no-install <path>` from
the home repository: flows, steps, prompts, trackers and `sous.yaml` with
its `engine:` range, no wrapper and no install. Its `package.json` stays
for the editor and the project's tests, an `npm install` away when you
author steps there. Skills live per served repository: `init` installs
them into that repository's `.claude/skills/` (and `.agents/skills/` for
Codex, OpenCode and Copilot), where its agents run; the home repository
holds none.

### Prerequisites

Once per machine:

- Node 22 or newer.
- For the GitHub tracker (the starter's default): the `gh` CLI, logged in
  (`gh auth status`).
- The agent CLI the flows name on the `PATH`: `claude` (the starter's
  default), `codex`, `opencode` or `copilot` (GitHub Copilot CLI), logged
  in to its model provider. The sandbox runs them as subprocesses.

### The guided route

Install the setup skill into the repository, then run it in Claude Code:

```
cp -r <clone of github.com/sousfactory/sous>/skills/sous-setup .claude/skills/
```

`/sous-setup` checks the prerequisites, asks which starter to install
(`default`, recommended, or `minimal`; the two starters are under [By hand](#by-hand)
below) and runs the install and init below when `.sous/` is missing,
then goes through the files that need adapting, only those the copied
starter has, one at a time, shows every edit as a diff, and runs `validate` and the
tests. Last, it looks for a development-loop skill the repository already
has and offers to port it with `/sous-migrate` now or later. It skips what is already done, so it is safe to run again
later. The skill is not part of the package, since it runs *before* the
project exists.

**Porting an existing workflow.** If the repository already has a
development-loop skill (one big `SKILL.md`, or one that chains sub-skills
and scripts), `skills/sous-migrate` ports it into a flow beside it:
install it the same way and run `/sous-migrate <skill>` after setup. It
maps every part of the skill to a step, eval, prepare, route or "not
ported", shows that mapping for a yes before writing anything, keeps
sub-skills whole as one step each, and lists the moves that would take
more out of the agent as suggestions only.

**One repository or several, guided.** `/sous-setup` asks this first,
before it writes anything, and recommends one repository for a single
checkout. For one it goes on as above. For several it asks for the home
repository and the `name: path` entries, installs the engine there (or
extends an existing home repository's `repos:`), writes a
definitions-only `.sous/` into each listed repository with `sous init
--no-install <path>` (asking the starter once for all of them or per
repository, and passing `--starter minimal` where that is the answer), offering per repository the `npm install` in its
`.sous/` for authoring steps and running their tests, adapts and
validates each, and ends by naming `./sous watch` in the home repository
and, for repositories on a shared planning tracker, the `repo:<name>`
labels to create. In both paths it writes each repository's `tracker:`
block with you: type, location, `shared` and `labels`.

**Moving a repository to definitions-only.** When a home repository sits
beside the checkout or the human names one, `/sous-migrate` (or
`/sous-migrate definitions-only`) offers to move a `.sous/` that carries
its own engine to definitions only: it removes the `sous` wrapper and
`node_modules`, keeps `package.json` for the editor and tests, adds
`engine:` for the home repository's engine, registers the repository in
`repos:` there, lists the scripts that called `./sous`, validates with the
home engine, and ends with the message for the repository's users: runs
start in the home repository (`sous:ready`, plus `repo:<name>` on a
shared tracker, or `./sous run <issue>` there), and `npm install` in `.sous/` restores a local engine
for authoring.

### By hand

From the repository root:

```
npm install -D sous-factory
npx sous init
```

`sous init`:

1. copies a starter bundled with the package into `.sous/`, the default
   unless `--starter` names another (refuses a non-empty `.sous/` unless
   `--force`);
2. writes `.sous/.gitignore` with `logs/`, `runs/`, `locks/`, `worktrees/` and `node_modules/`,
   and `engine: ^<version>` of the engine that ran it into `.sous/sous.yaml`;
3. installs the skills `.sous/skills/INSTALL` lists (one `<name>` or
   `<name> model-invocable` per line) into the skills folder of every agent
   provider the flows name: `.claude/skills/` for `claude`, `.agents/skills/`
   for `codex`, `opencode` and `copilot`, the folder all three read
   (`.claude/skills/` alone
   when there are no flows). An entry
   names the starter's own `skills/<name>` first and the skill of that name
   the package ships second, so a starter overrides an engine skill by
   carrying a folder of its name; the package ships `sous-run`. Each
   listed folder is copied whole; for an entry marked `model-invocable` the
   `disable-model-invocation:` line of `SKILL.md` and the
   `allow_implicit_invocation:` line of `agents/openai.yaml` are dropped, so
   a run can call it. A starter without `skills/INSTALL` installs no skill;
   an entry naming a folder of neither, or a skill folder the repository
   already has, stops init before it writes anything (`--force` replaces
   such a folder whole). `/sous-plan` and `sous-run` are among the default
   starter's listed skills, `sous-run` alone the minimal starter's; a
   package skill is installed from the package and not copied into
   `.sous/skills/`;
4. runs `npm install` in `.sous/`;
5. prints the checklist, without the items whose files the starter does
   not have.

Two starters are bundled; `--starter <name>` picks one:

| Starter | Holds | Pick it when |
| --- | --- | --- |
| `default` (no `--starter`) | the `task`, `feature` and `bench` flows, twelve steps, the plan prompt, templates, the vendored skills, `/sous-plan`, the INSTALL list with `sous-run`, the tests | you want a working factory: plan an issue, build, review, fix and merge it |
| `minimal` | the `bench` flow with its module step `hello-world` and agent steps `tell-a-joke` and `remember`, the INSTALL list with `sous-run`, the tests, a README on adding a step and a flow | you mean to write your own flows and steps from the start; planning is the default's opinion and is left out |

`--starter <dir>` copies any other folder instead. A value with no `/`
that does not start with `.` is a bundled starter's name, and an unknown
one is refused with the names of the bundled ones; reach a folder in the
current directory as `./<dir>`.
`--no-install` stops after step 3: no `sous` wrapper, no `npm install`, a
definitions-only `.sous/` for a home repository's engine to run. A path
argument (`sous init --no-install ../api`) initialises that repository
instead of the current one, and the checklist ends with the `repos:` entry
to add to the current one, the home repository.

What the repository looks like afterwards:

```
your-project/
├── .claude/skills/<name>/        # every skill .sous/skills/INSTALL lists, sous-plan and the package's sous-run among them; installed by init
├── .agents/skills/<name>/        # the same for codex, opencode and copilot, only when a flow names one of them
├── specs/<id>-<slug>/spec.md     # written by /sous-plan; the specsDir setting, ../specs from .sous
└── .sous/
    ├── .gitignore                # written by init: logs/, runs/, locks/, worktrees/, node_modules/
    ├── sous.yaml                 # settings: tracker, baseBranch, branch, lifecycle, dirs
    ├── sous                      # wrapper: cd here and `npx sous "$@"`
    ├── package.json              # depends on sous-factory; typecheck and test scripts
    ├── node_modules/             # the engine, installed by init  (gitignored)
    ├── tsconfig.json             # for the steps and tests
    ├── vitest.config.ts
    ├── flows/
    │   ├── task.yaml             # one issue: init → check-issue → plan → implement → review ⇄ fix → sync → review-full → merge
    │   ├── feature.yaml          # an issue with sub-issues: the same, per sub-issue, then as a whole, landed through a pull request
    │   └── bench.yaml            # smoke test: hello-world → tell-a-joke → remember; writes nothing
    ├── steps/
    │   ├── _shared.ts            # helpers the steps share; not a step
    │   ├── init/                 # each step: step.yaml, README.md, and run.ts (module)
    │   ├── next-work/            #   or prompt.md (+ eval.ts, prepare.ts) for an agentic step
    │   ├── close-work/
    │   ├── implement/
    │   ├── review/               # with findings.ts, the review helpers
    │   ├── fix/
    │   ├── verify/               # eval.ts: CHECKS, the project's commands
    │   ├── sync-resolve/
    │   ├── merge/
    │   ├── pull-request/         # feature's last step: a GitHub PR through gh, needs remote:
    │   ├── hello-world/
    │   ├── remember/             # eval.ts rejects once: the retry must recall a word from the resumed session
    │   └── tell-a-joke/
    ├── skills/                   # vendored skills (VENDORED.md names source and license) and sous-plan/; INSTALL lists what init installs, sous-run from the package
    ├── prompts/plan.md           # the procedure /sous-plan follows; ADAPT notes mark what to change
    ├── templates/                # spec.md, spec-amendment.md, child.md, task.md: the shapes the prompts write
    ├── test/                     # the project's step and flow tests, over sous-factory/testing
    ├── worktrees/<branch>/       # the run's worktree, created at the first run (gitignored)
    ├── logs/<id>/                # one agent log per iteration             (gitignored)
    ├── runs/<id>/                # session.json and events.jsonl per issue (gitignored)
    └── locks/<id>.lock           # pid and issue of a running sous run; removed when it ends (gitignored)
        locks/repo.mutex          # held by the run working on the shared checkout (merge), seconds at a time
```

The settings `*Dir` keys move these folders; the defaults are what the
tree shows.

### The checklist, item by item

```
init: still to do by hand:
  1. .sous/steps/verify/eval.ts: fill CHECKS
  2. .sous/sous.yaml: tracker, baseBranch, branch template, lifecycle; engine: names the engines these definitions run on
  3. .sous/flows/*.yaml: agent models and allowedLabels; create the labels on the tracker
  4. .sous/prompts/plan.md: follow its ADAPT notes; it speaks to the tracker through sous issue and writes the shapes in .sous/templates/
  5. cd .sous && ./sous validate && npx vitest run; then ./sous run <issue> --flow bench
```

1. **`steps/verify/eval.ts`.** `CHECKS` is the list of commands that
   decide whether an implementation passes; the diff that selects them is
   taken against `ctx.baseBranch`. Until `CHECKS` is filled, every verify passes and
   writes `WARN: no checks configured` into its log, so the gap is visible
   in `sous status` and the UI. See [how-to 13](#13-change-the-check-commands).
2. **`sous.yaml`.** The `tracker:` block (init writes `type: github`
   with `repo` read from the checkout's origin when it is a github.com
   `owner/name`, else the `owner/name` placeholder to replace; `type: beads` for bd), `baseBranch`, the `branch` template for run branches, `lifecycle`
   (whether the run itself claims and closes the issue). `engine:` is
   written by init as a caret on its own version; widen it when the
   definitions are known to run on more. See
   [chapter 9](#9-settings-sousyaml).
3. **Flows.** Every agentic entry names an `agent: { kind, model }`; pick
   the models you have access to. `allowedLabels` decides which issues a
   flow accepts: `type:task` and `type:bug` for `task`, `type:feature` for
   `feature`. On GitHub, create those labels (`gh label create type:task`,
   and so on); bd needs none, the tracker derives them from the bead type.
4. **`prompts/plan.md`.** The plan prompt carries `<!-- ADAPT: … -->`
   notes naming what is repository-specific: rule files, the spec folder,
   the kinds. Apply each and delete the note. The prompt speaks to the
   tracker only through `sous issue` ([chapter 12](#12-cli)), which runs
   against the configured tracker, so it plans the same on `github`,
   `beads`, `local` and a module of your own. The shapes it writes, the spec and
   the issue bodies, are the files under `templates/`.
5. **Verify.** `./sous validate` checks every flow and step; the tests
   walk the flows over fakes; `bench` is a flow that runs one module step
   and two agent steps, one of them resumed, without touching the issue or
   the code.

After `--no-install` item 5 reads `SOUS_ROOT=<path>/.sous sous validate`,
then `sous run <name>#<issue> --flow bench` in the home repository,
and a line says that `package.json` serves the editor and the tests.

## 2. Engine, project, UI

| Part | Contents | Lives in |
| --- | --- | --- |
| Engine | executor, CLI, trackers, sandbox, run record, `sous-factory/testing` | the npm package `sous-factory` |
| Project | `sous.yaml`, `flows/`, `steps/`, `skills/`, `prompts/`, tests | `.sous/` in your repository |
| UI | `sous ui`, the run viewer; over `repos:` every listed repository's runs ([how-to 21](#21-multi-repo-setup)) | bundled into the package under `dist/ui/` |

The engine never imports the project. It reads `sous.yaml`, loads the
flows from YAML and your steps and tracker module through `tsx`, so a
project needs no build step. Steps reach the engine through
`import … from "sous-factory"`.

**The starter is optional.** `sous init` copies `starters/default`: three
flows (`task`, `feature`, `bench`), twelve steps, the vendored skills, the
plan prompts and the tests. It is a working factory for a repository
tracked on GitHub or in bd, and the recommended beginning. Nothing in the engine depends on
it:

- Keep the delivery flows and change the steps they use: `implement`,
  `review`, `fix` are prompts and an eval each; `verify` is a list of
  commands.
- Drop what you do not need. `bench` and its three steps are a smoke test;
  `next-work` and `close-work` only serve `feature`. `check-issue` runs
  after `init` in `task` and after `next-work` in `feature`, before
  anything is planned or built: to drop it, delete its entry and point the
  step before it at the one after.
- Write your own flows from your own steps. A flow needs an `entry` and
  steps that route to `done`; `init` and `merge` are starter steps, not
  engine features. To begin there rather than delete your way to it,
  `sous init --starter minimal` copies `starters/minimal`: the `bench`
  flow, its three steps, an INSTALL list naming the package's `sous-run`
  and the tests, nothing of the plan phase.

**The rule that draws the line.** The engine is what a second starter
with a different philosophy would not need to change; a starter is one
opinion about planning and delivery. The engine holds the CLI, the ports
and their adapters, the executor and `ctx`, the run record, the skill
installer, and a skill that uses only engine surface (`sous-run`); a
starter holds the flows, steps, prompts, templates, verify checks, the
vendored skills and `sous-plan` with its plan procedure. Two consequences:
a session reaches the tracker through `sous issue`
([chapter 12](#12-cli)), never through a sheet; a convention a starter's
templates define (a body section such as `## Acceptance criteria`) is read
on the starter's side, never hard-wired in the engine.

**Upgrading the engine** is `npm update sous-factory` in `.sous/`. Your
`.sous/` files are not touched; a new starter version changes nothing in
a project that already has one. Diff `node_modules/sous-factory/starter/<name>/`
(`default` or `minimal`) against your `.sous/` when you want to pick up starter changes.

## 3. Your first run

```
cd .sous
./sous validate                 # every flow, every step, sous.yaml
./sous run <issue id> --flow bench   # hello-world (a module), tell-a-joke (an agent)
./sous status <issue id>
```

`bench` has `lifecycle: steps`, so it reads the issue and writes nothing
to the tracker; it commits nothing either. Its agent step runs once and
costs one short model call.

Then a real task. Label an issue `type:task`, and:

```
./sous run <issue id> --flow task
```

What happens, in order: the issue is claimed (`sous:running` on GitHub), a
worktree is opened on `feature/<id>-<slug>`, the spec is read from
`specs/<id>-*/spec.md` in that worktree (the issue itself serves as the
spec until one is written), `init` checks the issue is open,
`check-issue` checks the issue against the code and stops the run with its
evidence when the issue is already fixed or rests on a false premise, `plan`
derives a spec from the issue when the branch has none and stops with its
open questions when it may not decide alone, `implement` builds and commits, `review` judges the diff, `fix` addresses
findings, `sync` brings the base branch in, `review-full` judges the whole
branch, `merge` squashes it onto the base branch, and the issue is closed.
If the base branch moved after the last `sync` (another run merged in the
meantime), `merge` lands nothing and the flow goes back to `sync`
(`resync: ${{ true }}` on the `merge` entry, with a route on `result.output.stale`).
`merge` never pushes unless its entry names a remote: with `push: origin`
it fast-forwards the base branch from `origin` before the freshness
check, so commits landed there count as a moved base, and pushes the base
branch to `origin` after the squash. A local base that diverged from the
remote's fails the step before anything is squashed; a failed push keeps
the squash locally, fails the step with the push error and says so on the
issue. The starter flows carry the line commented out.

**The `feature` flow ends in a pull request** instead of `merge`; it
needs `remote:` in `sous.yaml` ([chapter 9](#9-settings-sousyaml)) and an
authenticated `gh`, and the `pull-request` step fails with a message
naming the setting without it. The first visit pushes the branch, opens a
squash PR against the base branch, titled with `merge`'s message
(`feat(#N): <title>`), whose body is what `merge` would have commented
(the sub-issues and the minor review findings) under `For #N.` with no
closing keyword; it turns on squash auto-merge when the repository allows
it, comments the URL on the issue and answers `open`, which the flow
routes to `blocked` with `kind: decision` ([6.2](#62-done-and-blocked)):
the run waits, "awaiting review: <url>". Every later visit, a re-entry by
`sous watch`'s re-check, `<labels>:ready` or `sous run`, reads the PR
through `gh`, on the repository of the remote's URL (`--repo`, the host
kept for GitHub Enterprise; a URL naming none fails the step), and
answers in this order:

| PR | Answer | `feature` routes to |
| --- | --- | --- |
| merged (auto-merge or by hand) | `merged`: the local base branch fast-forwarded from the remote under `ctx.repoLock` (refused as `merge` refuses a dirty, diverged or switched checkout), sandbox, worktree and branch removed, `sous:merged` set, the merge comment posted | `done` |
| closed without merge | `closed`, "PR closed without merge: <url>" | `blocked` (fix) |
| the branch has commits the PR lacks (a fix round, a sync) | pushed to the same PR, `open` | `blocked` (decision) |
| the newest review requesting changes, not answered before in this run (by its id, whatever head it was left on) | `changes`, `review` = that review's body, then `path:line body` per review comment, `reviewId` = its id | `fix-review-full`, with the review as its `input` |
| merged, but the local branch holds commits the merged head lacks (commits made after the merge) | `unlanded`, nothing cleaned up | `blocked` (fix) |
| conflicts with the base branch | `stale`, after the local base branch is fast-forwarded from the remote under `ctx.repoLock`; `open` when the branch already holds that base (GitHub's merge state lags behind a push) | `sync`, then `review-full` and back |
| approved, no auto-merge request | squash-merged through `gh pr merge --squash`, then as merged; `open` with gh's error and the URL when GitHub refuses (checks pending or red, an out-of-date branch, branch protection) | `done`; `blocked` (decision) on a refusal |
| approved, auto-merge pending | `open`, "approved, auto-merge pending: <url>" | `blocked` (decision) |
| anything else (no verdict, plain comments) | `open`, "awaiting review: <url>" | `blocked` (decision) |

A review already answered stays on the PR until the reviewer writes
again, so a fix round that refuted it and committed nothing leads to
`open`, not to a second round. A rerun after a crash catches up: an open
PR no earlier answer of the run names gets auto-merge, the link on the
issue and `autoMerge`; a merged PR whose branch is already gone gets
only the label and the merge comment. The step never force-pushes,
rebases or deletes the remote branch, so whatever a human pushed to the
PR branch stays. `task` keeps the local squash in `merge`.

Watch it in a second terminal with `./sous status <id>` or in the browser
with `./sous ui`. The UI lists every run, draws the flow with the visited
steps coloured, and opens any step's visits, agent log and output; in a
home repository it lists the runs of every repository it serves
([how-to 21](#21-multi-repo-setup)).

**When a run stops `blocked`**, the issue gets a comment with the step,
the eval's last log and the worktree path. Open the worktree, fix what the
log says, and run `./sous run <id>` again: the run re-enters
the step at its eval, so a manual fix moves it on without an agent call.
`--restart` throws the run record, worktree and branch away and starts
over.

---

# Part II: Concepts and reference

## 4. Concepts

| Term | Meaning |
| --- | --- |
| Step | A folder `<stepsDir>/<name>/` with `step.yaml`: declared inputs, a prompt or a module, an optional `prepare` and `eval`. A step never names another step. |
| Flow | `<flowsDir>/<name>.yaml`: an `entry` and a list of entries, each using a step with its own `with:`, `agent` and `routes`. The same step may be used by several entries. |
| Visit | One pass through an entry. Loops are routes back to an earlier entry. |
| Envelope | What a step returns: `{ summary, commits, output, skills? }`. `output` follows the step's `run.output` schema. |
| Work item | The item on the bench (`ctx.work`): the run's issue, or a sub-issue a module put there. `steps.<id>` is scoped by it. |
| Run record | `<runsDir>/<issue id>/session.json` (control state) and `events.jsonl` (what happened). |

**The GitHub Actions analogy.** A flow is a workflow, a step an action, a
visit a job run; `with:` wires inputs the same way, and the project owns
its flows while the engine owns none. The analogy stops at three places.
Routes carry conditions and may point backwards, so a flow is a graph
with loops, not a list. An eval judges each visit and a failed eval
retries the agent in the same session before the routes are consulted.
And a run has a work item: a module may put a sub-issue on the bench, and
`steps.*` then counts visits per item, which is how review rounds are
capped per sub-issue.

**From idea to merge.** Plan with a human, then run without one:

1. `/sous-plan [#id]` in Claude Code: an interactive session that
   clarifies the idea, writes `specs/<id>-<slug>/spec.md`, and for a
   feature files sub-issues with acceptance criteria and blockers. Without
   an id it creates the issue first. Issues are filed as you approve them;
   the spec is committed only after an explicit GO.
2. `./sous run <id>`: the factory runs the issue through the flow its
   labels pick ([6. Flows](#6-flows)).

## 5. Steps

```yaml
name: <step>                       # required; the folder name
description: …
inputs:                            # names the prompt or module may use
  topic: { required: true, description: "…" }   # required defaults to true
  checks: { prompt: false, description: "…" }   # read by prepare or eval only; no placeholder needed
prepare:                           # optional, prompt steps only
  module: ./prepare.ts
  output: { type: object, … }      # JSON Schema of prepare's output
run:
  prompt: prompt.md                # an agentic step …
  output: { type: object, … }      # … with the JSON Schema of `output`
  # or: module: ./run.ts           # a deterministic step; output schema optional
  # or: shell: "npm run count"     # a deterministic command; output schema optional
eval: ./eval.ts                    # or { shell: "npm test" }; optional
maxIterations: 3                   # agentic default 3
loop: true                         # false: a failed eval routes instead of retrying
```

- **Kinds.** `run.prompt`: agentic, the flow entry must name an `agent`.
  `run.module`: deterministic, runs once. `run.shell`: a deterministic
  command, runs once; a `step.yaml` alone is the whole step. Exactly one
  of the three. No `run` but an `eval`: eval-only, the eval is the work.
  Neither is an error.
- **Shell run.** The command runs through `ctx.exec` in the worktree, as
  a shell eval does: the project's environment underneath, ended with the
  run on Ctrl-C, no timeout. The envelope is `{ summary: <the command>,
  commits: [], output: { stdout, stderr, code, json? } }`: `json` is
  stdout parsed when the whole of it parses as JSON (`3` from `wc -l`
  gives `json: 3`, and `stdout` keeps the text). A non-zero exit is not a
  failure: the visit passes unless an eval fails it, and the routes
  decide, `when: result.output.code !== 0`. `run.output` is checked as a
  JSON Schema and documents the shape; it is not applied, as for a
  module. No `prepare`. The command gets inputs as variables, never
  spliced into its text: `SOUS_INPUT_<NAME>` per wired input, `NAME` in
  upper snake case (`diffRange` is `SOUS_INPUT_DIFF_RANGE`), the value as
  a template renders it (objects and arrays as JSON); an unwired optional
  input is absent. The run's facts come as `SOUS_WORKTREE`,
  `SOUS_REPO_ROOT`, `SOUS_SPEC_DIR`, `SOUS_BRANCH`, `SOUS_BASE_BRANCH`,
  `SOUS_ISSUE_ID`, `SOUS_ISSUE_REF`, `SOUS_WORK_ID` and `SOUS_WORK_REF`. A
  resumed run runs the command again, so it should be idempotent.
- **Prompt.** Markdown with `{{input}}`, `{{ctx.*}}` and `{{prepared.*}}`
  placeholders ([chapter 7](#7-variables-and-expressions)). Every
  `{{input}}` must be declared and every input used, unless the input
  says `prompt: false`. An unwired optional input and a missing prepared
  value render empty. `` !`cmd` `` is rejected.
- **Eval.** Judges the visit: `{ ok, log }`. A failed eval retries the
  agent in its session with the log ([chapter 8](#8-execution)); without
  an eval a step always passes. `{ shell }` is ok iff the command exits
  0, log = stdout + stderr.
- **Prepare.** Runs once per visit before the prompt is rendered and
  decides when the agent runs: `{ agent: "always" | "on-fail" | "never",
  reason?, output }`. `output` fills `{{prepared.*}}` and reaches the eval
  and the routes as `prepared`. `always`: the agent starts now. `on-fail`:
  the eval runs first, as iteration 0, and the agent starts only if it
  fails, with the eval log appended to its prompt. `never`: the eval runs
  once without a result and the visit routes on it; for a step whose eval
  cannot fail after this prepare and that has no prompt for a repair.
- **Paths and imports.** Paths come from `ctx` (`ctx.worktree`,
  `ctx.repoRoot`, `ctx.specDir`), never from the process directory, which
  is wherever the command was started. `sous-factory` in a step, eval,
  prepare or tracker module is always the engine running the command,
  whatever version the repository's own `node_modules` holds, and the
  same module instance the engine uses, so an error the engine throws is
  `instanceof SousError` in the step; other packages resolve through the
  repository's install.
- **ES modules.** Steps, evals, prepares and tracker modules are ES
  modules: `.sous/package.json` carries `"type": "module"`, as the
  starter's does. Without it they load as CommonJS, where `sous-factory`
  cannot be found; `sous validate` reports a missing `package.json` or
  `"type"` as an error.

### 5.1 Signatures

```ts
import type { RunFn, PrepareFn, EvalFn } from "sous-factory";

type RunFn     = (ctx: Ctx, inputs: Inputs) => Promise<Envelope | void>;
type PrepareFn = (ctx: Ctx, inputs: Inputs) => Promise<{ agent: "always" | "on-fail" | "never"; reason?: string; output: unknown }>;
type EvalFn    = (ctx: Ctx, inputs: Inputs, result?: Envelope, prepared?: Prepared) => Promise<{ ok: boolean; log: string }>;
```

`inputs` are the resolved `with:` values. `result` is the envelope of the
agent, the module or the shell command; it is absent after a
module that returned nothing, an eval-only step, and in an eval that runs
before any agent. A
module and a prepare may assign `ctx.work` (a new work item, a new scope),
assign `ctx.specDir`, and call `ctx.workDone(commits)`; the engine records
them after the call.

### 5.2 `sous-factory` exports

- `sous-factory`: the types above, `Ctx`, `Envelope<Output>`,
  `Prepared<Output>`, `EvalResult`, `Inputs`, `Issue`, `Work`, `Git`,
  `Tracker`, `TrackerFactory`, `TrackerEnv`, `Event`; `SousError`;
  `loadFlow`, `loadStep`, `validateProject`, `renderGraph`.
- `sous-factory/testing`: in-memory fakes and the harness
  ([how-to 22](#22-test-steps-and-flows)).

## 6. Flows

```yaml
allowedLabels: [type:task, type:bug]          # optional: issues without one of these are refused
lifecycle: steps                             # optional: overrides the setting; this flow then never claims or closes an issue
entry: draft
steps:
  - id: draft
    uses: write-draft                         # a step name under stepsDir
    agent: { kind: claude, model: claude-opus-5-5 }   # or { kind: codex, model: … }, { kind: opencode, model: <provider>/<model> }, { kind: copilot, model: … }
    resume: ${{ steps.draft?.session }}       # optional: an agent session to continue
    with:
      topic: ${{ ctx.work.ref + " " + ctx.work.title }}
    maxIterations: 2                          # optional override; also loop
    routes:
      - to: check
        when: res.ok
      - to: blocked
        else: true
```

`<flowsDir>/<flow>.yaml` is a flow named `<flow>`. `allowedLabels`
decides which issues go through it:

```
./sous run 42 --flow task     # the flow named
./sous run 42                 # the flow the labels pick
```

**Which flow an issue goes through.** Without `--flow`, `sous run <issue>`
picks the one flow whose `allowedLabels` include one of the issue's
labels (in the starter, its `type:*` label). Only flows that declare
`allowedLabels` take part. No such flow, or several, is an error (exit 2)
that names the issue's labels, or the flows and whether the issue carries
several `type:*` labels or several flows declare the same one; nothing
starts. `sous watch` picks with the same rule and skips the issue with
the same message. A flow without `allowedLabels`, such as `bench`, is
never picked: it runs only when named, `sous run <issue> --flow bench`,
and then takes any issue. A flow named with `--flow` that declares
`allowedLabels` refuses an issue carrying none of them (exit 2), so an
issue cannot go through a flow meant for another kind of issue.

### 6.1 Entry fields

| Field | Meaning |
| --- | --- |
| `id` | Unique in the flow; the key of `steps.<id>`. |
| `uses` | A step folder name, never a path. |
| `agent` | Required for an agentic step, rejected otherwise. Step files name no model. |
| `with` | Input values. `${{ expr }}` as the whole value keeps its type; inside text it is stringified (objects as JSON). Required inputs must be present, unknown ones are an error. |
| `resume` | Expression yielding an agent session id: the first iteration continues that session. |
| `routes` | Ordered `{ to, when }`; first match wins. The last route must be unconditional (no `when`, or `else: true`), unless every `when` is `true`. Quote conditions containing `: `, `[` or `#`. A route to `blocked` may add `kind: fix` (the default) or `kind: decision` ([6.2](#62-done-and-blocked)). |

### 6.2 `done` and `blocked`

Reserved targets. `done` ends the run. `blocked` stops it for a human:
the step stays current, the lifecycle marks the issue blocked with a
comment, the worktree is kept. An agentic step that exhausts
`maxIterations` goes to `blocked` without consulting its routes.

A route to `blocked` says what the human is asked to do with `kind:`:

```yaml
    routes:
      - to: blocked
        when: steps["pull-request"].output.state === "open"
        kind: decision                        # fix (the default) or decision
```

- `fix`, the default and what an exhausted step always is: something went
  wrong and needs a hand. The run line is `blocked in <step> after
  <duration>, <cost>` at warn, `sous run` exits 1, `sous status` lists the
  issue as `blocked` among those needing attention, the run viewer shows
  "Blocked" in red, and the comment reads `Blocked in <step> after N
  iterations` with the last eval, the worktree and how to resume.
- `decision`: the run did its work and waits for a verdict taken
  elsewhere (a review, an approval). The run line is `waiting in <step>
  after <duration>, <cost>` at info, `sous run` exits 0, `sous status`
  lists the issue as `waiting`, apart from those needing attention, the
  run viewer shows "Waiting" in amber, and the comment reads ``Waiting in
  `<step>`: <the step's last summary>``, then the pushed branch (or the
  worktree when nothing was pushed), then how it resumes: `sous watch`
  re-checks it every `recheckMinutes` minutes
  ([chapter 9](#9-settings-sousyaml)), and `<labels>:ready` or `sous run
  <issue>` re-enter it now.

Both kinds set `<labels>:blocked`, keep the worktree and re-enter the
same way; the kind belongs to the block, not to the issue, so a later
block of the same run may be the other kind. A block whose kind and
comment text equal those of the run's last posted block posts no new
comment; the state label is set again all the same. `validate` refuses
`kind` on a route to anything but `blocked`, and any value but `fix` and
`decision`.

### 6.3 Validation

`sous validate` (and every `run`) checks `sous.yaml` and every flow: ids
unique, every target exists, every entry reachable and `done` reachable,
steps load, schemas are valid JSON Schema, placeholders match inputs,
`{{prepared.x}}` names a `prepare.output` property, `with` and `agent`
fit the step, no two inputs of a shell step share a `SOUS_INPUT_*` name, every expression compiles, the routes end in a fallthrough,
and a tracker module builds. Every error is listed as `<file> [<id>]:
<rule>: <message>`; exit code 2.

## 7. Variables and expressions

What each part of a step, and each flow expression, can use. **Prompt**
means a `{{…}}` placeholder; anything else reaches a prompt only through
an input wired in `with:`. **Modules** are `run.module` and `prepare`;
both get `(ctx, inputs)`. **Eval** gets `(ctx, inputs, result, prepared)`.
**Flow** means `with:` / `resume:` (`${{ }}`) and `when:`; these are plain
JavaScript, compiled once, not sandboxed.

| Variable | Content | Prompt | Modules | Eval | Flow |
| --- | --- | --- | --- | --- | --- |
| inputs | the entry's `with:` values | `{{name}}` | `inputs` | `inputs` | — |
| `ctx.issue` | run target `{ id, ref, title, body, labels }`; `id` is the tracker's own, `ref` how it writes it in text (`#96`) | `{{ctx.issue.id}}`, `{{ctx.issue.ref}}` | ✓ | ✓ | ✓ |
| `ctx.work` | work item `{ id, ref, title, body }` | `{{ctx.work.id}}`, `{{ctx.work.ref}}` | ✓ assignable | ✓ | ✓ |
| `ctx.worktree` | absolute worktree path | `{{ctx.worktree}}` | ✓ | ✓ | ✓ |
| `ctx.spec` | the spec as markdown: `spec.md` from the spec folder in the worktree as it stands when the step starts, else the issue's title and body | `{{ctx.spec}}` | ✓ | ✓ | ✓ |
| `ctx.specDir` | spec folder, relative to the repository | `{{ctx.specDir}}` | ✓ assignable | ✓ | ✓ |
| `ctx.templatesDir` | absolute `templates/` path: the shapes a prompt writes (`spec.md`, `child.md`, `task.md`) | `{{ctx.templatesDir}}` | ✓ | ✓ | ✓ |
| `ctx.flow`, `ctx.branch`, `ctx.previous` | flow name, run branch, entry visited before | — | ✓ | ✓ | ✓ |
| `ctx.baseBranch` | the `baseBranch` setting ([chapter 9](#9-settings-sousyaml)): the branch the worktree forks from, which the starter flows sync from, review against and merge onto | — | ✓ | ✓ | ✓ |
| `ctx.remote` | the `remote` setting ([chapter 9](#9-settings-sousyaml)): where a blocked run's branch is pushed; undefined when unset | — | ✓ | ✓ | ✓ |
| `ctx.iteration` | iteration of the visit (0: re-entry eval) | — | — | ✓ | `when` |
| `ctx.readFile(path)`, `ctx.repoFiles(paths)` | worktree files; `repoFiles` gives `### <path>` + content | — | ✓ | ✓ | ✓ |
| `ctx.exec(cmd, opts?)` | `{ code, stdout, stderr }` in the worktree; never throws | — | ✓ | ✓ | — |
| `ctx.workDone(commits)` | marks the work item done in the run record | — | ✓ | — | — |
| `ctx.git`, `ctx.tracker` | git and issue-tracker ports | — | ✓ | ✓ | — |
| `ctx.repoRoot`, `ctx.workProgress`, `ctx.events`, `ctx.sandbox` | checkout, progress per work item, event log, sandbox | — | ✓ | ✓ | — |
| `ctx.repoLock(fn)` | runs `fn` as the only run on the repository checkout; a check and the change it guards belong in one call | — | ✓ | ✓ | — |
| `prepared` | `{ agent, reason?, output }` of the visit's prepare | `{{prepared.<field>}}` of `output` | returned by prepare | 4th argument | `when` |
| `result` | the visit's envelope `{ summary, commits, output }` | — | returned by run | 3rd argument | `when` |
| `res` | `{ ok, log }` of the visit's final eval | — | — | returned | `when` |
| `steps.<id>` | latest visit in this scope: `{ visits, ok, log, output, commits, session, prepared, costUsd, costUnknown }` | — | — | — | ✓ |
| `steps.<id>.costUsd` | US dollars of every agent call of the step in this scope, over all visits and iterations; `undefined` until a call reported a cost | — | — | — | ✓ |
| `steps.<id>.costUnknown` | the step's agent calls in this scope that reported no cost (`costUsd` is then a lower bound); `0` until one did not | — | — | — | ✓ |

Assigning `ctx.work` or `ctx.specDir`, and calling `ctx.workDone`, is
recorded only from a module. An unvisited `steps.<id>` is `undefined`
(use `?.`).

**Scope.** `steps.*` holds the visits of the current work item only, so
`steps.<id>.visits` counts the visits per work item, e.g. review rounds
per sub-issue. `costUsd` and `costUnknown` accumulate the same way, while
`ok`, `log`, `output` and `commits` show the latest visit. A module that assigns `ctx.work` switches the scope; scopes
are never deleted.

**Elsewhere.** `branch:` in `sous.yaml` sees `issue` `{ id, title }` (the
id made branch-safe) and `slug`. The environment variable `SOUS_ROOT` sets
the project root ([chapter 12](#12-cli)).

## 8. Execution

Per visit: evaluate `with:`; for a module step run it, then its eval. For
a prompt step: run `prepare` (if any); on `never` evaluate once and route;
on `on-fail` evaluate first and route if it passes; otherwise render the
prompt, then agent → eval until the eval passes or `maxIterations` is
reached, each retry in the same agent session with the eval log. An agent
started after a failed eval without a session to resume gets the eval log
appended to its prompt. Then record the visit and take the first matching
route.

### 8.1 Agent failures

Output that does not match the schema gets one in-session correction
request. A second failure, or a failed agent process (non-zero exit, idle
timeout), is a failed iteration: it counts against `maxIterations` and is
retried also with `loop: false`.

### 8.2 Output contract

The engine appends to every prompt: answer with one `<result>{ summary,
commits, output }</result>` block, `output` matching the printed
`run.output` schema. An envelope that still carries the retired `skills`
list is accepted and the list ignored. Retry and correction prompts are engine templates.

### 8.3 Sandbox and logs

`sous run` opens one sandbox per run: a git worktree under
`.sous/worktrees/` on the run's branch (slashes become dashes), reused when
the branch is already checked out there. A branch checked out anywhere else,
the primary checkout say, is refused: sous never runs an agent outside its
own worktree. There is no container: the agent CLI and the eval commands
are host processes in the worktree, each in its own process group so an
interrupt ends them with what they started. Closing the sandbox removes a
clean worktree and keeps one with changes of any kind; a worktree that an
earlier step or a crashed run already removed is not an error, for
`close()` or for the merge step's clean-up, so a flow may remove the
worktree before `merge` and a crashed `merge` can be rerun. A command that
cannot start because its working directory is gone says so in its error.
An agent call that prints
nothing for `idleTimeoutSeconds` is terminated and counts as a failed
process, unless a complete `<result>` envelope had already arrived: then
the envelope is judged by the step's eval like any other. A provider's
stream also says when the answer is finished (Claude's `result` line,
Codex's `turn.completed`, Copilot's `result`; OpenCode has none and its call ends when the
process exits); the process then gets five seconds to exit by
itself and is stopped after that, and the call succeeds whatever exit
code the stop produced. Such a call ends with outcome `ok` and `stopped:
"after-answer"` on its `iteration.agent.end` event, and its log with the
line "stopped after its answer". Every agent call logs to
`<logsDir>/<issue>/<spanId>-<scope>-<step>-<n>.log`: the agent's prose and
one line per tool call, not the raw stream; the event log records the path.

### 8.4 Log levels

`sous run <issue> --log <level>` chooses how much the run prints while it
proceeds. The levels, from least to most:

| Level | Shows |
| --- | --- |
| `error` | a run that crashed: `crashed in <step>: <error>` |
| `warn` (also `quiet`) | the above, a run that blocked as a fix (`blocked in <step> after <duration>, <cost>`) or was interrupted (`interrupted in <step>`), and an agent call whose output did not validate or whose process failed |
| `info` (the default) | the above, `starting` or `resuming` the issue at a step in its worktree, the spec source, `<step>: start` per step, `<step> -> <next> (<duration>, <cost>)` per transition, `done in <duration>, <cost>`, a run that blocked as a decision (`waiting in <step> after <duration>, <cost>`), and the final line naming the outcome |
| `debug` | the above, the run start (flow, sha, pid, host, spec source, resume point), each `prepare` verdict, each iteration's start (agent, model, resumed) and end (commits, cost, stopped after its answer), each eval verdict, and each envelope summary with the eval's log tail when it failed; from the adapters, each tracker request by its verb and issue (`gh issue view 83`, `gh api POST repos/acme/web/issues/83/sub_issues`, `bd update bd-a3f8`) and each agent process before it starts (`agent claude <model>`, with `, resuming session <id>` when it resumes one) |
| `trace` | the above, and from the adapters each git command (`git rev-parse HEAD (in <dir>)`), each host command an eval, a shell step or the agent runs (`exec <command> (in <dir>)`), and each line the agent writes to its log as it is written |

Without `--log`, the `SOUS_LOG` environment variable sets the level, and
without that it is `info`. An unknown name in either is refused with the
usage line and the known names. A home repository's `sous run name#issue
--log <level>` passes the flag on to the engine it starts. A transition
of a step that ran no agent (merge, sync) carries the step's summary:
`merge -> done (12 s): squashed 3 commits as a1b2c3d, pushed main to
origin`. A duration is whole seconds under a minute and whole minutes
from there; the cost is left out when the step reported none, and ends
in `+` when an agent call reported no cost.

Every line starts with the local date and time and a space
(`2026-12-14T14:02:31 implement: start`). `error` and `warn` lines go to
stderr, the rest to stdout, so `sous run 83 >progress.log` still shows
on the terminal what went wrong. A refusal (usage, validation, unknown
flow, lock held, engine range, restart cancelled) is the command's
answer and goes to stderr as it is, without a stamp.

The lines about a run's moments are rendered from its events
(`runs/<issue>/events.jsonl`) by one renderer: the event is the record,
the line a view of it, so a moment is never described twice and a
moment that should be shown gets an event first. `sous status` and the
viewer read the same events.

The `debug` and `trace` lines from the adapters are diagnostics, not
moments: each adapter that starts a process logs it at its one choke
point (the git command helper, the host exec, each tracker's request
helper, the agent runner), never where it is called. The event log, the
agent log files and the local issue tracker only write files and log
nothing. `sous watch` hands its level to the trackers it polls, so
`sous watch --log debug` shows each tracker request; of a run it
starts it shows the lines rendered from the run's events, not the
run's adapter lines, which only `sous run` in a terminal prints.

### 8.5 Skills

Prompts reach a skill the way its author wrote it: "call the Skill tool
with "tdd"", which finds the copy `sous init` installed into the agent's
skills folder. Skills that call each other do so the same way, so the
vendored text needs no translation and a prompt changes only to override
what a skill does. The agent log shows every call as one line,
`Skill(tdd)`; the engine does not check which skills an agent used.

Four vendored skills are marked user-invoked upstream
(`disable-model-invocation: true`), and the Skill tool refuses those
unless the human typed `/<name>`. An entry of `skills/INSTALL` marked
`model-invocable` is therefore installed without that line of its
`SKILL.md` front matter and without the `allow_implicit_invocation:` line
of its `agents/openai.yaml`, so a headless step and the `/sous-plan`
session can call it; everything else is copied byte for byte, and
`.sous/skills/` keeps the verbatim upstream text.

A personal skill beats a project skill of the same name: Claude Code
loads `~/.claude/skills/<name>` instead of the `.claude/skills/<name>`
`sous init` installed, so a hand-copied `tdd` in the home directory is
what "call the Skill tool with "tdd"" reaches, not the pinned copy.
Plugin skills never conflict, since their names carry the plugin's
prefix; install Matt Pocock's skills for your own sessions as the plugin
rather than as copies under `~/.claude/skills/`. `sous validate` checks
the skills `skills/INSTALL` lists and prints two warnings, neither of
which changes its exit code: `warning: ~/.claude/skills/<name> shadows
.claude/skills/<name>; Claude Code prefers the personal copy` for a
listed skill the home directory also holds, and `warning:
.claude/skills/<name> missing; run sous init` for a listed skill absent
from the skills folder of an agent the flows name (`.agents/skills/` for
Codex, OpenCode and Copilot). It resolves each entry as init does, the project's
`skills/<name>` first and the package's skill second, and warns about an
entry neither holds. Without a list it says nothing about skills.

Among the skills it installs, `sous init` puts two of sous's own into `.claude/skills/`:
`/sous-plan` ([how-to 17](#17-adapt-the-plan-phase)), from the starter, and
`sous-run`, from the engine package (a starter overrides it by carrying a
`skills/sous-run/` folder), the bridge between a Claude Code session and
the CLI. The model invokes
`sous-run` when the human talks about the factory or a run in plain words
(or as `/sous-run <words>`); it reads `sous status --json` or `sous status
<issue> --json` and serves four intents: status in one fixed layout (mode,
daemon and UI lines, the table, the notes), starting a run of an issue
named in the same turn (`<name>#<issue>` in a home when the number is
ambiguous), explaining a blocked run with its two ways out (fix in the
worktree, or amend with `/sous-plan`, then run again), and a report of
runs, steps, time, cost and where the time went; on an explicit ask it
also hands an issue to the daemon with `sous issue ready <issue>`, and it
reads an issue's blocked comment with `sous issue view <issue> --json`,
on any tracker. It never runs `sous run` for an issue not named in the same
turn, never pushes, never edits a worktree, never closes an issue, never
sets a label other than ready and never runs `sous watch`.

## 9. Settings: `sous.yaml`

Every key but `engine` and `tracker` has a default; those two are
required by `sous validate`, `sous run` and `sous watch` (`sous status`
and the run viewer read a project without them), and unknown keys are an
error.

```yaml
engine: ^0.9.0                                    # the engines these definitions are written for; sous init writes it
baseBranch: main
remote: origin                                    # a blocked run pushes its branch here, a re-entry fast-forwards from it; unset: none
branch: feature/${{ issue.id }}-${{ slug }}       # JS over issue { id, title } and slug
lifecycle: core                                   # core: the run claims, blocks and closes its issue; steps: steps do all writes
idleTimeoutSeconds: 1800                          # agent idle timeout
recheckMinutes: 10                                # sous watch re-checks this machine's decision blocks this often; 0: never
uiPort: 4680                                      # sous ui on 127.0.0.1:<uiPort>; one per project on a machine, --port wins
tracker:                                          # where this repository's issues live; no key has a default
  type: github                                    # github, beads, local, or the path of a project module
  repo: acme/api                                  # github: owner/name of the repository the issues live in; local: dir
  shared: false                                   # true when the tracker holds the issues of several repositories
  labels: sous                                    # sous:running / sous:blocked by the run, sous:merged by merge or pull-request
name: api                                         # this repository in repo:<name> labels; unset: origin's repo part, else the folder
repos: { api: ../api }                            # the repositories sous run and sous watch serve from here; unset: this one
specsDir: ../specs                                # spec folders: <specsDir>/<issue>-<slug>/
flowsDir: flows
stepsDir: steps
skillsDir: skills
templatesDir: templates                           # the shapes the prompts write: spec.md, child.md, task.md
logsDir: logs                                     # gitignored
runsDir: runs                                     # gitignored
```

Folders are relative to `.sous/`; `repos` paths to the repository
([how-to 21](#21-multi-repo-setup)). `engine`, `tracker`, `name`,
`remote` and `repos` have no default; `engine` and `tracker` are required.

**The `tracker:` block.** `type`, `shared` and `labels` are required, and
so is the type's location: `repo: owner/name` for `github`, `dir` (relative
to `.sous/`) for `local`, nothing for `beads`, which takes the checkout. A
module type takes whatever further keys it documents under the same
block. Each missing key is refused with a message naming it; `repo:
owner/name`, the placeholder `sous init` writes for a checkout without a
github.com `owner/name` origin, counts as missing. The checkout's origin is never used at run
time.

`shared` says whose issues the tracker holds. `shared: false`: this
repository's alone, so an issue it lists runs here and needs no label.
`shared: true`: several repositories' issues (a planning tracker), so an
issue runs in the repository its one `repo:<name>` label names, and one
without is skipped with `tracker <location> is shared; add repo:<name>`.
`labels` is the prefix of `<labels>:ready`, `<labels>:running` and
`<labels>:blocked`. `sous watch` applies this rule, and so does `sous run`
in a home repository; `sous run <issue>` in a repository without `repos:`
runs the issue it is given whatever its labels
([how-to 20](#20-run-as-an-automated-loop), [how-to 21](#21-multi-repo-setup)).

A `sous.yaml` from before the block is refused with one message per old
key; the 0.9.0 section of the changelog shows the move.

Models, caps and commands live in flows and steps, not here.

`engine` is a semver range, read with npm's semantics, naming the engine
versions the project's flows, steps and prompts were written for. `sous
init` writes a caret on the exact version that ran it (`^0.9.0`), which on
0.x keeps the minor, as the changelog breaks per minor. A prerelease
engine is compared by its version: `1.3.0-rc.1` satisfies `^1.2.0`,
`1.2.0-rc.1` does not. The key is required. `sous run` and `sous watch`
refuse a repository whose key is missing, is no semver range, or names
a range the running engine does not satisfy, with exit 2 before taking a
lock; the message names the key and the line to add (`engine: ^<the
running version>`), or the value. A home repository's own `sous.yaml`
needs the key too. Over `repos:` the daemon skips an entry it would
refuse and says why once, and `sous run` in the home repository refuses
an issue routed to that entry with the same reason. `sous validate`
reports a missing key or a value that is not a range as an error, and in
a home repository every listed repository it would refuse; `sous ui`
shows such a repository as an error row. `session.json` records the
engine version that last started the run, and `sous status` shows it.

`baseBranch` is what every run's worktree forks from. Flows, modules and
evals read it as `ctx.baseBranch` ([chapter 7](#7-variables-and-expressions)):
the starter's sync, review-full and merge entries and the verify eval take
it from there, so changing the setting is all a project on another base
branch does.

`remote` names a git remote of the checkout (`origin`). With it, a blocked
run's branch leaves the machine and comes back
([chapter 11](#resume-and-interrupts)): the run pushes it on the way into
`blocked`, and the next run of the issue fetches it and fast-forwards the
worktree before the first step, so the spec can be amended, a test fixed
or a commit pushed from anywhere. Steps read it as `ctx.remote`,
undefined when unset. Unset, nothing is pushed or fetched. The starter's
`merge` step keeps its own `push` input for the base branch; its
`pull-request` step, the last of the `feature` flow, needs the setting
and pushes the run branch and opens the PR there
([chapter 3](#3-your-first-run)).

`recheckMinutes` (a whole number, default 10) is how often `sous watch`
re-checks the runs on this machine blocked as a decision
([6.2](#62-done-and-blocked)): it sets `<labels>:ready` on each such issue
that is open, carries `<labels>:blocked` (not `ready` or `running`) and
whose lock no live run holds, so the ordinary ready path re-enters it and
the step reads what changed. A run blocked as a fix and a run recorded on
another machine are never touched. `0` turns the re-check off.

## 10. Trackers

The tracker is where issues come from and where the run's state goes. The
engine talks to it through one port, `Tracker`, which steps reach as
`ctx.tracker`:

| Method | Meaning |
| --- | --- |
| `getIssue(id)` | `{ id, ref, title, body, labels, state, kind? }`; `kind` is `feature`, `task` or `bug` where the tracker records one of them. `id` is the tracker's own id; `ref` is how it writes it in text. An id the tracker has no issue under throws `IssueNotFoundError` (exported by `sous-factory`), or any error whose `code` is `"ISSUE_NOT_FOUND"`; `sous run` in a home repository counts only that as a miss and stops at any other error. |
| `children(parent)` | Ids of the native children, open and closed, in the order work should pick them. |
| `parent(id)` | Id of the native parent, or `undefined`. |
| `blockers(id)` | Ids of the issues still open that must close before `id` may start. |
| `claim(id, { branch })` | The run on `branch` works on the issue; idempotent for the same run. |
| `block(id, comment)` | The run stopped and needs a human. |
| `close(id, comment?)` | Close the issue. |
| `setStateLabel(id, label)` | Add `label` and remove every other label with the same `<prefix>:`. |
| `comment(id, body)` | A comment. |
| `isClosed(id)` | Whether the issue is closed. |
| `list({ labels })` | Every open issue carrying every label in `labels`, as `getIssue` returns them, in ascending numeric id order (`9` before `10`, `bd-9` before `bd-10`). |
| `create({ title, body, kind })` | A new open issue of that kind; returns its id. |
| `createChild(parent, { title, body, blockedBy })` | A new open task linked as `parent`'s child the way the tracker links children, blocked by `blockedBy`; returns its id. |
| `setKind(id, kind)` | Replace the kind. |
| `setBody(id, body)` | Replace the body. |
| `addLabel(id, label)` / `removeLabel(id, label)` | Add or remove one label, creating it where the tracker needs labels to exist first. |
| `setBlockers(id, ids)` | Replace the blocker list. |
| `comments(id)` | The comments, oldest first, as `{ at, body }` (`at` an ISO time). |

`claim`, `block` and `close` are the run's lifecycle
([chapter 11](#11-run-record-lifecycle-resume)); `setStateLabel` and
`comment` are what steps use for everything else, such as the
`sous:merged` label the `merge` and `pull-request` steps set. The authoring verbs, from
`create` to `comments`, are what `sous issue` runs
([chapter 12](#12-cli)).

### Built-in trackers

**`github`**. Issues are read with `gh issue view` and listed
with `gh api --paginate` over the open issues with the labels, every page,
pull requests left out; children are
native sub-issues ordered by number, and blockers are GitHub's native
issue dependencies (the issue's "blocked by" list, read and written
through the `dependencies/blocked_by` endpoints); the body is never read
for either. A dependency on an issue of another repository reads back as
`owner/repo#n`, and `isClosed()` asks that repository about it.
`claim` sets `<labels>:running`, `block` sets `<labels>:blocked`
and comments, `close` closes (`<labels>` is `tracker.labels`). Labels are
created on first use. `#96` and `96` name the same issue. `tracker.repo`
(`owner/name`, required) is addressed on every call (`-R owner/name`, and
the path of each `gh api` endpoint); the checkout's origin is never
asked, so a repository whose issues live in another one names that one
([how-to 21](#21-multi-repo-setup)). The kind is the `type:<kind>` label,
which `create` and `setKind` set, removing any other `type:*` label.
`createChild` creates a `type:task` issue, links it as a native sub-issue
of the parent and records each blocker as a dependency; `setBlockers`
adds the missing dependencies and removes the extra ones; `addLabel`
creates a missing label first (an existing one keeps its colour);
`comments` reads the issue's comments.

**`beads`** (`bd`). `sous run <bead-id>`. Issues are read live with
`bd show --json` and listed with `bd list --label …` (the `type:*` and
`bead:*` labels sous adds are matched after bd answers); an epic's beads are its children, by priority then age;
`blocks` edges are the blockers; bd's own labels are kept and a
`type:<issue_type>` label is added so `allowedLabels` match without
labelling by hand. `claim` is `bd update --claim` under an actor that names
the run's branch, so two runs never take the same bead; `close` is `bd
close`; comments go to `<runsDir>/<id>/comments.md`, since bd has none,
and `comments` reads that file back. The kind is the bead's issue type, an
epic a feature: `create` makes a bead of that type (`bd create --type`,
a feature as an epic) and `setKind` changes it (`bd update --type`).
`createChild` makes a task under the parent (`bd create --parent`,
without copying the parent's labels) and adds a `blocks` dependency per
blocker (`bd dep add`); `setBlockers` adds and removes `blocks`
dependencies until they are the given ids, leaving the parent link alone.
`setBody` writes the body as the description and clears design,
acceptance criteria and notes, so the body reads back as written;
`addLabel` and `removeLabel` edit bd's own labels.

**`local`**. Issues as files for a repository whose tracker sous must not
touch: `tracker: { type: local, dir: issues, shared: false, labels: sous }`, one `<id>.json` per issue with
`{ id, title, body, labels, state }` and optional `children` and
`blockedBy` id lists; comments are appended to `<id>.comments.md` and
`comments` reads them back from its `## <ISO time>` headings; `list` scans
the folder. The kind is the `type:<kind>` label, which `setKind` replaces.
`create` writes the next free integer id; `createChild` writes the child
with its `blockedBy`, a `type:task` label, and appends it to the parent's
`children`. Nothing leaves the machine.

`beads` and `local` cannot follow a blocker in another repository: an
`owner/repo#n` in `blockedBy` makes `blockers()` fail with an error naming
it, and `sous watch` skips the issue saying so.

### Writing a tracker module

Any other `tracker.type` is a path relative to `.sous/`, loaded like a
step module. Its default export is a `TrackerFactory`:

```ts
// .sous/trackers/jira.ts
import type { Tracker, TrackerFactory } from "sous-factory";

const factory: TrackerFactory = (options, env) => {
  // options: the tracker: block of sous.yaml; env: { root, repoRoot, runsDir, labelPrefix } (labelPrefix is tracker.labels)
  const project = String(options["project"] ?? "");
  const tracker: Tracker = {
    getIssue: async (id) => { /* GET /issue/<id> */ return { id, ref: id, title: "…", body: "…", labels: ["type:task"], state: "open" }; },
    children: async () => [],
    parent: async () => undefined,
    blockers: async () => [],
    claim: async () => undefined,
    block: async (id, comment) => { /* transition + comment */ },
    close: async (id) => { /* transition */ },
    setStateLabel: async () => undefined,
    comment: async (id, body) => { /* POST /issue/<id>/comment */ },
    isClosed: async (id) => false,
    list: async ({ labels }) => [], /* search open issues carrying every label */
    create: async ({ title, body, kind }) => { /* POST /issue */ return "CA-1"; },
    createChild: async (parent, { title, body, blockedBy }) => { /* POST /issue with a parent link and blocker links */ return "CA-2"; },
    setKind: async (id, kind) => undefined,
    setBody: async (id, body) => undefined,
    addLabel: async (id, label) => undefined,
    removeLabel: async (id, label) => undefined,
    setBlockers: async (id, ids) => undefined,
    comments: async (id) => [], /* [{ at: "2026-12-05T10:00:00Z", body: "…" }] */
  };
  return tracker;
};

export default factory;
```

```yaml
# sous.yaml
tracker: { type: trackers/jira.ts, shared: false, labels: sous, project: CA }
```

`sous validate` builds the module and lists any port method it lacks.
The engine parses no issue text: parent and blockers are tracker data on
every built-in tracker, and a body's sections mean what a starter's
templates say they mean, to the starter alone.

## 11. Run record, lifecycle, resume

### Run record

`session.json` (schema 9) holds what a run needs to continue: `current`,
`previous`, `work`, `scopes` (the `steps.<id>` records per work item),
`workProgress`, `history`, `iterations`, `blocked`, `blockedKind` (`fix`
or `decision`, while blocked), `lastBlock` (the kind and text of the last
block comment posted, so an unchanged one is not posted again), `closed`
(the lifecycle has closed the issue of a finished run) and `engine` (the
version of the engine that last started it). Each step record
carries `costUsd` (absent until an agent call reported a cost) and
`costUnknown`, cumulative over the step's visits like `visits`, and
`summary`, the summary of the visit's last envelope. A file of another
schema is an error, not a migration. Every checkpoint is written beside
the file and renamed into place, with the previous one kept as
`session.json.bak`, so a crash mid-write never leaves a run that cannot
continue.

`events.jsonl` is append-only observability: `run.start/end`,
`span.open/close` (one span per visit), `prepare.start/end`,
`iteration.agent.start/end`, `iteration.eval.start/end`, `output`, and,
with a `remote` set, `branch.push` and `branch.sync`. The `run.end` of a
blocked run carries the block's `kind` (`fix` or `decision`; absent in
older logs, which read as `fix`), which the renderer, `sous status`, the
run viewer and the daemon take it from.
`branch.push` (`remote`, `branch`, the pushed `sha`, `error` when the push
failed) prints `pushed <branch> to <remote>` at info, a failure at warn.
`branch.sync` (`remote`, `branch`, `outcome`, `heads.local` and
`heads.remote`) prints `fast-forwarded <branch> from <remote>` at info,
the `level` and `missing` outcomes at debug and `diverged` at warn.
`sous status` and `sous ui` fold it into a timeline; the `skills` events
an older engine wrote are skipped.
`iteration.agent.end` carries the call's `usage` and its `costUsd` when
the agent CLI reported one; a call that reported none has no `costUsd`,
never `0`. The timeline sums each span and each run segment from these.

**What a run costs.** The figure is the agent CLI's own, never computed
by sous: Claude and OpenCode report cost, Codex and Copilot do not. The
Claude CLI reports `total_cost_usd` for every call, OpenCode the cost of
each step (sous keeps the last step's); Codex reports tokens only, and
Copilot neither tokens nor cost. What it means depends on the plan the CLI runs
under: with an API key it is what the call is billed, under a subscription
it is the CLI's estimate, not a bill. `sous status` prints `cost $x.xx` on each step and
run line, `$x.xx+` when some calls reported no cost (a lower bound), and
nothing when none did. `sous ui` shows the same strings: each agent
iteration's cost after its token counts, a `Cost` column in the run's
step table, and the run's total beside its duration, whose `+` says on
hover how many calls reported no cost. A flow caps a loop by money with
`when: steps.fix.costUsd > 20`, the way `steps.fix.visits >= 3` caps it
by rounds.

### Lifecycle

The lifecycle is what the engine writes to the run's issue, under
`lifecycle: core`: it claims the issue when the run starts (GitHub:
`<prefix>:running`; bd: `--claim`), marks it blocked with a comment on
`blocked`, and closes it on `done`. `lifecycle: steps` turns all of that
off and leaves the tracker to steps, which reach the same calls as
`ctx.tracker.claim`, `block` and `close`. A flow may set its own
`lifecycle:` (the `bench` flow uses `steps`, so trying it on an issue
changes nothing). Everything else on the tracker, such as the
`<prefix>:merged` label the `merge` and `pull-request` steps set through
`ctx.tracker.setStateLabel`, is a step's doing.

### Resume and interrupts

- Running the same command again continues the run at `session.current`.
  After `blocked` the step re-enters at its **eval** with a fresh counter,
  so a manual fix in the worktree moves the run on without an agent call.
  If that eval still fails, the visit starts over as a **new attempt**:
  `prepare` runs again, the prompt is rendered again from the current
  inputs (edited spec, edited issue body), and it goes to a fresh agent
  session with `resume:` honoured as on a first visit. The old session and
  its eval log are not reused; what that session believed is what blocked
  the run. `visits` is not counted again.
  After a crash or Ctrl-C the step re-enters with the counter kept and
  continues the same attempt: eval first, then the recorded session gets
  the retry prompt.
  A prompt step without an eval passes that check only when its result
  was recorded; with neither, the agent runs again. Only a result the
  agent actually answered in this visit counts: a failed iteration records
  none, and a new visit starts without the previous visit's.
- With `remote:` set, the branch leaves the machine on `blocked`: the run
  pushes it to the remote (never forced) before the blocked comment, under
  either lifecycle, and the comment names `<remote>/<branch>`. A failed
  push leaves the run blocked as it is, and the comment carries git's
  error. The re-entry after a block asks the remote for the branch and
  fast-forwards the worktree before the step's eval, so what a human
  pushed from elsewhere is what the run continues on. Three outcomes: the
  remote has no such branch, or it is level with or behind the worktree:
  nothing changes and the run goes on; the worktree was behind: it is
  fast-forwarded and the run goes on; the two diverged (each holds commits
  the other lacks): nothing changes, no step runs, and the run ends
  blocked again with a comment naming both heads, to be reconciled by
  hand. A first start and the rerun of a crashed run neither push nor
  fetch. A remote that cannot be reached on re-entry fails the run before
  any step, leaving it blocked for the next try.
- `ctx.spec` is resolved from the worktree when each step starts (one
  file read, no tracker call), and `ctx.work` from the tracker at every
  start, so a spec written by the `plan` step or edited on the branch,
  and an edited issue, reach the next step or run without a restart.
- A run that reached `done` but could not close its issue (the tracker
  was down) closes it on the next `sous run` of the issue, without
  redoing any work.
- A recorded `prepare` result is reused after a crash, never run twice in
  one attempt. Re-entry after `blocked` forgets it and prepares again.
- Ctrl-C or SIGTERM stops the agent and any running command with it,
  writes `run.end` (`interrupted`), releases the lock and exits 130 / 143.
- `--restart` deletes run record, worktree and branch after a
  confirmation and starts at the entry.
- One run per issue at a time: `.sous/locks/<id>.lock` holds pid and
  issue. Runs on different issues go in parallel, each in its own worktree
  and branch; start each with its own `sous run`. A stale lock is reported
  and removed by hand. Parallel runs share the base-branch checkout that
  `merge` squashes into. In `task`, a `merge` that finds
  base commits its branch lacks lands nothing and routes back to `sync`
  (`resync: ${{ true }}`; blocked after three such visits), so only
  synced, checked and reviewed code lands. The check and the squash run
  under `ctx.repoLock` (`.sous/locks/repo.mutex`), so two merges never
  interleave: the second waits, then sees the base move and routes back
  to `sync`. With `push: <remote>` the fast-forward from the remote and
  the push run inside the same lock. The `pull-request` step's
  bookkeeping on a merged PR (the base branch fast-forwarded from the
  remote, the worktree and branch removed) takes the same lock. A stale
  `repo.mutex` from a crashed run is taken over.
- Modules should be idempotent; they run again on re-entry.

## 12. CLI

```
sous init [--starter <name|dir>] [--force] [--no-install] [<path>]  # copy a starter into .sous/ (of <path>), npm install, install the skills skills/INSTALL lists, print the checklist; --starter: default (bundled, without the flag), minimal (bundled) or a folder; --no-install: definitions only
sous run <issue | name#issue> [--flow <name>] [--restart] [--log <level>]  # validate, then start or continue; <issue> is the tracker's id (96, #96, a bead id), passed on as typed but for one leading #; name#issue, in a home repository (repos:) only: that entry's tracker alone; --log: quiet, error, warn, info, debug or trace, SOUS_LOG without it, info without that (8.4)
sous status [<issue>] [--json]        # the factory overview, or one issue's session facts and timeline; --json: the same as one JSON document
sous issue view <issue> [--json]      # ref, title, state, kind, labels, parent, children, open blockers, comments, body; --json: the same as one object
sous issue create --title <t> --kind feature|task|bug [--body-file <f>] [--repo <name>]  # a new issue; prints its ref
sous issue child <parent> --title <t> [--body-file <f>] [--blocked-by <issue>]...  # a new task under <parent> with its blockers; prints its ref
sous issue edit <issue> [--body-file <f>] [--kind <k>] [--blocked-by <issue>]...  # replace the body, the kind, the blockers: only what a flag names
sous issue label <issue> [--add <l>]... [--remove <l>]...  # add and remove labels
sous issue ready <issue>              # set <labels>:ready, for sous watch to pick up
sous graph <flow>                     # Mermaid diagram from the YAML
sous validate                         # sous.yaml, every flow and step, the tracker module
sous watch [--once] [--interval s] [--log <level>]  # start ready issues unattended, one run per repository at a time, showing each run's progress (how-tos 20, 21)
sous ui [--port n]                    # the run viewer on 127.0.0.1:4680, or the uiPort of sous.yaml; every listed repository's runs over repos: (how-to 21)
```

`sous run` takes the flow the issue's labels pick ([6. Flows](#6-flows))
unless `--flow` names one. `sous status` without an issue prints the
factory overview: the single repository or the home's entries with their
trackers, whether a daemon and the run viewer are up, and one row per
running, blocked, crashed, interrupted, unreadable (a run record this
engine cannot load) and ready issue, then, under
`waiting on a decision`, each run blocked as a decision with the state
`waiting` (`--json` lists it among the runs with that state). It reads the
tracker only for titles and ready issues, says so in a note when an
entry's tracker is not built or does not answer, still printing the
other entries, and writes nothing. `sous status <issue>` reads the run
folder offline; only when there is none under the id as typed does it ask
the tracker for the id it resolves to, so a short id finds the run `sous
run` recorded under the tracker's full id. The starter's `.sous/sous` wrapper runs the installed `sous` from any
directory. The project root is `SOUS_ROOT`, else the cwd when it is named
`.sous`, else `<cwd>/.sous`; the repository is its parent. Exit codes: 2
bad arguments, validation errors, an issue no flow or several flows
accept, or an issue the named flow's `allowedLabels` refuse; 1 blocked as a fix, crashed, lock held or flow mismatch; 0 done or blocked as a decision; 130/143
interrupted. `sous watch --once` exits 0 after its pass, 1 when the
tracker could not be asked; `sous watch` exits 130/143 on a signal and 1
when another one is live ([how-to 20](#20-run-as-an-automated-loop)).

`sous issue` is the configured tracker for a planning session or a skill,
which cannot call the engine's adapters: one command family on every
tracker instead of each tracker's own CLI. `<issue>` takes the forms
`sous run` takes (`12`, `#12`, and `name#12` in a home repository) and is
found the same way. A body comes from `--body-file <f>`, or from stdin
with `--body-file -`; there is no inline body flag. `create` and `child`
print the new issue's ref alone on stdout (`#12`, or `name#12` in a home
repository) so a prompt can capture it. In a home repository `create`
needs `--repo <name>` and, on a shared tracker, labels the issue
`repo:<name>`; `child` copies the parent's `repo:*` label; `--repo` is
refused in a single repository. Every input is checked before anything is
written: an unknown issue, a missing `--title` or `--kind`, a kind outside
the three, or a `--blocked-by` naming an unknown issue exits 1 with one
line on stderr. The engine range gates it as it gates `sous run`. Every
verb works on the `github`, `beads` and `local` trackers.

---

# Part III: How-tos

Each recipe names the files to touch, shows the change, and ends with how
to check it. All paths are under `.sous/`.

## 13. Change the check commands

**When:** after `init`, and whenever the build changes.

**Files:** `steps/verify/eval.ts`.

```ts
export const CHECKS: readonly Check[] = [
  { command: "npm test" },
  { command: "npx tsc --noEmit", dir: "web", when: "web" },
  { command: "./gradlew build", dir: "infra", when: "infra" },
];
```

A check runs in the worktree root, or in `dir`. A check with `when` runs
only when `git diff --name-only <ctx.baseBranch>...HEAD` touches that folder,
so unrelated runs stay fast. Checks run in order and stop at the first
failure; the eval's log is a transcript (`$ cmd (exit n)` and the
output), which is what the agent gets back on a retry.

`implement`, `fix` and `sync-resolve` all use this eval (`eval:
../verify/eval.ts` in their `step.yaml`), so one list serves all three.

**Check:** `./sous validate`; `npx vitest run test/verify.test.ts`. The
starter's flow tests copy the steps with `npm test` filled in
(`test/checked-steps.ts`), so they keep passing whatever you put here.

## 14. Change the agent or model per step

**When:** a cheaper model for the smoke test, a different vendor for the
reviewer, a new model name.

**Files:** `flows/*.yaml`. Steps never name a model; the flow entry does.

```yaml
  - id: review
    uses: review
    agent: { kind: codex, model: gpt-5.5 }      # was claude; the reviewer is now a second opinion
```

`kind` is `claude`, `codex`, `opencode` or `copilot`; the CLI of that name must be
on the `PATH`. The `model` is handed to the CLI unchanged: for `opencode`
it is OpenCode's `provider/model` form (`anthropic/claude-sonnet-4-5`), or
`provider/model#variant` for a model variant (`openai/gpt-5#high`). Mixing vendors per entry is the point: the step that implemented
and the step that reviews need not share a model. `maxIterations` and
`loop` can be overridden per entry too.

**Check:** `./sous validate`, then `./sous run <issue> --flow bench` with the
model you changed.

## 15. Add a step

**When:** a new kind of work in a flow.

### A module step

`steps/changelog/step.yaml`:

```yaml
name: changelog
description: Append the work item to CHANGELOG.md and commit.
inputs:
  entry: { required: true, description: "one line for the changelog" }
run:
  module: ./run.ts
  output:
    type: object
    required: [sha]
    properties:
      sha: { type: string }
```

`steps/changelog/run.ts`:

```ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunFn } from "sous-factory";

export default (async (ctx, inputs) => {
  const file = join(ctx.worktree, "CHANGELOG.md");
  writeFileSync(file, `- ${String(inputs["entry"])}\n${readFileSync(file, "utf8")}`);
  await ctx.git.add(ctx.worktree, ["CHANGELOG.md"]);
  const sha = await ctx.git.commit(ctx.worktree, `docs: changelog for ${ctx.work.ref}`);
  return { summary: `changelog: added ${ctx.work.ref}`, commits: [sha], output: { sha } };
}) satisfies RunFn;
```

A module gets the whole `ctx` ([chapter 7](#7-variables-and-expressions)):
the worktree, `ctx.git`, `ctx.tracker`, `ctx.exec`. It runs once per visit
and should be idempotent, since a resumed run calls it again.

### A shell step

`steps/count-todos/step.yaml`, the whole step:

```yaml
name: count-todos
description: Count the TODO lines under a folder.
inputs:
  dir: { required: false, description: "folder to search, default src" }
run:
  shell: 'grep -r TODO "${SOUS_INPUT_DIR:-src}" | wc -l'
```

The flow routes on what it printed. `wc -l` prints a number, so it is
also `result.output.json`:

```yaml
- id: count-todos
  uses: count-todos
  with: { dir: web/src }
  routes:
    - to: blocked
      when: result.output.code !== 0
    - to: clean-todos
      when: result.output.json > 0
    - to: review
      else: true
```

A script that prints one JSON line, `{"count": 3}`, is read as
`result.output.json.count`. The input reaches the command as
`SOUS_INPUT_DIR`, never as text in the command line.

### A prompt step with an eval

The starter's `tell-a-joke` is the smallest example: `prompt.md` with
`{{topic}}`, a `run.output` schema the agent must answer in, and
`eval.ts` checking what a schema cannot. The prompt names the task, the
rules (`do not touch GitHub`, `never push`) and the skill to follow,
"call the Skill tool with "<skill>""; the output contract is added
by the engine, so the prompt does not repeat it.

```ts
// eval.ts
import type { Envelope, EvalFn } from "sous-factory";

export default (async (_ctx, _inputs, result) => {
  if (result === undefined) return { ok: false, log: "no answer" };
  const { lines } = (result as Envelope<{ lines: string[] }>).output;
  return lines.length === 2 ? { ok: true, log: "two lines" } : { ok: false, log: `expected 2 lines, got ${lines.length}` };
}) satisfies EvalFn;
```

The log is what the agent reads on a retry: say what to fix.

### A prepare that decides when the agent runs

`sync-resolve` shows the pattern: `prepare.ts` merges the base branch
itself and returns `{ agent: "always", output }` on a conflict, `{ agent:
"on-fail", reason, output }` after a merge that moved HEAD, so the eval runs
the checks first and the agent repairs only when they fail, and `{ agent:
"never", reason, output }` when nothing came in. The eval reads
`prepared.output` to know what to check. Declare `prepare.output` in `step.yaml`;
its properties are `{{prepared.*}}` in the prompt and `prepared.output.*`
in the routes.

**Check:** a step folder needs `step.yaml` plus a `README.md` in the
starter's format (one table, one paragraph; `test/prompts.test.ts` pins
that). `./sous validate` loads every step a flow uses. Test the module
alone with `ctxOf` ([how-to 22](#22-test-steps-and-flows)).

## 16. Add or change a flow

**When:** a new kind of run, or a different order of the same steps.

### A `hotfix` flow from `task`

Copy `flows/task.yaml` to `flows/hotfix.yaml`, keep `init → implement →
review ⇄ fix → merge`, and drop `sync`/`review-full`:

```yaml
allowedLabels: [type:hotfix]
entry: init
steps:
  - id: init
    uses: init
    routes:
      - to: implement
  - id: implement
    uses: implement
    agent: { kind: claude, model: claude-opus-5-5 }
    with:
      task: ${{ ctx.work.ref + " " + ctx.work.title + "\n\n" + ctx.work.body }}
      divergence: ""                       # no check-issue in this flow, so nothing diverges
    routes:
      - to: review
  - id: review
    uses: review
    agent: { kind: claude, model: claude-opus-5-5 }
    with:
      diffRange: '${{ steps.implement.commits[0] ? steps.implement.commits[0] + "^..HEAD" : ctx.baseBranch + "...HEAD" }}'
      criteria:  ${{ ctx.work.body }}
    routes:
      - to: merge
        when: res.ok
      - to: blocked
        when: steps.review.visits >= 3
      - to: fix
        else: true
  - id: fix
    uses: fix
    agent: { kind: claude, model: claude-opus-5-5 }
    resume: ${{ steps.fix.session ?? steps.implement.session }}
    with:
      input:     ${{ steps.review.log }}
      inputKind: review
      diffRange: '${{ steps.implement.commits[0] ? steps.implement.commits[0] + "^..HEAD" : ctx.baseBranch + "...HEAD" }}'
    routes:
      - to: review
  - id: merge
    uses: merge
    with:
      baseBranch: ${{ ctx.baseBranch }}
      mergedLabel: sous:merged
    routes:
      - to: done
```

`sous run <id>` runs a `type:hotfix` issue through it; `sous graph hotfix` draws it.

### A step between review and merge

Add an entry and point the previous one's route at it:

```yaml
  - id: review
    routes:
      - to: changelog          # was merge
        when: res.ok
      …
  - id: changelog
    uses: changelog
    with:
      entry: ${{ ctx.work.ref + " " + ctx.work.title }}
    routes:
      - to: merge
```

### Capping a loop

A loop is a route back; `steps.<id>.visits` counts the visits of that
entry for the current work item, so a cap is a route with a condition
placed before the loop's route:

```yaml
      - to: blocked
        when: steps.review.visits >= 3
      - to: fix
        else: true
```

**Check:** `./sous validate` reports an unreachable entry, a missing
target, a route list without a fallthrough and an input not wired.
`test/flows.test.ts` walks the delivery flows over fakes; add a scenario
for a new flow the same way.

## 17. Adapt the plan phase

**When:** after `init`, and when the repository's rules or layout change.

**Files:** `prompts/plan.md` (the procedure `/sous-plan` follows, the
same for every tracker: each verb it uses in bold is defined once, in its
inputs, as the `sous issue` command that does it), `templates/`
(`spec.md` and `spec-amendment.md`, the headings every step reads by
name; `child.md` and `task.md`, the issue bodies, `## What to build` and
`## Acceptance criteria`, which implement and review receive verbatim;
the parent and the blockers of a child are tracker data, given to
`sous issue child`), `skills/sous-plan/SKILL.md` and its
installed copy `.claude/skills/sous-plan/SKILL.md` (which only starts
the prompt).
[`PLAN-SKILL-FLOW.md`](PLAN-SKILL-FLOW.md) draws the procedure as one
diagram, step by step.

The prompt carries `<!-- ADAPT: … -->` notes at every repository-specific
point: the rule files to read, the `specs/` folder (the `specsDir`
setting), the kinds and what they mean for the landing commit, the body
sections the steps parse. Apply each and delete the note;
`test/prompts.test.ts` requires the prompt to name the vendored skills it
sends the session to, to define every bold verb as a `sous issue`
command, and to run no `gh` or `bd` command of its own.

What the procedure does, in order: resolve the issue (or create it), check
the preconditions, decide the target from the run state (a running issue
refuses, a blocked one with its worktree here amends on the branch, no run
amends the base), pick create or amend mode from the spec folder in the
target, clarify, write or amend the spec, reconcile a feature's existing
children into the child shape and draft the missing slices (or set a task's
acceptance criteria), then the GO gate, the commit and the repo label. A rerun on a planned
issue with no new scope changes nothing and commits nothing, which is what
makes the skill safe to call twice and lets it bring a hand-filed feature
into shape.

In a home repository the session first asks which `repos:` entry the
work targets; that checkout then holds the spec, the commit and the
settings, and its `.sous/sous.yaml` names the tracker. In a home the
session runs `sous issue` and `sous status --json` with the home's
`.sous/sous`, from the home's checkout, naming the entry (`--repo <name>`
on `create`, `<name>#<id>` elsewhere), since the entry's checkout has no
engine. On a shared tracker (`tracker.shared: true`),
the issue and every child carry exactly one `repo:<name>` label
(`sous issue create` and `child` set it; at GO the session sets it on an
existing issue that lacks it), which tells `sous watch`, and
`sous run` in a home repository, which repository runs the work ([how-to 21](#21-multi-repo-setup)):
the repository's own name, or the chosen entry's. On a repository's own
tracker (`shared: false`) the session sets no `repo:*` label: the tracker
already says where the issue runs. A feature's children carry the
parent's label; work spanning
repositories is an epic, which the procedure does not plan. A second gate
follows: the session asks once whether the work may start now,
recommending yes. On a yes it sets `sous:ready` on the issue itself (never
on a feature's children, which the feature flow picks itself), creating
the label where the tracker needs it, so `sous watch` picks the issue up;
on a no the report names `sous:ready` as the manual step beside
`./sous run`. The session runs no `sous` command but `sous issue` and
`sous status --json`, which it reads beside the state labels for the run
state, since bd marks a running bead by its claim and not by a label.

The spec format is `templates/spec.md`: the headings, and under each a
placeholder saying what the section holds and who writes it. The plan
prompt, the `plan` step (through `ctx.templatesDir`) and the tests all
read it and explain no section of their own, so a section changes there
and nowhere else. The plan session writes
`spec.md`; a run reads it from its worktree at the start of every step into
`ctx.spec`, committed or not. The first run forks the branch from the
local base, so a spec pushed from another machine reaches it only after a
pull. When the plan phase wrote none, the task flow's `plan` step derives
one from the issue; a feature's `ctx.spec` is then the issue's title and
body. `review-full` judges against `ctx.spec`, so a spec written in any
format the prompt asks for reaches the reviewer unchanged. To change a
spec of a blocked run, edit it in the worktree (or run `/sous-plan` again,
which amends it there) and run the issue again.

The run adds one section of its own: `## Decisions`, at the end of the
file. The `implement` and `fix` steps may append lines there and may
touch nothing else under the spec folder: one line per choice a reviewer
could read as a departure from the spec, or per finding the fix refutes,
with its reason, committed with the code. The reviewer judges the line
instead of the departure, so the trace of what the run decided travels
with the branch and lands with the merge. `check-issue` adds a line there
too when part of the issue is false but its defect is real: what the issue
claims, what the code shows, and why; with no `spec.md` on the branch yet
it hands the lines to `plan`, which writes them into the spec it derives.
In the feature flow, which has no `plan`, `implement` gets the lines as
its `divergence` input and the child's `review` gets them as a
`## Decisions` section after the child's body, its criteria.
Everything above that section stays the plan session's.

**Check:** `npx vitest run test/prompts.test.ts`; then plan one small
issue with `/sous-plan` and read the spec it writes.

## 18. Write an adapter

**When:** issues live in bd, in files, or in a tracker the engine does
not ship.

**Files:** `sous.yaml`; for a tracker the engine does not ship, an
adapter module under `.sous/`.

A built-in tracker is one line of `sous.yaml`:

```yaml
tracker: { type: beads, shared: false, labels: sous }   # bd; run as sous run <bead-id>
```

```yaml
tracker: { type: local, dir: issues, shared: false, labels: sous }   # files under .sous/issues/
```

Any other tracker is an adapter: a module that implements the `Tracker`
port ([chapter 10](#10-trackers), "Writing a tracker module", has the
skeleton), named by its path:

```yaml
tracker: { type: trackers/jira.ts, shared: false, labels: sous, project: CA }   # a module of your own
```

The adapter implements every method of the port, and nothing else is
needed. The run phase uses the reading and lifecycle methods:
`getIssue`, `children`, `parent`, `blockers`, `isClosed`, `list`,
`claim`, `block`, `close`, `setStateLabel` and `comment`. The plan phase
and the `sous-run` skill reach the tracker through `sous issue`
([chapter 12](#12-cli)), which runs the authoring verbs: `create`,
`createChild`, `setKind`, `setBody`, `addLabel`, `removeLabel`,
`setBlockers` and `comments`. Record the parent and the blockers as the
tracker's own data (a link, a dependency, a field), so `children`,
`parent` and `blockers` read back what `createChild` and `setBlockers`
wrote; the engine reads no body section for them. The kind is
`feature`, `task` or `bug`, stored however the tracker stores a type.

What changes with the tracker: how `ref` is written (`#96` on GitHub, the
bead id in bd), where children and blockers come from, what `claim`
means, and where comments live. What does not change: the flows and
steps, since they only use `ctx.tracker` and `ctx.issue`/`ctx.work`, and
the plan prompt, since it only runs `sous issue`. The `type:*` labels
that `allowedLabels` match must be in the labels `getIssue` returns: bd
derives them from its issue type, local files list them, an adapter
returns whatever it decides.

**Check:** `./sous validate` builds the adapter and names every method
it lacks, the authoring verbs included; `./sous issue view <id>` reads an
issue through it; `./sous run <id> --flow bench` runs one without
writing.

## 19. Run with `lifecycle: steps`

**When:** the tracker's workflow is the project's own, for example a bead
claimed and closed by your `ship` step rather than by the run.

**Files:** `sous.yaml` (`lifecycle: steps`), or one flow's `lifecycle:`;
the steps that then do the writes.

With `lifecycle: steps` the engine reads the tracker and writes nothing:
no claim at the start, no blocked comment, no close on `done`. Steps have
the same calls:

```ts
await ctx.tracker.claim(ctx.issue.id, { branch: ctx.branch });   // at the start of a workspace step
await ctx.tracker.close(ctx.issue.id, `Shipped in ${sha}`);       // in a ship step, once landed
```

The starter's `merge` step never closes the issue; under `lifecycle:
core` the run does, under `steps` a step of yours must. `close-work`
closes sub-issues itself in both modes, since that is a step's business
either way.

**Check:** the lifecycle tests in `test/flows.test.ts` assert what the
tracker saw after a walk; `fakeTracker().claims` and `.posted` show the
writes.

## 20. Run as an automated loop

**When:** issues should start without anyone typing `sous run`: a
machine that works through the queue overnight, or a cron entry.

**Files:** none; label issues and start `./sous watch` in the repository.

```sh
./sous watch                  # poll every 60 seconds until Ctrl-C
./sous watch --interval 5     # poll every five seconds
./sous watch --once           # one pass, wait for the run it started, exit 0
```

**What it picks up.** A human marks an issue ready for the factory with
`<labels>:ready` (`sous:ready`), by hand or on the tracker's web page,
or by answering yes at `/sous-plan`'s second gate. Each pass takes the open issues carrying it,
lowest number first, from the tracker of the `tracker:` block, and starts `sous run <issue> --flow <flow>` of its own
engine, with `SOUS_ROOT` at the repository's `.sous/`, for the first one that has no open blockers (`blockers()`)
and whose labels pick one flow, by the rule of `sous run <issue>`
([6. Flows](#6-flows)). One run
at a time: while a run holds a live lock in `.sous/locks/`, its own or one
a human started by hand, nothing else starts. The run's claim swaps
`sous:ready` for `sous:running`, so an issue never starts twice.

**One lookup.** `sous watch` finds an issue by one rule: the repository
whose tracker listed it runs it. On the
repository's own tracker (`shared: false`) every listed issue is this
repository's; one labelled `repo:<name>` for another repository is
skipped. On a shared tracker (`shared: true`) only an issue labelled with
this repository's name runs here; one without a `repo:*` label is skipped
with `tracker <location> is shared; add repo:<name>`. `sous run <issue>`
typed in this repository applies none of this: it runs the issue it is
named, labels or not, as before. A home repository serving several
repositories runs the same lookup over each of them, for `sous watch`
and, without the ready label, for `sous run <issue>` typed there
([how-to 21](#21-multi-repo-setup)).

**What it says.** `sous watch --log <level>` takes the levels of `sous
run` ([8.4 Log levels](#84-log-levels)), `SOUS_LOG` without the flag and
`info` without either, and stamps and splits its lines the same way. For
each run it started it shows that run's progress: once a second, and once
more when the run exits, it reads what was appended to the run's
`runs/<issue>/events.jsonl` and prints the lines `sous run` would print at
the same level, each with the issue after the stamp:
`2026-12-14T14:02:31 #83 implement -> review (4 min, $2.10)`. A step
that ran no agent carries its summary, so a merge's push shows on its
transition line (`#83 merge -> done (12 s): squashed 3 commits as a1b2c3d,
pushed main to origin`). The run's stdout is not read; its stderr is kept
for the line reporting its failure.

The daemon's own lines carry levels too:

| Level | Line |
| --- | --- |
| `info` | a run started or rerun after a crash, with its command and pid; `running in <repository>` for an issue picked through a shared tracker; each skipped issue and why; `waiting on a decision; set <labels>:ready to re-check it` for each decision block it hands back |
| `warn` | a run that exited with a failure code or a signal, with the last line of its stderr; `crashed again; set <labels>:blocked` |
| `debug` | a poll that started nothing, naming the tracker it asked |

A skipped issue (an open blocker, no or several accepting flows, a live
lock, a blocker the tracker cannot follow) is reported once per daemon,
again only when the reason changes. An idle daemon at `info` prints
nothing; at `debug` each poll shows that it is alive. `./sous status` shows the daemon (its pid and since when,
or none) and one row per issue in this order: running, blocked,
crashed, interrupted, unreadable, then ready, the issues carrying `<labels>:ready`
(an issue handed back after a block, a crash or an interrupt among
them), and apart from those the runs waiting on a decision.

**Decision blocks are re-checked.** Every `recheckMinutes` (default 10,
`0` off), at the start of a pass, the daemon sets `<labels>:ready` on each
issue whose run on this machine is blocked as a decision, is open,
carries `<labels>:blocked` and whose lock no live run holds, as `sous
issue ready` would. The same pass then starts it like any hand-back, and
its step reads what changed (a review, a merge); a run that blocks again
with the same comment posts nothing new. A decision block exits 0, so the
daemon logs no failure for it.

**The hand-back after blocked.** A `sous:blocked` issue is left alone.
Fix what the comment asks, then add `sous:ready`: the next pass runs the
same command, and the run re-enters at the blocked step as it would for a
human. An issue whose run ended still carrying `sous:ready` (it failed
before its claim) is not started again until its labels change.

**Crashes.** A `sous:running` issue whose lock names a dead pid crashed:
the daemon removes the stale lock, says so, and reruns it once; the run
resumes from its session. A `sous:running` issue without a lock is left
alone (its run may be on another machine); add `sous:ready` to resume an
interrupted one. When that rerun crashes as well,
the issue is set `sous:blocked` with a comment naming its log folder,
its stale lock is removed, and the daemon leaves it alone until a
human hands it back with `sous:ready` (the same daemon then runs it, with
its one rerun after a crash back) or runs it by hand. A ready issue whose lock names a dead pid has its lock removed
before it starts.

**Stopping it.** Ctrl-C or SIGTERM is forwarded to the process group of
the run in progress (the run and its
agents, as a Ctrl-C reaches a foreground `sous run`), and no run starts
after it, wherever the pass was. The run records the interrupt and
stays resumable (by hand, or by the next daemon once the issue carries
`sous:ready`); the daemon then exits 130 / 143. One `sous watch` per project: a second refuses to start and
names the live one's pid (`.sous/locks/watch.pid`). The merge step pushes
the result when its flow entry sets `push: origin`.

**Check:** label a small `type:task` issue `sous:ready` and run
`./sous watch --once`; the issue carries `sous:running`, then closes.

## 21. Multi-repo setup

**When:** one `sous watch` should serve several repositories, say a
planning repository and the code repositories its issues are about.

**Files:** `.sous/sous.yaml` of the home repository, the repository you
start `sous watch` in.

```yaml
repos:                 # name: checkout path, relative to this repository; absolute and ~ allowed
  api: ../api
  web: ~/src/web
  planning: .          # the home repository itself, only when listed
# or a plain list, each named by its folder: repos: [../api, ../web]
```

Each listed repository keeps its own `.sous/` (`sous init` there): its
flows, its tracker, its `engine:` range. `sous validate` in the home
repository reports a path without a `.sous/sous.yaml`. A pass asks every
listed repository's tracker for ready issues and starts a run as the
daemon's own `sous run <issue> --flow <flow>` with `SOUS_ROOT` at that
repository's `.sous/`, in its checkout; the start line shows that command
and the checkout. One run per repository at a time, repositories in
parallel. An entry without `.sous/sous.yaml`, or whose `engine:` the
daemon's engine does not satisfy, is reported once and runs nothing, and
the other entries are served. The home repository runs nothing unless the
list names it.

**Definitions here, engine there.** A listed repository's `.sous/` is
definitions: flows, steps, prompts, trackers and `sous.yaml`. The engine
is whatever the command was started with: the home repository's engine
for `sous watch` and `sous run` typed there, the repository's own install
for `./sous` typed in it. A `sous` wrapper or `node_modules` in a listed
repository is never used by the daemon and not needed; the repository's
install, when it has one, serves the editor and the project's tests. Its
`engine:` says which engines the definitions were written for. Locks, run
records, logs and worktrees stay in the repository's own `.sous/`,
whichever engine started the run, so its `./sous status` finds them. The
plan session in a home follows the same rule: it runs `sous issue` with
the home's `.sous/sous` from the home's checkout, `--repo <name>` on
`create` and `<name>#<id>` refs elsewhere, while the spec and its commit
stay in the repository's checkout.

**`sous run` in the home repository.** `sous run <issue>` typed there
looks the issue up as the daemon does, without the ready label: it asks
every distinct tracker of the entries (by type and location, so entries
sharing a tracker ask it once) and runs the issue where the daemon's rule
says, started exactly as the daemon would start it. The home repository's
own tracker is asked only when the list names the home itself. The
arguments are read first: a usage error or `--repo` is reported before
any entry's settings load.

- Held open by several trackers, the number is refused with exit 2,
  listing `sous run <name>#<issue>` once per tracker that holds it, named
  by its first entry in `repos:`; nothing starts.
- `sous run <name>#<issue>` loads entry `<name>` alone (the name is
  everything before the last `#`), asks its tracker and treats the issue
  as listed by it; no other entry's tracker is built, and a broken one
  does not stop it. The other entries' locations are still read, where
  they load, so a `repo:<name>` label naming an entry on another tracker
  is refused as the daemon refuses it. A name not in `repos:` exits 2 naming the known
  entries; an entry the daemon sets aside exits 2 with its reason.
  Outside a home repository there are no entries to name: an id
  containing `#` goes to the tracker as typed.
- Held by none, or closed wherever held, exits 2 naming the trackers
  asked; when held by none, the message also names the entries set aside
  and so not asked. A tracker that fails to answer (a network error, a broken issue
  file) stops the lookup with exit 2 naming it and its error, so a
  tracker that is down never lets another's issue of the same number run.
- The daemon's skip reasons (a shared tracker's issue without a
  `repo:<name>` label, a label naming no entry or another repository) exit
  2 with the same words.
- `--repo` is gone: `sous run 42 --repo api` exits 2 naming
  `sous run api#42`.

An issue routed to the home repository itself (`planning: .`) runs right
there, as a `sous run` without `repos:` would. Ctrl-C reaches the run as
it does one typed in the repository.

**Where an issue runs.** The lookup of [how-to 20](#20-run-as-an-automated-loop),
over every entry's own `tracker:` block: an issue runs in the entry whose
tracker listed it, and the `repo:<name>` label is the exception. An
unlabelled issue of an unshared tracker (`shared: false`) runs where it is
listed; one labelled for that entry runs there too, one naming another
repository is skipped. An unlabelled issue of a shared tracker
(`shared: true`) is skipped with `tracker <location> is shared; add
repo:<name>`; a labelled one runs in the entry its one `repo:<name>`
label names, and with several labels or a name that is no entry it is
skipped too, each reported once. Entries whose
trackers have the same type and location list the same issue; it runs
once, in the entry its label names. Two such entries are a `sous
validate` error in the home repository and a refusal of `sous watch`
there unless both say `shared: true`. A repository's name is `name:` in
its `sous.yaml`, else the repository part of its `origin` remote, else
its folder.

**Repositories that own their issues.** Each repository keeps its issues
on its own GitHub repository:

```yaml
# planning/.sous/sous.yaml (the home repository)
repos: { api: ../api, web: ../web }
# api/.sous/sous.yaml
tracker: { type: github, repo: acme/api, shared: false, labels: sous }
# web/.sous/sous.yaml
tracker: { type: github, repo: acme/web, shared: false, labels: sous }
```

`acme/api#42` labelled `sous:ready` runs in `api`; no `repo:*` label is
needed. `sous run 42` in the home repository asks `acme/api` and
`acme/web`; when both hold an open #42 it exits 2 naming `sous run
api#42` and `sous run web#42`.

**A shared planning tracker.** Every issue lives on one planning
repository, and the label picks the code repository:

```yaml
# planning/.sous/sous.yaml (the home repository)
repos: { api: ../api, web: ../web }
# api/.sous/sous.yaml and web/.sous/sous.yaml, the same location in both
tracker: { type: github, repo: acme/planning, shared: true, labels: sous }
```

`acme/planning#42` labelled `repo:web` and `sous:ready` runs in `web`,
and its start line names the tracker: `#42: running in web
(acme/planning)`. Without a `repo:*` label it is skipped with `tracker
acme/planning is shared; add repo:api or repo:web`. `sous run 42` asks
`acme/planning` once. Create the `repo:<name>` labels there (`gh label
create repo:web -R acme/planning`); `/sous-plan` sets them at GO.

**Issues kept elsewhere.** A GitHub-tracked repository whose issues live
in another repository names it in `tracker.repo: owner/name`
([chapter 10](#10-trackers)). A native dependency on an issue of another
GitHub repository is a blocker like any other; `blockers()` names it
`owner/repo#n`.

**The run viewer.** `./sous ui` in the home repository lists the runs of
every listed repository in one list, the repository's folder in a column,
and opens each run as usual; a step change in any of them updates the
open page. It reads each repository's `runs/` and `logs/` with its own
engine version, so a run recorded on another session schema version is
listed with the fields that read, marked unreadable with its version. A
listed repository whose `sous.yaml` this engine cannot read, a key a
newer engine added say, is one error row naming the problem. Without
`repos:` it shows the current repository alone.

**Check:** `./sous validate` in the home repository, then
`./sous watch --once`: each started run's line names its repository.

## 22. Test steps and flows

**When:** every change to a step or flow. No test calls a real agent.

**Files:** `test/**`; `npm test` and `npm run typecheck` in `.sous/`.

`sous-factory/testing` provides:

- `ctxOf(options)`: a `Ctx` over fakes, for a module, prepare or eval
  alone. Options: `issue`, `work`, `tracker`, `git`, `sandbox`,
  `worktree`, `workProgress`. The result exposes the fakes (`f.tracker`,
  `f.git`, `f.sandbox`) and `f.done`, every `ctx.workDone` call.
- `walk(flow, ports)`: a whole flow through the real executor, with
  `portsOf(fakeSandbox({ agent: [...], exec: {...} }), { git, tracker })`.
- `fakeGit`, `fakeTracker` (+ `issue`), `fakeSandbox`, `agentResult`,
  `envelope`, `ok`, `fail`: scripted ports and answers.
- `silentLog` and `fakeLogger()`: the executor's `log` port, writing
  nothing or keeping each line in `lines.<level>`.

A module alone (from `test/steps/close-work.test.ts`):

```ts
import { ctxOf, fakeTracker, issue } from "sous-factory/testing";
import closeWork from "../../steps/close-work/run.js";

const f = ctxOf({ tracker: fakeTracker({ issues: [issue({ id: "14" })] }), work: { id: "14", ref: "#14", title: "Work 14", body: "" } });
await closeWork(f.ctx, { commits: ["a", "b"] });
expect(f.tracker.issues.get("14")?.state).toBe("closed");
expect(f.done).toEqual([{ work: "14", commits: ["a", "b"] }]);
```

An eval alone (from `test/bench.test.ts`): call it with a hand-written
envelope, `jokeEval(ctx, { topic: "t" }, { summary, commits: [], output })`.

A flow: `loadFlow(file, { stepsDir })`, then `walk(flow, ports)` with the
agent answers scripted in order (`agentResult(session, envelope, costUsd?)`) and
`exec` answers per command (`{ "npm test": ok("…") }`). The returned
session's `history` is the step sequence; `ports.tracker.posted`,
`ports.git.committed` and `ports.sandbox.execs` show the side effects.
`test/flows.test.ts` is the template.

## 23. Vendored skills

**When:** updating the skills the prompts point at, or replacing them.

**Files:** `skills/` (everything but `sous-plan/` is vendored from
[mattpocock/skills](https://github.com/mattpocock/skills), MIT),
`skills/VENDORED.md` (source commit and the table of who uses what),
`skills/INSTALL` (the skills `init` installs; `sous-run` among them,
which the engine package ships, so the starter carries no folder of it).

The prompts reach a skill the way its author wrote it, "call the Skill
tool with "<skill>"", and so does one skill reaching another (`implement`
reaches `tdd`, `tdd` reaches `codebase-design`); the agent finds the copy
`sous init` installed into `.claude/skills/` (`.agents/skills/` for
Codex, OpenCode and Copilot). `test/prompts.test.ts` pins which prompt calls which skill. To
update a vendored skill: copy the upstream folder over the vendored one
verbatim, note the commit in `VENDORED.md`, and re-run init so the
installed copy follows: `sous init --force --starter <dir>` from a
starter that carries the new copy (`--force` copies the starter over
`.sous/`), or the same copy by hand into `.claude/skills/<name>/`,
dropping the two flag lines for a `model-invocable` entry. No prompt
changes. To replace one: write the skill in its folder, keep the file
name `SKILL.md`, list it in `INSTALL`, re-run init, and adjust the
prompt's overrides where it says what to skip or change in the skill. A
skill one of them reaches is vendored and listed beside it. Upstream dropped
`resolving-merge-conflicts`; the `sync-resolve` prompt carries its
conflict-resolution steps itself.

The domain-modeling skill keeps the glossary in `GLOSSARY.md` (or
`GLOSSARY-MAP.md` and the files it lists); earlier versions named it
`CONTEXT.md` (`CONTEXT-MAP.md`). In a project that still has the old file
and no new one, the `/sous-plan` session reads the old file as the
glossary, renames it to the new name when it first writes a term, and
commits the rename with the spec. Nothing renames it before that.

**Check:** `npx vitest run test/prompts.test.ts`.

## 24. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `sous run: the flow is an option now: sous run 12 --flow task` | The form before `--flow`, `sous run task 12`, from an old script or habit. Type `./sous run 12`. |
| `sous run: #12: no flow accepts its labels (…)` | The issue has no label a flow's `allowedLabels` declare. Label it, then `./sous run 12`. |
| `sous run: #12: flows feature, task all accept it: …` | The issue carries several `type:*` labels (keep one), or several flows declare its label (keep it in one). Then `./sous run 12`. |
| `sous run: #12 has none of the labels flow "task" accepts` | `--flow` named a flow whose `allowedLabels` refuse the issue. Label it, or `./sous run 12`. |
| `sous run: engine 0.9.1 does not satisfy engine: ^0.8.0 of …` (or `sous watch: …`) | The repository's definitions were written for other engine versions. Run it with an engine in the range (its own `./sous`, or install that version), or, once the flows and steps work on this engine, widen `engine:` in `sous.yaml`; [chapter 9](#9-settings-sousyaml). |
| `sous run: … states no engine: range in sous.yaml; add engine: ^0.9.1` (or `sous watch: …`, or `engine: "…" is not a semver range`) | Every project needs the key, `sous run`, `sous watch` and `sous validate` alike. Add the line the message names to `.sous/sous.yaml`, or correct the value; [chapter 9](#9-settings-sousyaml). |
| `package.json: package: … load as CommonJS …` from `sous validate` | Steps and tracker modules are ES modules: add `"type": "module"` to `.sous/package.json`, or create it with that line; [chapter 5](#5-steps). |
| `warning: ~/.claude/skills/tdd shadows .claude/skills/tdd; Claude Code prefers the personal copy` from `sous validate` | A personal copy of a listed skill sits in the home directory, and Claude Code loads it instead of the one `sous init` installed. Remove or rename `~/.claude/skills/tdd`; for your own sessions install the skills as the plugin, whose skills never conflict; [§ 8.5](#85-skills). |
| `validate: … input "x" has no placeholder in the prompt` | Every declared input must be used; add `{{x}}` to the prompt or mark the input `prompt: false` when prepare or eval reads it. |
| `validate: route to "…" names no step id` / `the last route must be an else` | Routes need an existing target and a fallthrough; see [chapter 6](#6-flows). |
| `sous run: issue 42 is in several trackers; name the entry: sous run web#42, …` | In a home repository more than one entry's tracker holds that number open. Type the qualified form for the entry you mean; [chapter 21](#21-multi-repo-setup) describes the lookup. |
| `repos: web and api use one tracker (github acme/planning) with shared: false; …` from `sous validate` or `sous watch` in a home repository | Two entries the daemon loads name the same tracker type and location, and at least one says `shared: false`, so no rule can tell which runs an unlabelled issue. Set `shared: true` in both and label the issues `repo:<name>`, or give each entry its own tracker; [chapter 21](#21-multi-repo-setup). An entry set aside for its `engine:` is not counted. |
| `tracker is now a block: …`, `trackerOptions.<key> is now tracker.<key>`, `labelPrefix is now tracker.labels` (also from `sous init --starter`) | A `sous.yaml` from before the `tracker:` block. Move each key as the message says; the 0.9.0 changelog shows the old and new block. |
| `#42 skipped: tracker acme/planning is shared; add repo:web` from `sous watch`, or `sous run: #42: tracker …` | The issue lives on a tracker several repositories share (`shared: true`), so it needs one `repo:<name>` label naming the repository that runs it. Add the label; [chapter 21](#21-multi-repo-setup). On a repository's own tracker, set `shared: false`. |
| `tracker is required: tracker: { … }` | `sous.yaml` has no `tracker:` block. Add it with the type, location, `shared` and `labels`; [chapter 9](#9-settings-sousyaml). A home repository whose `repos:` does not name itself needs none. |
| `tracker.repo is required for github: … not the owner/name placeholder` | `sous init` found no github.com `owner/name` origin and wrote the placeholder, or the key is missing. Set `tracker.repo` to the `owner/name` of the repository the issues live in. |
| `tracker: … the tracker lacks children, parent` | The tracker module's default export is missing port methods; [chapter 10](#10-trackers) lists them. |
| The run stops `blocked` right after `implement` | The verify checks failed three times; the issue comment carries the last log. Fix the worktree by hand and run the same command; it re-enters at the eval. |
| The run stops `blocked` at `review` and you disagree with a finding | Edit the spec in the worktree (`specs/<id>-*/spec.md` on the branch) or the issue body, then run the same command. Both are read again at start, the recorded findings fail the eval, and a fresh reviewer judges against the edited text; the old reviewer session is not resumed. |
| `WARN: no checks configured` in every eval log | `CHECKS` in `steps/verify/eval.ts` is empty; [how-to 13](#13-change-the-check-commands). |
| `another sous run holds .sous/locks/<id>.lock` | That issue is already running; `./sous status` lists it with its current step. If the pid is dead, the message says `stale`: delete the file. |
| `sous run: …/runs/<id>/session.json: this run record has schema version 9 and this engine reads version 10; start the run over with --restart`, or `… this run record does not fit this engine: step <step> of scope <id> lacks costUnknown; …` | A run folder an older or newer engine wrote (another schema version, or the current one missing a field the schema now requires); `sous ui` shows both versions and `--log debug` the validator's full list. `sous run <id> --restart`, or finish it with the engine that started it. `sous status` lists it as `unreadable`; under `sous watch` the issue is blocked with this sentence as the comment, so after the restart set `<labels>:ready` to hand it back. |
| ``sous run: #12 was started with flow "feature"; run `sous run 12 --flow feature` or pass --restart`` | A run record exists for another flow, and this run picks another; continue that flow or restart. |
| The UI shows a step as "Crashed (no end recorded)" | The process died without writing `run.end`; `./sous status` lists every such run as `crashed`, no need to read `runs/` by hand. Run the same command; it re-enters at the open step. |
| The agent's answer "did not match the schema" twice | The `run.output` schema and the prompt disagree, or the model cannot produce it; compare the printed contract in the agent log with the schema. |
