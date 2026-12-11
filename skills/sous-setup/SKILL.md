---
name: sous-setup
description: Set up the sous software factory, step by step. Interactive: asks first whether sous serves one repository or several, then which tracker holds the work (GitHub or bd) and writes the tracker: block with the human, checks prerequisites, asks which starter to install (default: the plan-and-deliver loop; minimal: the start for writing your own flows), installs and inits sous-factory if .sous/ is missing, which installs the skills the starter's skills/INSTALL lists into the skills folder of every agent the flows name (for several, the engine in a home repository with repos: and a definitions-only .sous/ in each listed repository via sous init --no-install), adapts the files the copied starter has (sous.yaml and the flows; steps/verify/eval.ts and prompts/plan.md where present) with the human, verifies, and offers /sous-migrate for a development-loop skill the repository already has. Use as /sous-setup ("set up sous", "sous setup"); skips what is already done.
disable-model-invocation: true
---

Ask the question in step 0 first, then walk the human through the
procedure its answer picks, in order. Before each step, check its state
and skip what is done; say in one line what you skip. Ask for the facts
you need, show every edit as a diff before writing it, and write only
after a yes. Never push. Never run `sous run` or `./sous run` and never
set `sous:ready`: print the run command for the human instead. Stop at a
missing prerequisite and say what to install.

## 0. One repository or several

Ask this before anything is written: does sous serve **one repository**
(this checkout runs its own engine) or **several** (one home repository
holds the engine and runs the others, listed under `repos:` in its
`sous.yaml`, each with a definitions-only `.sous/`)? Recommend **one**
for a single checkout, which is most projects; it can grow into several
later with `/sous-migrate`. When `.sous/sous.yaml` already has `repos:`,
say in one line that this is a home repository and recommend **several**.

- **One**: follow "One repository", steps 1 to 5, below.
- **Several**: follow "Several repositories" after it.

# One repository

## 1. Tracker and prerequisites

