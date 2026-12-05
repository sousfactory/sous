# Spec: Draw the engine/starter boundary: tracker verbs in the CLI, sheets retired, sous-run in the engine, blockers convention out of the adapter

- **Issue:** #47
- **Status:** draft

## Problem Statement

The person who adapts or extends sous has to guess which side of the
package a piece belongs on, because the line between the engine
(`sous-factory`) and the starter (`.sous/`) is not drawn by one rule and
three pieces sit on the wrong side of the rule that otherwise holds:

- The plan phase and the `sous-run` skill run in a Claude Code session that
  cannot call the engine's tracker adapters, so each tracker's verbs are
  written out a second time as prose "tracker sheets" in the starter. The
  same knowledge lives twice and drifts; a new tracker type costs an adapter
  and a sheet, and a session that plans an issue runs `gh` and `bd` commands
  it copied from a sheet instead of one command the engine owns.
- The `sous-run` skill uses only engine surface (`sous status --json`,
  `sous run`, `sous watch`, `sous ui`) plus two sheet verbs, yet ships from
  the starter, is copied into every project and drifts from the `--json`
  shape it mirrors.
- The GitHub adapter hard-wires the `## Blocked by` body section, a shape the
  starter's child template defines, so a starter cannot change how blockers
  are recorded, and the fake tracker in `sous-factory/testing` parses the
  same section.

## Solution

One rule, written where the next contributor reads it: **the engine is what
a second starter with a different philosophy would not need to change; a
starter is one opinion about planning and delivery.** The three pieces move
to the side the rule puts them on:

- A session talks to the tracker through the CLI. `sous issue view | create
  | child | edit | label | ready` run against the configured tracker, on
  every built-in tracker and on a module, in a single repository and in a
  home repository. The plan prompt and the `sous-run` skill run these
  commands; the prose sheets are deleted.
- Parent and blockers are tracker data on every tracker: GitHub sub-issues
  and GitHub's native issue dependencies, beads parent and `blocks`
  dependencies, the local tracker's `children` and `blockedBy` fields. A
  child's body is `## What to build` and `## Acceptance criteria`, nothing
  the engine parses.
- The `sous-run` skill ships in the package. A starter's `skills/INSTALL`
  still lists it; `sous init` resolves the name to the starter's own folder
  first and to the package's skill otherwise.

## User Stories

### The rule

1. As a contributor, I want CLAUDE.md's code map and the manual's
   architecture chapter to state the rule in one paragraph, with what falls
   on each side and the two consequences (a session reaches the tracker
   through `sous issue`; a convention a starter's templates define is never
   hard-wired in `packages/core`), so that the next piece lands on the right
   side.

### `sous issue`

2. As a planning session, I want `sous issue view <issue>` to print the
   issue's ref, title, state, kind, labels, parent, children (ref, title,
   state), open blockers, comments (time and body) and the body, so that I
   read an issue with one command on any tracker.
3. As the `sous-run` skill, I want `sous issue view <issue> --json` to print
   the same facts as one JSON object, so that I read the latest blocked
   comment and the labels without parsing text.
4. As a planning session, I want `sous issue create --title <t> --kind
   feature|task|bug [--body-file <f>]` to create an open issue of that kind
   on the configured tracker and print its ref, so that a new idea becomes
   an issue the run phase can pick up.
5. As a planning session, I want `sous issue child <parent> --title <t>
   [--body-file <f>] [--blocked-by <issue>]...` to create a task, link it
   as the parent's child the way the tracker links children natively, record
   each `--blocked-by` as a blocker the way the tracker records blockers
   natively, and print the child's ref, so that a slice is one command.
6. As a planning session, I want `sous issue edit <issue> [--body-file <f>]
   [--kind <k>] [--blocked-by <issue>]...` to replace the body, the kind and
   the blocker list respectively, each flag replacing only its own part and
   an absent flag leaving that part alone, so that I amend a child without
   rewriting what I did not touch.
