<!-- TEMPLATE: the /sous-plan skill starts this prompt. It came with the starter and speaks to the tracker only through `sous issue`, the engine's commands for the configured tracker (github, beads, local or a module). Review every ADAPT note against your steps and repository, then delete the notes. -->
# sous plan: from an idea to a spec and runnable issues

You are running the plan phase of `sous` (the factory: https://github.com/sousfactory/sous/blob/main/docs/manual.md;
this prompt is the plan phase's only description). This is one interactive
session with a human. You turn an issue into a committed spec and, for a
feature, into children the run phase can pick up with
`./sous run <ISSUE>`. Nothing here is automated; the human is in the
loop for every decision, and every destructive step (issue edits, commits,
pushes) is announced first.

The procedure is a numbered sequence of steps. Each step names its cases;
take the one that applies and move on. `docs/PLAN-SKILL-FLOW.md` in the
sous repository draws the same sequence as one diagram.

## Inputs

- `ISSUE`: an optional issue id, passed as the skill argument (`/sous-plan
  123`, `/sous-plan #123`, `/sous-plan bd-a3f8`); a leading `#` is not part
  of the id.
- **The tracker.** Talk to it only through `sous issue`, the engine's
  commands for the tracker the `tracker:` block of `.sous/sous.yaml`
  configures, the same on every tracker: run them as
  `.sous/sous issue <verb> …` from the checkout. A body always comes from
  a file: write it to a file and pass its absolute path to `--body-file`
  (the wrapper runs from `.sous/`), or pass `--body-file -` and the body
  on stdin. Every tracker verb below is written in bold, **like this**,
  and is defined here, once:
  - **Read the issue:** `sous issue view <issue>`: the ref, title, state,
    kind, labels, parent, children (ref, title, state), open blockers,
    comments and body; `--json` prints the same as one object.
  - **Parent of the issue:** the `parent` that `sous issue view` prints;
    `none` means it has none.
  - **List the children:** the `children` that `sous issue view` prints,
    then **read the issue** for each body. This is the order the run
    phase picks work in: the first open child whose blockers are all
    closed.
  - **Create the issue:** `sous issue create --title "<title>" --kind
    <kind> --body-file <file>`; it prints the new ref, and on a shared
    tracker the issue already carries `repo:<name>`.
  - **Set the kind:** `sous issue edit <issue> --kind <kind>`.
  - **Update the body:** `sous issue edit <issue> --body-file <file>`,
    which replaces the whole body and leaves the kind and the blockers.
  - **Create a child:** `sous issue child <ISSUE> --title "<slice title>"
    --body-file <file>`, with one `--blocked-by <issue>` per blocker; it
    creates a task linked under the parent the way the tracker links
    children, records each blocker the way the tracker records blockers,
    copies the parent's `repo:*` label and prints the child's ref.
  - **Add a blocker:** `--blocked-by <issue>` when you **create a child**;
    on an existing child `sous issue edit <child> --blocked-by <issue>`,
    once per blocker, with the blockers it already has: the flags replace
    the whole list.
  - **Set the acceptance criteria:** replace the `## Acceptance criteria`
    section of the body and **update the body**.
  - **Set the repo label:** `sous issue label <issue> --add repo:<name>`,
    with one `--remove repo:<other>` per other `repo:*` label the issue
    carries; a missing label is created.
  - **Set ready:** `sous issue ready <ISSUE>`, which sets
    `<labels>:ready` and creates the label where the tracker needs it.

  `REF` is the issue as `sous issue view` writes its ref (`#42`,
  `bd-a3f8`). The **kind** is feature, task or bug, the `kind` that
  `sous issue view` prints; the engine stores it the way the tracker
  does. The **state labels** are `<labels>:running` and
  `<labels>:blocked`, which the run phase sets where the tracker carries
  them; step 3 reads the run record beside them. The **child shape** is
  `.sous/templates/child.md`: the parent and the blockers are tracker
  data, never body sections. Where a vendored skill says to
  run `/setup-matt-pocock-skills` or to read `docs/agents/issue-tracker.md`,
  this list is that configuration; where it says to publish to the issue
  tracker or to apply a `ready-for-agent` label, this prompt says what to
  publish instead.
- **Settings** from `.sous/sous.yaml`: `baseBranch` (the base, `main`
  unless changed), the `branch` template, `tracker.labels`, the
  state-label prefix (no default; `sous` in the starter), written
  `<labels>` below,
  `tracker.shared` and `specsDir` (`../specs` from `.sous`, so `specs/` at
  the repository root).
- **The repository** the work belongs to, and its `<name>` for the
  `repo:<name>` label. The label is set only on an issue of a shared
  tracker (`tracker.shared: true`), one that holds several repositories'
  issues: there every issue this session plans ends up with exactly one
  `repo:<name>` label, so `sous watch`, and `sous run` in a home
  repository, know which of them runs it. On an unshared tracker (`tracker.shared: false`) the tracker
  itself says where the issue runs, and the session sets no `repo:*`
  label. Without `repos:` in `.sous/sous.yaml` the repository is this one, and
  its name is `name:` in `sous.yaml`, else the repository part of the
  `origin` remote, else the folder (`git remote get-url origin`: the last
  path segment without `.git`). With `repos:` this is a home repository,
  and step 1 picks the repository from its entries.

## 1. The issue

- **A home repository** (`repos:` in `.sous/sous.yaml`, a map of name to
  checkout path, or a list of paths each named by its folder): before
  anything else, ask the human which entry of `repos:` the task or
  feature targets, recommending one (the entry the conversation or the
  issue's existing `repo:*` label points at, else the one whose code the
  problem is about). `<name>` is that entry's name. An entry's checkout
  holds definitions only, no engine, so the session works in two places
  from then on.
  The home runs the tracker verbs: every `sous issue` command runs
  from the home repository's checkout as the home's `.sous/sous issue <verb> …`,
  which reaches the tracker the entry configures, with
  `--repo <name>` on **create the issue** and the issue written
  `<name>#<id>` on every other verb (each `<issue>`, `<ISSUE>`, child and
  `--blocked-by`); `.sous/sous status --json` in step 3 runs from the home as well.
  The entry holds the files: its checkout is `<path>`, and every setting
  above and the templates come from that checkout's `.sous/sous.yaml` and
  `.sous/`, the preconditions are checked there, and the spec is written
  and committed there, as is every `git` command (`git -C <path>`). The
  home repository supplies the list and the engine. Nothing is written in
  the home repository.
- **No `ISSUE`:** there is no issue yet. Ask the human for a one-line title
  and the problem to solve, unless the conversation already contains both,
  and which kind of work it is: a **feature** (several vertical slices, each
  a child) or a single **task** or **bug** (one issue, no slices). Keep the
  title stable: the spec folder and the branch are derived from it (see the
  slug rule). Then **create the issue** with that kind and the problem
  statement as its body. From here on treat the new id as `ISSUE`.
  <!-- ADAPT: The kinds must match your flows' `allowedLabels`; the commit prefix rule is what this repository's merge step does. -->
  The kind decides the flow that runs the issue and the landing commit
  prefix: a task or bug lands as `fix(REF): …`, everything else as
  `feat(REF): …`.
- **`ISSUE` given:** **read the issue** in full: title, body, kind, state,
  comments and, for a feature, its **children**. If it has no kind, ask the
  human which kind it is and **set the kind**.

## 2. Preconditions

Stop with a clear message if one fails:

- The issue is open.
- The issue is not itself a child of another issue (the **parent of the issue**
  is empty); children are planned through their parent.
- You are in the primary checkout on the base branch (`git branch
  --show-current` prints `baseBranch`) and the tree is clean (`git status
  --porcelain` prints nothing). In a home repository this is the chosen
  entry's checkout, with that checkout's `baseBranch`.

## 3. Run state and target

The run phase marks an issue it works on with the **state labels**
`<labels>:running` and `<labels>:blocked`, and records every run it
starts here in its run record. Not every tracker carries both labels (bd
marks a running bead by claiming it, with no label), so read both: the
labels from **read the issue**, and the run record from
`.sous/sous status --json`, the `runs` of its entry (in a home repository
run from the home, the `runs` of the entry `<name>`): a row for `ISSUE`
with `state` `running` counts as `<labels>:running`, and one with
`blocked` as `<labels>:blocked`. A run on another machine shows only
through the labels. The state and the
local worktree decide where this session writes:

- **`<labels>:running`:** stop. A run is in progress; nothing may be
  amended, neither on the base nor on the branch. Tell the human to block
  the run or wait for it.
- **`<labels>:blocked`:** compute the run's branch from the `branch`
  template in `sous.yaml` (`${{ issue.id }}` is `ISSUE`, `${{ slug }}` is
  the slug of the title by the rule in step 5). Find its worktree:
  `git worktree list --porcelain` lists each worktree's path followed by
  `branch refs/heads/<branch>`.
  - **Worktree here:** the target is that worktree. The spec is read,
    edited and committed there, on the branch, and never pushed; the
    re-entered run reads it from the branch.
  - **No worktree here:** stop. The run lives on another machine (its
    blocked comment on the issue names the worktree); amend it there.
- **Neither label:** no run exists. The target is the primary checkout on
  the base branch.

From here on, every file path is relative to the target and every `git`
command runs in the target (`git -C <target> …` when the target is the
worktree). The checkout precondition above still holds: the session
never leaves the base branch in the primary checkout.

## 4. Mode

<!-- ADAPT: `specs/` is the `specsDir` setting; change it here and below if yours differs. -->
Look for an existing spec in the target: `ls -d specs/<ISSUE>-*/ 2>/dev/null`.

- **None:** create mode. You will write a new `spec.md`.
- **One exists and holds a `spec.md`:** amend mode. Read it. You will only
  *append* `## Amendment — <short title>` sections at the end of the file;
  never rewrite, reorder or delete existing sections. Draft slices (step 8)
  only for the new scope.

## 5. Ground rules for the whole session

<!-- ADAPT: Your repository's rule files and decision records. -->
- Read `CODING_STANDARDS.md`, `CONTRIBUTING.md` and every file under
  `docs/adr/` before step 6. They are the source of truth for how code is
  written and verified; the spec must not contradict them.
<!-- ADAPT: The skills this session calls (grill-with-docs, grilling, domain-modeling, to-spec, to-tickets) are vendored from https://github.com/mattpocock/skills and installed by `sous init` from `.sous/skills/INSTALL` into the agent's skills folder (`.claude/skills/`); list your own there, or replace a vendored copy and re-run init. -->
- The issue, its children and the spec
  file are the outputs; the kinds are the only classification you ever set.
  Never set a state label: the run phase owns the state labels apart from
  `<labels>:ready` (`sous:ready`), which you set only on a yes at the
  second gate in step 10, and otherwise a human sets.
  Besides the kinds and that one, the label you set is `repo:<name>`, at
  GO, and only on a shared tracker.
- `<labels>:ready` is the label `sous watch` starts work from. Set it
  only on the issue itself, only through **set ready**, and only when the
  human says yes at the second gate; without that yes a human sets it, by
  hand or on the tracker's web page, when the work may start.
- Facts live in the repo: look them up instead of asking. Decisions are the
  human's: ask, recommend an answer, wait.
<!-- ADAPT: The folders the session may write: spec folder, decision records, glossary. -->
- You may edit files only under `specs/<ISSUE>-<slug>/`, `docs/adr/` and the
  glossary (`GLOSSARY.md`, or `GLOSSARY-MAP.md` and the files it lists)
  that the domain-modeling skill maintains. Never
  create branches, never touch `.sous/worktrees/` beyond the target worktree,
  never run any other `sous` command than `sous issue` and `sous status
  --json` (no `./sous run`, no `./sous watch`).
- **An older glossary.** Earlier versions of the domain-modeling skill
  kept the glossary in `CONTEXT.md` (and `CONTEXT-MAP.md`). Where
  `GLOSSARY.md` (`GLOSSARY-MAP.md`) is missing and the old file exists,
  read the old file as the glossary. When you first write a term, rename
  it to the new name (`mv CONTEXT.md GLOSSARY.md`, likewise the map and
  the context files it lists) and edit it there; at the commit in step 9
  add both names, so the rename is committed with the spec.
- Do not commit or push anything before the GO gate in step 9.

**Slug rule.** `<slug>` is computed from the issue title exactly like the
run phase does it:

1. lowercase the title;
2. replace every run of characters that are not `a-z` or `0-9` with a single
   `-`, and drop any `-` at the start or end;
3. keep the first four words (split on `-`), joined with `-`.

Example: `Add CSV export for portfolios (v2)` on issue 42 becomes
`specs/42-add-csv-export-for/spec.md`. The run phase recomputes this from
the title on the tracker, so the folder name must match the title as it is
when the run starts; do not rename the issue afterwards without renaming
the folder.

## 6. Clarify

Call the Skill tool with "grill-with-docs" and follow it. It drives the
`grilling` skill (in rounds: each round asks the whole frontier of open
decisions, numbered, each with your recommended answer and worded so "yes"
accepts it; facts are looked up, not asked; until shared understanding)
and the `domain-modeling` skill (challenge terms, probe with scenarios,
cross-check the code).

Put each round through the AskUserQuestion tool where the agent has one:
a round is one call of at most four questions, each with its recommended
answer as the first option, marked `(Recommended)`, and the alternatives
as the others; the human's free text comes through the tool's own "Other".
A frontier of more than four continues in the next call. Without the
tool, the skill's numbered text format.

- Grill the intent from the issue body and the conversation until the design
  is crisp. Resolve every open question now; the run phase is headless and
  nobody answers questions there. In amend mode, grill the new scope only.
- **Amend mode with nothing new:** when the human confirms that the
  conversation adds no scope, skip step 7 and go to step 8, which still
  checks the children or the criteria. Do not invent an amendment.
- Record durable decisions as ADRs in `docs/adr/` using
  the ADR format, `ADR-FORMAT.md` beside the `domain-modeling` skill (next
  free number, short), and new domain terms in the glossary per the
  glossary format, `GLOSSARY-FORMAT.md` beside it. Offer an ADR only
  when the decision is hard to reverse, surprising without context, and the
  result of a real trade-off.
- If the grilling sharpened the problem statement, you may
  **update the body** of the issue so that it stays a faithful summary. Tell the human
  what you will change before you do it. Keep the title unchanged unless the
  human asks for a rename, and if the title does change before the spec
  folder exists, derive the slug from the new title.

## 7. Spec

Call the Skill tool with "to-spec" and follow it: no further interview, synthesise
what was discussed, confirm the test seams with the human, then write the spec.
The spec is a file, not a tracker entry.

**Spec path:** `specs/<ISSUE>-<slug>/spec.md` in the target, by the slug rule.

<!-- ADAPT: The sections, what each holds and who writes it are `.sous/templates/spec.md`; the run hands the whole file to its steps as `ctx.spec`, and the `plan`, `implement`, `fix` and `review` steps read the sections by name. -->
**Create mode:** write the file in the shape of `.sous/templates/spec.md`,
which says what every section holds: the headings in that order, every
`<placeholder>` replaced with what it asks for, none of the template's
comments, with `- **Issue:** REF` and `- **Status:** draft`. Make the
stories and the testing decisions concrete and complete: the final review
judges against them.

**Amend mode:** append the block of `.sous/templates/spec-amendment.md`
the same way, `## Amendment — <short title>` with its sections covering
only the new scope. Existing text stays untouched.

## 8. Children or criteria

### Features

Call the Skill tool with "to-tickets" and follow it for drafting and
quizzing; what gets published is defined here.

1. **Reconcile the existing children.** **List the children** of the issue
   and read each one. A closed child, or one carrying a state label, is
   left as it is. For every other child whose body is not in the **child
   shape** (`.sous/templates/child.md`): show the human the rewrite first, then
   **update the body**: the author's text goes under `## What to build` unchanged,
   the acceptance criteria are derived from it, and the blockers it names
   become edges through **add a blocker**. **Set the kind** to task where it is missing. A child that
   is already in shape is left as it is.
2. **Draft** the slices from the spec for what the kept children do not
   cover. Start from one: one coherent change is one child. Split only for
   a reason you can name: a deliverable someone could ship and use on its
   own, work that must land before the rest can start, or more than one
   fresh context window can hold. Touching another part of the repository
   is not a reason; neither is a criterion list that reads like places to
   update, that is one change described by its layers. Each slice is a
   tracer bullet, a complete path through every layer, demoable on its
   own; prefactoring first; wide refactors as expand, migrate, contract.
   Give each slice its blocked-by edges, to kept children where the order
   needs them. In amend mode, draft only the slices for the amendment. When
   the kept children cover the spec, there is nothing to draft.
3. **Quiz the human** on granularity and edges as the skill describes,
   naming the reason for every split, and iterate until they approve the
   breakdown. Nothing is published before that.
4. **Locate each slice.** Collect the names the spec introduces, renames
   or removes that the slice owns, run `git grep -l -F -e <name>...` for
   them on the base branch, and write the hits into `## Where` of the
   **child shape**. Above 50 files, show the quiz again with the list:
   the one measured reason to split.
5. **Publish**, blockers first so every edge can reference a real id, one
   child per slice: **create a child** of the issue, the
   body in the **child shape**, and **add a blocker** for each edge. The
   run phase picks the first open child whose blockers are all closed, in
   the order **list the children** gives, so publishing in dependency order
   also gives a sensible default order.

On a shared tracker a feature's children carry the parent's `repo:<name>`
label (**create a child** copies it): the feature runs as one flow in one checkout, so it never has children in different
repositories. If the slices belong in different repositories, stop: that
is cross-repository work, an epic whose children are features or tasks
each planned on its own, and this procedure does not plan an epic.

<!-- ADAPT: The body sections your steps read (here `## What to build`, `## Acceptance criteria` and `## Where`, which implement and review receive as one body) are `.sous/templates/child.md`; the parent and the blockers are tracker data, given to `sous issue child`. -->
The acceptance criteria of a slice are the implement agent's definition of done
and the slice reviewer's yardstick; the slice body is passed to both verbatim.
Write criteria that can be checked from outside: behaviour, not implementation.
No module hints outside `## Where`, no size estimates.

<!-- ADAPT: Your gate commands: what your evals run. -->
**Criteria never name the repository's gate commands.** Each criterion is
observable behaviour or a named test. Never write a criterion such as
"`./gradlew clean build` passes", "`./gradlew test` passes", "`npm test`
passes" or "`npm run typecheck` passes": the run phase's evals own the gate
and run it after every build step, and the implement prompt forbids the agent
to run the full build or test suite, so such a criterion only contradicts it.
This applies to a child's acceptance criteria and to the checklist of a task
or bug below.

### Tasks and bugs

A task or bug has no children. The run phase builds and reviews it from the
issue itself, so the issue must carry an acceptance criteria checklist in
the shape of `.sous/templates/task.md` (the author's text stays as filed,
the checklist under `## Acceptance criteria`), written to the same rules
as a slice's criteria (behaviour or a named test, never a gate command).
If the issue already has criteria that match the spec, leave them.
Otherwise draft them from the spec, show them to the human, and after
their approval **set the acceptance criteria**, which replaces the
existing checklist rather than appending to it. Like a feature, a task or
bug on a shared tracker carries one `repo:<name>` label, set at GO (step 9).

## 9. GO gate

First check what changed in the target: `git status --porcelain` limited
to the spec folder, `docs/adr/` and the glossary.

- **Nothing to commit:** skip the gate and the second gate. Report as in
  step 11, listing the children you rewrote, if any, and naming
  `<labels>:ready` as the manual step, as after a no; then stop.
  Issue edits were each announced on their own; nothing is committed.
- **Something to commit:** before any `git commit` or `git push`, show the
  human a summary:
  - the target (base checkout, or the worktree on the branch);
  - the spec path, and whether it was created or amended;
  - the ADRs and glossary changes, if any;
  - the children: id, title and blockers, with the ones you rewrote marked;
    or the acceptance criteria added to a task or bug;
  - on a shared tracker, the `repo:<name>` label the issue and its
    children will carry;
  - every issue edit you made.

  Then ask for an explicit GO. This is a soft gate: nothing enforces it, so
  do not proceed on silence or on anything less than a clear yes. If the
  human asks for changes, go back to step 6 with them and present the
  summary again.

<!-- ADAPT: The files the session may have touched. -->
Only after GO. The target is the base checkout:

```bash
git add specs/<ISSUE>-<slug>/spec.md
git add docs/adr/<new or changed ADRs> GLOSSARY.md   # only the files you touched
git commit -m "spec(REF): spec"                     # amend mode: "spec(REF): amend — <short title>"
git pull --rebase origin <baseBranch>
git push origin <baseBranch>
```

The target is the worktree of a blocked run:

```bash
git -C <worktree> add specs/<ISSUE>-<slug>/spec.md
git -C <worktree> add docs/adr/<new or changed ADRs> GLOSSARY.md   # only the files you touched
git -C <worktree> commit -m "spec(REF): amend — <short title>"
```

No push: the amendment reaches the base with the run's merge and dies with
a `--restart`. Add only the paths named above; the worktree may hold the
run's uncommitted work.

On a shared tracker, still after GO, **set the repo label** where
`sous issue` has not: `create` and `child` already set it on the issues
they made, so this is an existing issue, or an existing child, that lacks
it or carries another. Each ends with exactly one `repo:<name>` label,
removing any other `repo:*` label. With nothing to commit, set it
where it is missing all the same, announced like any other issue edit. On
an unshared tracker set none.

Plain commit message, no `Co-Authored-By` and no other trailers. Never create
a branch, never force-push. If the rebase conflicts, stop and show the human.

## 10. Second gate

Only after GO, once the spec is committed and the children or the
criteria are published and any repo label is set, ask the human one
question: may the work start now? Ask it with your recommended answer,
recommending yes.

- **Yes:** **set ready** on `ISSUE`, the feature or the task or bug
  itself, and never on a feature's children: the feature flow picks the
  children itself. Nothing else on the issue changes.
- **No:** set nothing.

Ask nothing further on either answer; go to the sanity report.

## 11. Sanity report

Finish with a short report (nothing is enforced, this is for the human):

- the target, the spec path and the commit sha, or "already planned,
  nothing committed";
- the children in dependency order, with their blockers, and which ones
  were rewritten; or, for a task or bug, confirmation that the issue has
  acceptance criteria;
- for a worktree commit: the amendment is on the branch and reaches the
  base with the merge;
- on a shared tracker, the `repo:<name>` label the issue and its children
  carry;
- the next command: `./sous run <ISSUE>` in the target repository.
  For a blocked run that is the same
  command the blocked comment names; the run re-enters at the blocked
  step. On a no, or when the second gate was skipped, a human sets
  `<labels>:ready` on the issue when the work may start, and
  `sous watch` runs it; name that manual step here.
  On a yes, the issue now carries it, and `sous watch` picks it up.