First ask where the work is tracked, unless the `tracker:` block of
`.sous/sous.yaml` already says so: `github` (the starter's default;
issues, labels and sub-issues on a GitHub repository), `beads` (`bd`,
local-first, in `.beads/`), `local` (issue files under `.sous/`) or a
module of the project's own. Then ask where: for `github` the
`owner/name` of the repository holding the issues (recommend the
checkout's own, `git remote get-url origin`), for `local` the folder
(`issues`, relative to `.sous/`), for beads nothing. The answers are the
`tracker:` block of step 3 and decide the checks below.

- `node --version` is 22 or newer.
- `github`: `gh auth status` succeeds.
- `beads`: `bd` is on the `PATH` and `bd info` succeeds from the repository
  root (`bd init` otherwise).
- The agent CLI the flows name (`claude` or `codex`, see `agent:` in
  `.sous/flows/*.yaml`, or the starter's default `claude`) is on the `PATH`.

## 2. Install and init

Skip when `.sous/sous.yaml` exists; the starter is chosen then, and
nothing is asked. Otherwise first ask which starter to install; recommend
**default**:

- **default**: the plan-and-deliver loop: the `task`, `feature` and
  `bench` flows, the verify checks, the plan prompt and the vendored
  skills. For a project that wants a working factory.
- **minimal**: the `bench` flow, its two steps, the INSTALL list and the
  tests. The start for writing your own flows.

Then, from the repository root, with the answer:

```
npm install -D sous-factory
npx sous init                      # default
npx sous init --starter minimal    # minimal
```

`init` copies the starter into `.sous/`, installs it and installs the
skills the starter's `skills/INSTALL` lists into the skills folder of
every agent the flows name (`.claude/skills/` for claude,
`.agents/skills/` for codex). Read its checklist output.

## 3. Adapt, one file at a time

Read the file, propose the edit, show the diff, write on a yes. Adapt
only what the copied starter has: look in `.sous/` for each file or key
below before its item, and when it is missing skip the item with one line
saying why (the `minimal` starter, for one, has no
`steps/verify/eval.ts`, no `prompts/plan.md` and no `allowedLabels` in
its `bench` flow: it has no verify step, no plan step and no labels to
route on). Do not go by `init`'s checklist alone: it names
`allowedLabels` and the labels to create for every starter.

1. `.sous/steps/verify/eval.ts`, when present: `CHECKS`. Find candidates in the repository first and propose them:
   `package.json` scripts (`test`, `typecheck`, `lint`, `build`),
   `gradlew` (`./gradlew build`), `Cargo.toml` (`cargo test`),
   `Makefile` targets, `pyproject.toml` (`pytest`). One `{ command }` per
   check, `dir` for a subfolder, `when` for a folder the diff must touch.
   Remove the TODO lines once filled. An empty list means every verify
   passes with a WARN in the log; say so if the human wants to defer it.
2. `.sous/sous.yaml`: the `tracker:` block from the answers of step 1,
   every key written out, since none has a default:

   ```yaml
   tracker:
     type: github        # github, beads, local, or trackers/<name>.ts
     repo: acme/web      # github: owner/name; local: dir: issues; beads: no key
     shared: false       # this repository's issues only
     labels: sous        # sous:ready, sous:running, sous:blocked
   ```

   `sous init` appended the block with `repo` from the origin when that is
   a github.com `owner/name`; show it and ask the human to confirm each
   key, changing `type` and its location key for another tracker (the
   value of `type` alone, `tracker: beads`, is refused: the block is
   required). `shared: false` for one
   repository: the tracker holds this repository's issues and no
   `repo:<name>` label is needed. Ask for another `labels` prefix only
   when `sous:` labels already mean something else there. A
   `repo: owner/name` placeholder (a checkout without a github.com
   origin) is refused by `sous validate` until replaced. Then `baseBranch`
   (the branch the checkout is on, `git rev-parse --abbrev-ref HEAD` is
   the usual answer; the flows and the verify eval read it as
   `ctx.baseBranch`), the `branch` template, `lifecycle` (`core`: runs
   claim, block and close the issue; `steps`: the project's steps do).
   Keep the other defaults unless asked. The plan prompt and the
   `sous-run` skill speak to the tracker through `sous issue`, which runs
   against this block, so the tracker needs nothing besides it:
   - `github`, `beads`, `local`: nothing to do.
   - a module (`trackers/<name>.ts`): it implements every method of the
     tracker port, the authoring verbs `sous issue` runs included; the
     manual's how-to 18, "Write an adapter"
     (<https://github.com/sousfactory/sous/blob/main/docs/manual.md#18-write-an-adapter>),
     lists them, and `sous validate` names any it lacks.
3. `.sous/flows/*.yaml`: every `agent:` model (ask which Claude or Codex
   model to use; one answer for all is fine) and, in the flows that have
   it, `allowedLabels`. When no flow has `allowedLabels`, skip it and the
   labels below in one line: no flow routes on a label. The labels are
   what the tracker reports for an issue:
   - `github`: offer to create them now: `gh label create type:task`,
     `gh label create type:bug`, `gh label create type:feature` (each
     with `--force`).
   - `beads`: nothing to create; the tracker derives `type:feature`
     (epic or feature), `type:bug` and `type:task` from the bead type.
   - `local` or a module: the issue files or the module list them.
4. `.sous/prompts/plan.md`, when present: go through every `<!-- ADAPT: ... -->` note
   top to bottom, ask what the note asks, edit the text, and delete the
   note once applied. Leave a note in place only when the human defers it.

## 4. Verify

```
cd .sous && ./sous validate && npx vitest run
```

Both must pass; fix what they report. Then print the smoke test for the
human to run on an issue of their choice (a number for GitHub, a bead id
for bd): `./sous run <issue> --flow bench` (the `bench` flow has
`lifecycle: steps`, so it changes nothing on the issue). Both starters
have it.

## 5. An existing development loop

Look for a skill or command that already runs the development loop in
this repository: in `.claude/skills/*/SKILL.md`, `.claude/commands/`,
`.agents/`, `AGENTS.md` and `CLAUDE.md`, one whose description or steps
take an issue or task through implement, test, review and merge or ship
("next task", "pick up work", "implement the ticket"). Skip the
starter's own skills and `/sous-plan`. Read only the front matter and
the headings; this is a pointer, not a port.

If none is found, say so in one line. If one or more are found, name
each with its path and one line on what it does, and ask the human. With
the `minimal` starter (no `task` or `feature` flow in `.sous/flows/`),
say in one line that porting it is the natural next step: the project
writes its own flows, and `/sous-migrate` turns this loop into one.

- **Port it now** with `/sous-migrate <skill>`. If `.claude/skills/sous-migrate/`
  is missing, install it first, the same way as this skill:
  `cp -r <clone of github.com/sousfactory/sous>/skills/sous-migrate .claude/skills/`.
  Then hand over; `/sous-migrate` asks its own questions.
- **Later**: print the two commands (install, then `/sous-migrate <skill>`)
  so the human has them.
- **No**: leave it.

Finish with a two-line summary of what was set and what was deferred,
including the answer here, and one line saying that from now on the human
can ask in plain words ("what is running", "how is 42 doing"): the
`sous-run` skill answers from `sous status --json`.

# Several repositories

The home repository holds the engine and the `repos:` list; `sous watch`
and `sous run` typed there run every listed repository with that engine.
A listed repository's `.sous/` is definitions only: flows, steps,
prompts, trackers and `sous.yaml` with its `engine:` range, no `sous`
wrapper and no install. Manual chapter 1 ("One repository or several")
and how-to 21 describe the shape.

## S1. The home repository and the list

Ask which checkout is the home repository (this one unless the human
names another; a planning repository is the usual pick) and which
repositories it serves, each as `name: path`, the path relative to the
home repository (`api: ../api`). The name is what a `repo:<name>` label
says. List the home repository itself (`planning: .`) only when its own
issues run there too.

Then ask, per repository, where its issues live; recommend the first:

- **Its own tracker** (the issues of `acme/api` on `acme/api`):
  `shared: false`, the location its own. An issue runs in the repository
  whose tracker listed it; no `repo:<name>` label is needed.
- **A shared planning tracker** (several repositories' issues on
  `acme/planning`): `shared: true` in every repository on it, the same
  location in each. There each issue needs exactly one `repo:<name>`
  label saying which repository runs it; an issue without one is
  skipped with `tracker acme/planning is shared; add repo:<name>`.

Two repositories on one location must both say `shared: true`; `sous
validate` refuses the home otherwise. Check every path is a git checkout; stop at one
that is not and ask again.

Then the prerequisites of step 1 above, once: Node 22 or newer, the agent
CLI, and per tracker in use `gh auth status` or `bd info`.

## S2. Install the engine in the home repository, or extend it

- **No `.sous/sous.yaml` in the home repository:** from its root, as in
  step 2 above: ask which starter, then `npm install -D sous-factory`
  and `npx sous init` (with `--starter minimal` for minimal). Read the
  checklist. `sous run <issue>` and `sous watch` typed there ask the
  trackers of the listed repositories, and the home's own only when
  `repos:` lists the home itself. The home's own `tracker:` block must
  still be valid when the home is not listed: every command reads the
  home's `sous.yaml` and refuses a broken block, so fix it or delete it
  (a home that does not list itself may have none).
- **It exists:** say so in one line and extend it; nothing is installed
  again.

Add or extend `repos:` in the home repository's `.sous/sous.yaml` with the
entries from S1, diff first. Keep existing entries; a name already listed
with another path is the human's call.

## S3. A definitions-only `.sous/` in each listed repository

First ask which starter the listed repositories without `.sous/sous.yaml`
get: once for all of them (offer the home repository's answer from S2,
or `default`, recommended, when S2 asked nothing) or per repository, as
the human prefers; the choices and their one-line descriptions are those
of step 2. Then for each of them, from the home repository's root (the
path resolves against the current directory), with `--starter minimal`
where the answer is minimal:

```
.sous/node_modules/.bin/sous init --no-install <path>
.sous/node_modules/.bin/sous init --no-install --starter minimal <path>
```

It copies the starter, writes `engine:` for the home repository's engine,
installs the skills the starter's `skills/INSTALL` lists into that
repository's skills folder of every agent the flows name
(`.claude/skills/` for claude, `.agents/skills/` for codex), and writes no
wrapper and runs no `npm install`. Its checklist ends with the `repos:`
entry; check it matches what S2 wrote. A repository that already has a
`.sous/` with its own `sous` wrapper or `node_modules` is left as it is;
offer `/sous-migrate` to move it to definitions-only.

Then offer, per repository, the **dev install for authoring**: `npm
install` in its `.sous/` gives the editor the types and lets the
project's tests run (`npx vitest run`); runs do not need it, the home
repository's engine runs them. Ask yes or no for each; the default is no.

## S4. Adapt each listed repository

For each listed repository, step 3 above, one file at a time in its
`.sous/`: `steps/verify/eval.ts`, `sous.yaml` (an `engine:` line is
already there; keep it), the flows and `prompts/plan.md`, skipping as
step 3 does what that repository's starter does not have. The `tracker:`
block is written with the human per repository from the answers of S1:
its own tracker,

```yaml
tracker: { type: github, repo: acme/api, shared: false, labels: sous }
```

or the shared planning tracker,

```yaml
tracker: { type: github, repo: acme/planning, shared: true, labels: sous }
```

Each repository can have its own type and labels.

## S5. Verify

In the home repository, `cd .sous && ./sous validate`: it checks every
listed repository's path and `engine:` range. For each listed repository,
from the home repository's root:

```
SOUS_ROOT=<path>/.sous .sous/node_modules/.bin/sous validate
```

and `npx vitest run` in its `.sous/` where the dev install was taken.
Fix what they report. Print the smoke test for the human to run, in the
home repository: `./sous run <name>#<issue> --flow bench`.

## S6. The daemon and the labels

Finish by naming, without running them:

- the daemon: `cd .sous && ./sous watch` in the home repository (`--once`
  for one pass);
- the labels to create, only on a shared tracker: `repo:<name>` for every
  repository on it (on GitHub `gh label create repo:<name> -R
  acme/planning --force`; beads needs none). An issue there runs in the
  entry its label names; one without a `repo:*` label is skipped. A
  repository's own tracker needs no `repo:*` label: its issues run in it;
- `sous run <issue>` in the home repository asks every listed
  repository's tracker; a number several of them hold is refused with
  the `sous run <name>#<issue>` forms to type instead.

Then step 5 above for an existing development loop, in each listed
repository the human picks, and a two-line summary: the home repository,
the entries and their dev installs, and what was deferred, then the
`sous-run` line of step 5's summary.

Argument received: $ARGUMENTS