7. As a planning session, I want `sous issue label <issue> [--add <l>]...
   [--remove <l>]...` to add and remove labels, creating a missing label
   where the tracker needs labels to exist first, so that `repo:<name>` and
   any other label is one command.
8. As a planning session, I want `sous issue ready <issue>` to set
   `<labels>:ready` on the issue through the configured tracker, creating the
   label where needed, so that `sous watch` picks the issue up.
9. As a user, I want every body to come from a file (`--body-file <f>`, `-`
   for stdin) and never from an inline flag, so that no prompt has to quote a
   multi-line body for a shell.
10. As a user, I want `<issue>` to take the same forms as `sous run`: a bare
    id, `#<id>`, and `<name>#<id>` in a home repository, so that one spelling
    serves every command.
11. As a user in a home repository, I want `sous issue create` to require
    `--repo <name>`, pick that entry's tracker, and on a shared tracker apply
    `repo:<name>` itself, so that the issue is routable from the moment it
    exists; in a single repository `--repo` is refused with a message.
12. As a user in a home repository, I want `sous issue child <name>#<parent>`
    to create the child on the parent's entry and copy the parent's
    `repo:<name>` label, so that a feature's children never land in another
    repository.
13. As a user, I want an unknown issue, a missing required flag, a kind
    outside `feature|task|bug`, or `--blocked-by` naming an unknown issue to
    fail with a one-line message and exit code 1, nothing written, so that a
    typo does not half-create an issue.
14. As a user, I want `sous issue` to refuse to run while the project's
    engine range excludes the running engine, with the same message `sous
    run` gives, so that every command keeps the same gate.
15. As a user, I want the usage text of `sous` to list `issue` and its verbs,
    so that I discover them where the other commands are.

### Trackers

16. As a step author, I want the `Tracker` port to carry the authoring
    verbs (create, create a child, set the kind, set the body, add and
    remove a label, set the blockers, read the comments) and `Issue` to
    carry `kind`, so that a step or a command can author issues through
    `ctx.tracker` on any tracker.
17. As the author of a tracker module, I want `sous validate` to name every
    missing method including the new ones, so that a module that satisfies
    validate serves every `sous issue` verb.
18. As a GitHub user, I want blockers to be GitHub's native issue
    dependencies (`blocked_by`): `sous issue child --blocked-by` and `edit
    --blocked-by` write them, `view` and the run phase read them, so that a
    blocker is visible on the issue page and nothing parses the body.
19. As a GitHub user, I want `child` to link the child as a native sub-issue
    and `create --kind` / `edit --kind` to set the `type:<kind>` label,
    replacing any other `type:*` label, so that the tracker looks as it did
    when a human did it by hand.
20. As a beads user, I want `create` to make a bead of the kind's issue
    type (feature as epic, task, bug), `child` to make a bead under the
    parent with a `blocks` dependency per blocker, `edit --kind` to change
    the issue type, and `comments` to read the comment file the run writes,
    so that the same prompt plans against bd.
21. As a local-tracker user, I want `create` to write a new issue file with
    the next free integer id, `child` to append it to the parent's
    `children`, `--blocked-by` to set `blockedBy`, the kind to be a
    `type:<kind>` label, and `comments` to read the issue's comment file, so
    that a repository with no tracker service still plans through the same
    commands.
22. As a step author, I want nothing in `packages/core` to parse a `##
    Blocked by` section any more, including the fake tracker in
    `sous-factory/testing`, which records blockers as data and implements
    the authoring verbs in memory, so that a step test sets blockers as data
    and the section name belongs to no one.

### The starter's plan phase

23. As a planning session, I want `prompts/plan.md` to name the `sous issue`
    commands under the same bold verb names the prompt uses today (**read
    the issue**, **create a child**, **set ready** and the rest), so that
    the procedure reads as before and runs no `gh` or `bd` command of its
    own.
24. As a planning session, I want a child's body to be `## What to build` and
    `## Acceptance criteria` only, with `templates/child.md` saying so and
    the parent and the blockers given to `sous issue child`, so that nothing
    I write is parsed for structure.
25. As a user, I want `trackers/` to be gone from both starters, the
    starter's tests to pin the commands the prompt and the skill name
    instead of the sheet paths and verbs, and the `init` checklist and the
    manual's project tree to stop naming a sheet, so that nothing points at
    a file that no longer exists.
26. As a user adopting sous with `/sous-setup` or `/sous-migrate`, I want the
    skills to stop asking for a sheet and to point a module tracker at the
    manual's "write an adapter" chapter, so that adoption does not create a
    file nothing reads.
27. As the user of a step, I want `next-work` to keep picking the lowest open
    child whose blockers are all closed, through the port, unchanged in
    behaviour, so that the feature flow runs as before on native blockers.

### `sous-run` in the engine

28. As a user, I want the package to ship the `sous-run` skill and `sous
    init` to install it when a starter's `skills/INSTALL` lists `sous-run`
    and the starter has no folder of that name, so that every project gets
    the skill the engine's `--json` shape was written for.
29. As a starter author, I want an INSTALL entry to resolve to the starter's
    own `<skillsDir>/<name>` first and to the package's skill folder
    otherwise, and `sous validate` to resolve it the same way, so that a
    starter can override an engine skill by shipping a folder of that name
    and a missing name is still refused before init writes.
30. As a user, I want the shipped `sous-run` to read an issue with `sous issue
    view --json` and to set ready with `sous issue ready`, and to mention no
    sheet, so that the skill works on every tracker without prose per
    tracker.
31. As a user of the default or the minimal starter, I want neither starter
    to carry a `skills/sous-run` folder any more while both list `sous-run`
    in INSTALL, so that one copy of the skill exists and the starter tests
    stop comparing two.

### Documentation

32. As a reader of the manual, I want chapter 10 to describe blockers as
    native on every built-in tracker and the module contract to list the
    authoring verbs, chapter 12 to list `sous issue`, chapter 18 to become
    "write an adapter" with no sheet, chapter 17 to point the plan phase at
    the commands, and the changelog to carry the moves under `Breaking`, so
    that the manual describes the factory as it is.

## Implementation Decisions

- **The rule.** Engine: the CLI, the ports and their adapters, the executor
  and `ctx`, the run record, the skill installer, and a skill that uses only
  engine surface (`sous-run`). Starter: flows, steps, prompts, templates,
  verify checks, the vendored skills, `sous-plan` with its plan procedure.
  Consequences: a session reaches the tracker through `sous issue`, never
  through a sheet; a convention a starter's templates define is read on the
  starter's side, never hard-wired in core. The paragraph goes into
  CLAUDE.md's code map and the manual's chapter 2.
- **Port.** `Issue` gains `kind: "feature" | "task" | "bug" | undefined`.
  The port gains `create(input: {title, body, kind}) → id`,
  `createChild(parent, input: {title, body, blockedBy}) → id` (kind task,
  linked natively), `setKind(id, kind)`, `setBody(id, body)`,
  `addLabel(id, label)`, `removeLabel(id, label)`, `setBlockers(id, ids)`
  (replaces the list), `comments(id) → {at, body}[]`. `TRACKER_METHODS`
  lists them all; a module missing one fails `sous validate` as today.
  `blockers()` keeps its meaning (open blockers) and its callers.
- **Kind per tracker.** GitHub and local: the `type:<kind>` label, replacing
  any other `type:*`. Beads: the bead's issue type, feature as epic, read
  back as today. The CLI never spells `type:`.
- **Blockers per tracker.** GitHub: native issue dependencies through the
  REST `dependencies/blocked_by` endpoints (checked: they answer on the
  planning repository). Beads: `blocks` dependencies, as read today. Local:
  the `blockedBy` field. `parseBlockedBy` and every `## Blocked by` string
  leave `packages/core` and the fake; the fake keeps blockers in a map and
  takes them as an option. Children on a tracker that still carry the old
  section are not migrated; none are open.
- **Comments per tracker.** GitHub: the issue's comments. Beads and local:
  the comment file the adapter appends to, parsed back into `{at, body}`
  from its `## <ISO time>` headings.
- **`sous issue` command family.** `view <issue> [--json]`, `create --title
  --kind [--body-file] [--repo]`, `child <parent> --title [--body-file]
  [--blocked-by]...`, `edit <issue> [--body-file] [--kind]
  [--blocked-by]...`, `label <issue> [--add]... [--remove]...`, `ready
  <issue>`. The plain `view` renders the same data the `--json` form
  prints, built as data first and rendered second like `sous status`.
  `create` and `child` print the new ref alone on stdout (`#53`, or
  `sous#53` in a home) so a prompt can capture it. Bodies come from
  `--body-file`, `-` for stdin; no inline body flag. No comment and no close
  verb: the lifecycle owns those. The engine-range gate applies as for
  `run`.
- **Routing.** Issue ids resolve through the existing lookup: a bare id in a
  single repository; `<name>#<id>` or a search across the entries' trackers
  in a home, as `sous run` does. `create` needs an entry: `--repo <name>`,
  required in a home, refused in a single repository; on a shared tracker
  `create` adds `repo:<name>` itself. `child` uses the parent's entry and
  copies the parent's `repo:*` label. `ready` uses `setStateLabel` with
  `<labels>:ready`.
- **Package skill.** The package ships `skills/sous-run` (bundled like the
  starters, listed in the package's `files`). `sous init` resolves each
  INSTALL entry to the copied starter's `<skillsDir>/<name>` first, to the
  package's `skills/<name>` second, and refuses an entry neither holds;
  `validate` resolves the same way. Both starters delete `skills/sous-run`
  and keep the `sous-run` line. The starter test that compared the repo's
  `.claude/skills/sous-run` with the starter copy compares with the
  package's copy instead.
- **Plan prompt.** The bold verbs stay as the vocabulary; each verb's
  definition is now the command, written once in the prompt's inputs
  section instead of a sheet. The repo-label step shrinks to what `create`
  and `child` do not already cover (an existing issue without a label).
  `templates/child.md` loses `## Parent` and `## Blocked by`;
  `templates/task.md` and `child.md` lose their sheet references. The
  `next-work` README describes blockers as tracker data.
- **Minimal starter.** Drops `trackers/` and `skills/sous-run`, keeps
  `skills/INSTALL` with `sous-run`, README row updated.
- **Adoption skills.** `sous-setup` drops the sheet steps and points a module
  tracker at the manual; `sous-migrate` loses its sheet mentions.
- **Changelog.** One `Breaking` block: `## Blocked by` no longer read,
  `parseBlockedBy` gone from the public surface, the fake's new shape, the
  port's new methods, `sous-run` moved, sheets gone; `Added` for `sous
  issue`.

## Testing Decisions

- A good test observes behaviour through an existing seam: the exit code
  and the lines a command prints, the commands an adapter runs, the files
  the local adapter writes, the files `init` leaves behind.
- Adapters: GitHub and beads through the scripted `Exec` the adapter tests
  already inject, asserting the `gh` / `bd` invocations (sub-issue POST,
  `dependencies/blocked_by` GET and POST, label edits, `bd create`, `bd dep
  add`) and the parsed results; the local tracker through a temp directory,
  reading the JSON back. Prior art: `test/adapters/*.test.ts`.
- The command: `issueCommand(args, deps)` with `out`/`err` arrays and an
  injected lookup holding `fakeTracker` instances, one test per verb and
  per refusal, plus the home cases (`--repo`, `<name>#<id>`). Prior art:
  `test/commands/status.test.ts`, `homerun.test.ts`.
- The fake: its new verbs and blocker map tested where the fake is tested
  today; `parseBlockedBy` tests removed with the function.
- `init` and `validate`: a temp starter whose INSTALL lists `sous-run` with
  and without a folder of that name, and an injected package skills folder,
  asserting what lands in `.claude/skills/` and what the warnings say.
  Prior art: `test/commands/init.test.ts`, `validate.test.ts`.
- The starter: `prompts.test.ts` pins that `plan.md` names each `sous issue`
  verb and no `gh`/`bd` command and that no shipped file mentions
  `trackers/`; `skills.test.ts` and the two `starter.test.ts` pin the file
  lists without `trackers/` and `skills/sous-run`; the `next-work` test sets
  blockers through the fake's option instead of a body section.
- The package's `sous-run` skill: a core test pins that it names `sous issue
  view --json` and `sous issue ready` and no sheet, where the starter test
  did.

## Out of Scope

- The plan procedure itself and the flows and steps, beyond what removing
  the sheets and the body sections requires.
- How a starter's skills reach a session (planning#45, #46).
- A migration of existing children that carry a `## Blocked by` section.
- `sous issue comment` and `sous issue close`.
- A GraphQL or Octokit client for GitHub; the adapter stays on `gh`.
- Moving `sous-plan` into the engine: its procedure is the starter's
  opinion.

## Assumptions

- None.

## Open questions

- None.

## Decisions

- #53: the fake's array of comments is renamed `comments` -> `posted`, because the port's `comments(id)` takes the name on the same object; every test reading `tracker.comments` (core and both starters) reads `tracker.posted`, same shape, and the changelog says so under Breaking.
- #53: `Issue.kind` is optional (`kind?: IssueKind`) rather than a required `kind: ... | undefined`, so step tests and tracker modules that build an `Issue` literal keep compiling under `exactOptionalPropertyTypes`.
- #53: GitHub and beads already implement `comments` (GitHub's issue comments, beads' comment file) and derive `kind` on read, since `view` must work on them; only the writing verbs refuse with "<tracker>: the tracker does not support <verb> yet".
- #53: every `sous issue` failure exits 1, usage errors and the engine refusal included (`sous run` exits 2 for those); the refusal is `engineRefusalOf`'s text, the one `sous run` prints, behind `sous issue:` instead of `sous run:`.
- #53: `edit`, `label` and `ready` print nothing on success; only `create` and `child` print, their ref, so stdout stays capturable.
- #53: `name#id` in a single repository is refused, and a `--blocked-by name#id` whose entry keeps its issues on another tracker than the issue's is refused: blockers are ids of the issue's own tracker.
- #53: `ready` reads the `<labels>` prefix from the found entry's `.sous/sous.yaml`, not from the lookup entry, to leave `LookupEntry` unchanged.
- #53 review: the `comments` -> `posted` rename of the fake stays, with no shim. The criterion that the port carries `comments` forces it: the fake is the `Tracker` it is handed as, so `tracker.comments` must be the method `sous issue view` calls, and no value is both callable and equal to an array under `toEqual`. A shim could keep the method or the array under that name, not both. The criterion's "existing step tests pass unchanged" is about blockers (the `## Blocked by` fallback, which holds: no blocker assertion changed); the only edits to existing tests are the mechanical `.comments` -> `.posted`, and the changelog lists that under Breaking for projects' copied tests.
- #54 check: the issue lists `comments` among the verbs to build, but the GitHub adapter already returns the issue's comments as time and body (`gh issue view --json comments`, src/adapters/github.ts:152, from #53); the other six authoring verbs still refuse through `notYet("github")`, so the build is real minus `comments`, which only needs its test kept.
- #54 check: `parseBlockedBy` is not on the public surface (`sous-factory`, `/read`, `/testing` do not export it); it is exported from src/ports/tracker.ts:110 and re-exported from src/adapters/github.ts:38, and besides GitHub's `blockers()` it is called by the fake's body fallback (test/fakes/tracker.ts:84) and by the local (src/adapters/local-issues.ts:78) and beads (src/adapters/beads.ts:130) adapters to refuse a qualified ref; "gone from the exports" and "nowhere in the engine" therefore reach those two adapters too, which must find qualified refs another way.
- #54: GitHub's `create`, `setKind` and `addLabel` make a missing label with `gh label create` without `--force`, an "already exists" answer counting as done, so a label a human coloured keeps its colour; the lifecycle's state labels keep their `--force` create.
- #54: `beads` and `local` find a qualified ref only where blockers are data (`local`'s `blockedBy`; a bd `blocks` edge cannot hold one), so an `owner/repo#n` written under a body's `## Blocked by` is no longer refused by them but ignored like the rest of the section.
- #54: the fake's `issue()` default body drops its `## Blocked by\nNone` lines, since the testing package should carry no string of the section; a test reading the default body sees `## Acceptance criteria` only.
- #54: GitHub's `removeLabel` reads the issue first and runs no edit for a label it does not carry, as the port says an absent label is left alone; `setBlockers` also accepts an `owner/repo#n` id, adding it by its database id from that repository.
- #55 check: the issue lists `comments` among what to build, but the beads adapter already returns the comment file's entries as time and body and an empty list when the file is missing (`comments` in src/adapters/beads.ts:112, from #53, tested in test/adapters/beads.test.ts:157); the other six authoring verbs still refuse through `notYet("beads")` (src/adapters/beads.ts:109), and the manual's beads paragraph and the changelog say they fail, so the build is real minus `comments`, which only needs its test kept.
- #56: the package's skill lives in the package's own source, `packages/core/skills/sous-run/`, listed in `files`, rather than copied in by the bundle script like the starters: it has one copy and no build step, and `packageSkillsDir()` finds it from `src/` and from `dist/src/` as `bundledStartersDir()` finds `starter/`.
- #56: a packaged entry is installed from the package into the agents' skills folders and not copied into `.sous/skills/`, so the project holds no second copy to drift; a project that wants its own puts a folder of that name there, which then wins.
- #56: the refusal of an entry neither folder holds names both: `names no folder of <starter skills> or <package skills>`; `sous validate` reports it as the same line behind `warning:`, as it did for a missing starter folder.
- #56: the skill's guard rail "Never set a label other than `<labels>:ready`" reads "other than the one `sous issue ready` sets", since the skill no longer reads `tracker.labels` and `<labels>` would be undefined in it.
- #56: the skill's text pins moved from the default starter's `skills.test.ts` to `packages/core/test/sous-run-skill.test.ts`; the starter tests find the package's copy at `node_modules/sous-factory/skills/` beside the project, where npm installs the engine.
- #57 check: the issue has the `sous-migrate` skill ask for no sheet, but it never mentions one (its `trackers` lines, skills/sous-migrate/SKILL.md:179 and :222, are the `.sous/` folder and the entries' trackers); the sheets are real in both starters, `sous-setup` (SKILL.md:98-103), the plan prompt, the templates, the `init` checklist (src/commands/init.ts:159), the manual and the diagram, so the work stands, and for `sous-migrate` it is only the pointer of a module tracker to the manual's adapter chapter, if it needs one at all.
- #57 check: the manual's chapter to rename to "write an adapter" is "18. Use another tracker" (docs/manual.md:1430); the plan-flow diagram document is docs/PLAN-SKILL-FLOW.md.
- #57: the plan prompt runs the commands as `.sous/sous issue <verb>` from the checkout and passes a body as an absolute `--body-file` path or `-` with stdin, because the wrapper changes into `.sous/` and a relative path would resolve there; its ground rule "never run `./sous`" becomes "never run any other `sous` command than `sous issue`".
- #57: `sous-migrate` gains one paragraph mapping a ported skill's tracker calls onto `ctx.tracker` (module, `prepare`) or `sous issue` (agent) with the pointer to how-to 18 for a module tracker; both adoption skills are pinned by `packages/core/test/adoption-skills.test.ts`, since they live in the repository's `skills/`, which no starter test can read once a starter is copied into a project.
- #57: the starter pin scans every file of both starters, their tests included, for the word "sheet" and for a `trackers/<x>.md` path, so the word is banned from the starters outright; the patterns are written so they do not match their own source.
- #57 review: the starter pin reads only the files the STARTER list names, not every file under the root, and asserts that the list holds no `trackers/` path instead of that no `trackers/` folder exists: the starter tests run in a project's `.sous/`, where `trackers/<name>.ts` is a module adapter and worktrees, runs and logs hold any text; this replaces the earlier line that scanned every file of the starter.
- #57 review: the plan prompt's step 3 reads the run state from the run record (`sous status --json`, the entry's `runs`) beside the state labels, and its ground rule allows `sous status --json` besides `sous issue`, because bd marks a running bead by its claim and no label, and the deleted beads sheet was the only place that said so; the run record is tracker-agnostic and needs no engine change, while teaching `sous issue view` a running state would mean a synthetic label in the beads adapter that `setStateLabel` would then try to remove. A bd run on another machine stays invisible to the session, as a run's worktree there already was.

- #58 check: the issue names "the manual's architecture chapter", but the manual has none; the chapter that says what the engine is against the project is "2. Engine, project, UI" (docs/manual.md:264), which says nothing in the engine depends on the starter but carries no rule on what a second starter would not change, so the paragraph goes there.
- #58 check: the issue has the trackers chapter list every port method, the authoring verbs included, but "Writing a tracker module" (docs/manual.md:883) already lists all nineteen methods of the `Tracker` port (src/ports/tracker.ts:35-77), `create` to `comments` included, from #53-#55; that criterion only needs checking, while the CLAUDE.md and chapter 2 paragraphs are missing.
- #58 check: the changelog's Unreleased Breaking and Added already carry every line the issue lists, one entry each (CHANGELOG.md:5-65, `sous issue` under Added), so the work there is coherence, not new lines; what is stale is the minimal starter's Added entry, which still says it copies "the `sous-run` skill, the tracker sheets" (CHANGELOG.md:136-137), while starters/minimal has no `trackers/` and its skills/INSTALL names the package's `sous-run`.

## Further Notes

- GitHub's issue dependencies API (`GET/POST/DELETE
  repos/{owner}/{repo}/issues/{n}/dependencies/blocked_by`) was checked
  against the planning repository on 2026-12-05 and answers with a list.
- The planning repository's open children carry no `## Blocked by` section
  that matters: all children of merged features are closed.
- #55: beads' `createChild` passes `--no-inherit-labels`, since bd copies a parent's labels (a `sous:ready` or `sous:blocked` included) by default; a child starts with no labels as on GitHub and local, and `sous issue child` copies the `repo:*` label itself.
- #55: beads' `createChild` writes blockers with `bd dep add <child> <blocker>` after `bd create`, not `bd create --deps blocks:<id>`, because bd reads `--deps blocks:X` the other way round (X becomes blocked by the new bead); `sous issue child` checks every blocker exists before the adapter runs.
- #55: beads' `setBody` writes the body as `--description` and clears `--design`, `--acceptance` and `--notes`, because `getIssue` joins those four fields; otherwise the body would not read back as written.
- #55: `notYet` leaves `src/ports/tracker.ts` with its last caller, and the manual's chapter 12 and the changelog's `sous issue` entry stop saying the writing verbs fail on `github` and `beads`, a line #54 left stale for GitHub.
- #58: the changelog's Unreleased Breaking and Added entries for #47 stay as the children wrote them, one each and in their order, since none repeats another; the only edit there is the minimal starter's Added line, which named the `sous-run` skill and the tracker sheets among the copied files and now names its `skills/INSTALL` listing the package's `sous-run`.
