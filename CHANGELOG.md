# Changelog

What changed for people who run sous, write steps or adapt the starter.
One section per version, newest first; the release workflow publishes the
section of the tagged version as the GitHub Release. Versions before 0.4.0
are described in their annotated tag messages (`git tag -n99 v0.3.0`).

## Unreleased

### Added

- **A blocked run's branch leaves the machine.** With `remote: origin` in
  `sous.yaml`, a run pushes its branch to that remote on the way into
  `blocked`, under either lifecycle, and the blocked comment names
  `origin/<branch>` (or carries git's error when the push failed; the run
  stays blocked either way). The next run of the issue fetches the branch
  and fast-forwards the worktree before the first step, so a spec amended,
  a test fixed or a commit pushed from another machine is what the run
  continues on. A branch whose remote copy diverged is left alone: the run
  blocks again without a step, its comment naming both heads. A first start
  and the rerun of a crashed run neither push nor fetch; without `remote`
  nothing changes. Steps read the setting as `ctx.remote`; the push and the
  fast-forward are the run events `branch.push` and `branch.sync`, printed
  as `pushed <branch> to <remote>` and `fast-forwarded <branch> from
  <remote>`. The git port gains `remoteHead`, and its `fastForward` treats a
  branch the remote does not hold as nothing to do.
- **A block has a kind: fix or decision.** A flow route `to: blocked` may
  say `kind: decision` for a run that did its work and waits for a verdict
  taken elsewhere; `kind: fix`, the default and what an exhausted step
  always is, is today's blocked. A decision block keeps `<labels>:blocked`,
  the worktree and the re-entry, but reads as waiting: `waiting in <step>
  after <duration>` at info, exit code 0, a `waiting` row in `sous status`
  outside the issues needing attention, "Waiting" in amber in the run
  viewer, and the comment ``Waiting in `<step>`: <the step's last
  summary>`` with the branch and how the run resumes. A block that would
  post the same comment for the same kind as the run's last one posts
  none. The `run.end` event carries the kind, the session `blockedKind`
  and `lastBlock`, and each step record the `summary` of its last
  envelope. `sous watch` re-checks this machine's decision blocks every
  `recheckMinutes` (a new setting, default 10, `0` off) by setting
  `<labels>:ready`. `validate` refuses `kind` on a route to anything but
  `blocked`.

### Changed

- **The `feature` flow ends in a pull request.** The default starter gains
  the module step `pull-request`, and `feature` routes `sync` to it where
  it routed to `merge`; `task` keeps the local squash. The first visit
  pushes the branch to `remote:` (required: the step fails naming the
  setting without it), opens a squash PR through `gh` with the merge
  message as title and the merge comment's sub-issues and minor findings
  as body (`For #N.`, no closing keyword), turns on squash auto-merge when
  the repository allows it, comments the URL on the issue and blocks as a
  decision, "awaiting review: <url>". Every `gh` command names the
  repository of the remote's URL, so a fork with an upstream gets its PR
  where the branch was pushed. Each re-entry reads the PR: merged ends the
  run `done` after fast-forwarding the local base, removing the worktree
  and branch and setting `sous:merged`; a changes-requested review goes to
  `fix-review-full` with the review and its `path:line` comments as input,
  once per review (by its id, whatever head it was left on), so a fix
  round that commits nothing waits for the reviewer instead of looping; a
  conflict with the base goes to `sync` after the step fast-forwards the
  local base from the remote; a PR merged without commits made locally
  since (`unlanded`) blocks as a fix and cleans nothing up; an approval
  without auto-merge is squash-merged by the step, and a merge GitHub
  refuses (checks, an out-of-date branch, protection) waits as a decision
  naming the refusal; closed without merge blocks as a fix; new commits
  are pushed to the same PR. A rerun after a crash completes what the
  crashed visit left undone: auto-merge and the link on the issue for a
  PR it opened, the label and the comment for a PR it already cleaned up
  after. An open PR the step has no answer about (that crash, a rerun
  after `--restart`, a PR a human opened from the branch) gets the local
  head pushed first, then only what is missing: auto-merge unless the PR
  has it, the link unless a comment on the issue already names the PR.
  The step reads only its own earlier outputs, never another step's that
  happens to carry the PR's URL. It never force-pushes, rebases or deletes the remote branch. A
  project on the starter's `feature` flow sets `remote:` and authenticates
  `gh`, or routes `sync` back to `merge`.
- **An unreadable run record says what to do, and the daemon blocks on it.**
  A `session.json` from another schema version, or one on the current
  version that fails the schema, made `sous run` exit 1 with the
  validator's raw list. It now prints one line: the record's path, both
  schema versions (or the first problem in plain words, such as `step
  hello-world of scope 7 lacks costUnknown`) and `--restart` as the way
  out; the full list is logged at `debug`. `sous watch` blocks such an
  issue with that line as the comment and logs it at `warn`, instead of
  leaving it `<labels>:ready` and skipping it in silence. `sous status`
  lists the run folder under the rows needing attention with the new state
  `unreadable`, also in `--json`. A `session.json` that is not JSON keeps
  its error.

## 0.11.0

### Added

- **The bench pins the session resume.** Both starters' `bench` flow ends in
  a third step, `remember`: the agent chooses a word, the eval rejects it on
  purpose, and the retry in the resumed session must answer the same word
  without being told it. `sous run <issue> --flow bench` is now a smoke test
  of a provider's `resume` as well as of its answer; verified with Claude,
  OpenCode and Copilot.
- **OpenCode as an agent provider.** A flow entry names
  `agent: { kind: opencode, model: <provider>/<model> }` and the step runs
  through `opencode run --format json`, the prompt on stdin, the model
  passed unchanged (`provider/model#variant` too), `resume:` continuing the
  OpenCode session. Its text, tool calls (`read(src/a.ts)`,
  `skill(grilling)`), usage and cost land in the agent log and the run
  record; an OpenCode `error` is what the call answers with, so the
  iteration fails with its reason. `sous init`
  installs the listed skills into `.agents/skills/` for a flow naming
  `opencode`. A validation error for an unknown `kind` now lists the known
  ones.
- **GitHub Copilot CLI as an agent provider.** A flow entry names
  `agent: { kind: copilot, model: <model> }` and the step runs through
  `copilot --output-format json --allow-all-tools`, the prompt piped on
  stdin, auto-update off, `resume:` continuing the Copilot session through
  `--resume=<session>`. Its answer, its final `result` as the finished
  signal and the tool calls its stream names land in the agent log and the
  run record; a failed turn's `session.error` message, or else a failed
  `result`, is the answer the log shows, once. Copilot
  reports no usage or cost, so its cost shows as unknown. `sous init`
  installs the listed skills into `.agents/skills/` for a flow naming
  `copilot`. A provider's command may now carry environment variables for
  its process.

## 0.10.1

### Added

- **`sous run` has log levels.** `--log quiet|error|warn|info|debug|trace`,
  or `SOUS_LOG` without the flag, `info` without either. What the run
  prints is rendered from its events: at `info` one line per step start,
  one per transition with its duration and cost (a step without an agent
  shows its summary there) and one end line; a blocked or interrupted
  run is a warning, a crash an error, so `--log quiet` still shows a run
  that needs a human. `debug` adds the iterations, summaries, eval and
  `prepare` verdicts, each tracker request (`gh issue view 83`,
  `bd update bd-a3f8`) and each agent process with its provider, model
  and resumed session; `trace` adds every git and host command with its
  working directory and each line the agent writes to its log, as it is
  written. Every line starts with the local date and time;
  warnings and errors go to stderr. A home repository passes `--log` on
  to the entry's run. `sous-factory/testing` exports `fakeLogger` beside
  `silentLog`.
- **`sous watch` shows a run's progress.** It takes `--log` and
  `SOUS_LOG` like `sous run` and prints, for each run it started, the
  lines `sous run` would print at the same level, read from the run's
  events once a second and each prefixed with the issue
  (`#83 implement -> review (4 min, $2.10)`). Its own lines have levels:
  started and skipped at `info`, a failed run and a second crash at
  `warn`, a poll that started nothing at `debug`, so an idle daemon at
  `info` is silent. The run's stdout is no longer read; the `pushed`
  line shows on the merge step's transition line.

### Changed

- **The plan phase asks its rounds through AskUserQuestion.** Where the
  agent has the tool, `/sous-plan` puts each grilling round through it,
  at most four questions per call with the recommended answer as the
  first option, so the human answers one question after the other with
  the choices in front of them; without the tool the vendored skill's
  numbered text format stays. The vendored `grilling` skill is unchanged.

- **`/sous-setup` asks which starter to install.** Before `init` it
  offers `default` (the plan-and-deliver loop, recommended) or `minimal`
  (the start for writing your own flows) and runs `npx sous init
  --starter minimal` for the latter, also for the listed repositories of
  a several-repository setup. It then adapts only the files the copied
  starter has, and describes skill installation as what the starter's
  `skills/INSTALL` lists.

### Fixed

- **An agent that stays alive after its final answer no longer costs the
  idle timeout and skips the eval.** Once Claude's `result` line or
  Codex's `turn.completed` arrives, the process gets five seconds to exit
  and is then stopped; the call succeeds and the step's eval runs. An
  idle timeout after a complete envelope also returns that envelope. The
  `iteration.agent.end` event of such a call carries `stopped:
  "after-answer"` and its log the line "stopped after its answer".
  Reported as sousfactory/sous#3.

- **Starter test: the `ctx.skillsDir` check reads the starter's own files
  only.** It walked everything under `.sous/`, so in a project an old run
  log under `logs/` that quoted the placeholder failed `npm test` in
  `.sous/`; it now reads the starter's file list, like the other checks.

## 0.10.0

### Breaking

- **The `Tracker` port gains the authoring verbs and `Issue` a kind.**
  `create`, `createChild`, `setKind`, `setBody`, `addLabel`,
  `removeLabel`, `setBlockers` and `comments` join the port, and `Issue`
  carries an optional `kind` (`feature`, `task` or `bug`). A tracker
  module that lacks one of them fails `sous validate` and `sous run`,
  naming each missing method; add them (chapter 10 of the manual has the
  template). The built-in `github`, `beads` and `local` trackers
  implement them all. On `beads` a kind is the bead's issue type (a
  feature an epic), a child is a task made with `bd create --parent`,
  its blockers `blocks` dependencies, and `comments` reads the comment
  file the run writes.
- **GitHub blockers are native issue dependencies; `## Blocked by` is no
  longer read.** The `github` tracker's `blockers()` reads the issue's
  "blocked by" dependencies, and `createChild` and `setBlockers` write
  them; a blocker named only under a `## Blocked by` heading in the body
  no longer holds the issue back. Record it as a dependency on the issue
  page (or with `setBlockers`). No adapter reads the section any more:
  `beads` and `local` no longer refuse an `owner/repo#n` written there.
  `parseBlockedBy` is gone, also from `sous-factory`'s GitHub adapter
  module.
- **`fakeTracker`'s record of comments is `posted`.** The port's
  `comments(id)` took the name: a step test that read
  `tracker.comments` reads `tracker.posted`, same shape. The fake also
  takes blockers as data (`fakeTracker({ blockers: { "14": ["12"] } })`,
  `blockedBy`, `setBlockers`) and only so: a body's `## Blocked by`
  section is not read, so a step test that wrote blockers into a body
  sets them through the `blockers` option. `issue()`'s default body no
  longer carries the section. It implements the new verbs in memory.
- **`sous-run` ships in the engine package; the starters carry no copy.**
  `sous init` resolves each `skills/INSTALL` entry to the starter's own
  `skills/<name>` first and to the package's skill of that name second,
  so both starters keep the `sous-run` line and init installs the
  package's copy (a starter overrides it with a folder of that name); an
  entry neither holds still stops init before it writes, and `sous
  validate` resolves entries the same way. The skill reads an issue with
  `sous issue view --json` and sets ready with `sous issue ready` instead
  of a tracker sheet's verbs. A project's `.sous/skills/sous-run/` from an
  earlier init keeps winning; delete it to take the engine's, and re-run
  `sous init --force` (or copy the package's `skills/sous-run/` into
  `.claude/skills/` by hand) to install it.
- **The tracker sheets are gone; the plan prompt runs `sous issue`.**
  Neither starter ships `trackers/` any more. `prompts/plan.md` keeps its
  bold verbs (**read the issue**, **create a child**, **set ready**, …)
  and defines each, once in its inputs, as the `sous issue` command that
  does it, so it runs no `gh` or `bd` command of its own and plans the
  same on every tracker; the repo-label step at GO now covers only an
  existing issue, since `create` and `child` label what they make. A
  child's body (`templates/child.md`) is `## What to build` and
  `## Acceptance criteria` only: the parent and the blockers go to
  `sous issue child` and `--blocked-by`. A project upgrading copies
  `prompts/plan.md` and `templates/` from the starter and deletes
  `.sous/trackers/*.md`; a tracker module needs no prose twin, only the
  port's methods (manual how-to 18, now "Write an adapter"), and
  `/sous-setup` asks for none.

### Changed

- **Starter: the review prompt asks the reviewer to finish both axes over
  the whole diff before reporting**, so a failing review lists every
  `major` it found, not the first ones, and the fix step works from a
  complete list.
- **Starter: every child carries a measured touch list.** `/sous-plan`
  runs `git grep -l` for the names a slice introduces, renames or removes
  and writes the hits under `## Where` in the child's body, grouped as
  source, tests and docs; above 50 files the quiz is shown again with the
  list. The implement step opens every listed file before writing and
  names in its summary any it leaves untouched; the review uses the list
  as a checklist, and a listed file left stale with no reason is a
  `major`. A task or bug has no list and is built as before.
- **Starter: the plan prompt starts from one child.** One coherent change
  is one child; a split needs a reason the planner can name (a deliverable
  usable on its own, work the rest waits for, more than one context window
  can hold), and the quiz shows that reason. Touching another part of the
  repository, or a criterion list that reads like places to update, is no
  reason.
- **`sous init` installs the skills `skills/INSTALL` lists, not just
  `/sous-plan` and `sous-run`.** One entry per line, `<name>` or
  `<name> model-invocable`; each listed folder goes whole into the skills
  folder of every agent the flows name (`.claude/skills/` for `claude`,
  `.agents/skills/` for `codex`). An entry marked `model-invocable` is
  installed without its `disable-model-invocation:` and
  `allow_implicit_invocation:` lines. A starter without the list installs
  no skill; an entry naming a missing folder, or a skill folder the
  repository already has (unless `--force`, which replaces it whole), stops
  init before it writes.
- **Prompts reach a skill through the Skill tool; `ctx.skillsDir` is
  gone.** The starter's prompts say "call the Skill tool with "<skill>""
  and reach the copy `init` installed, instead of a `SKILL.md` path; the
  rules that mapped a Skill tool call or `/<name>` to a file are gone, the
  overrides that change behaviour stay. A prompt still using
  `{{ctx.skillsDir}}` fails `sous validate` like any unknown placeholder:
  replace it with the Skill tool wording. The `skillsDir` setting stays,
  as the folder `init` installs from.
- **The skill audit and the `skills` envelope field are gone.** The
  output contract asks for `summary`, `commits` and `output` only; an
  agent that still answers with a `skills` list is accepted and the list
  ignored. No run writes a `skills` event and none warns about skills
  anymore; the agent log's one line per tool call names every Skill call.
  `sous status` and `sous ui` skip the `skills` events of older run
  records. A step module or test that built an `Envelope` with `skills`
  drops the field; `SkillReport` is no longer exported.
- **`sous validate` warns about the listed skills.** `warning:
  ~/.claude/skills/<name> shadows .claude/skills/<name>; Claude Code
  prefers the personal copy` for a listed skill the home directory also
  holds, and `warning: .claude/skills/<name> missing; run sous init` for
  one absent from an agent's skills folder. Both leave the exit code at 0;
  without `skills/INSTALL` validate says nothing about skills.
- **Starter: the vendored skills are re-vendored from mattpocock/skills
  `72188b2` (2026-12-04), was `ed37663`.** Copy `.sous/skills/` from the
  new starter, and carry these over into prompts you adapted:
  - `codebase-design` is new, beside the others: `tdd` points at it for
    the module, interface and seam vocabulary.
  - `resolving-merge-conflicts` is gone upstream; its steps are folded into
    `steps/sync-resolve/prompt.md`, which names no skill folder now.
  - `domain-modeling` keeps the glossary in `GLOSSARY.md`
    (`GLOSSARY-MAP.md`, `GLOSSARY-FORMAT.md`), was `CONTEXT.md`. An
    existing `CONTEXT.md` stays: `/sous-plan` reads it as the glossary
    while `GLOSSARY.md` is missing and renames it when it first writes a
    term, committed with the spec.
  - `grilling` asks in rounds (the whole frontier, numbered, a
    recommendation each, worded so "yes" accepts it); `plan.md` says so
    instead of "one question at a time".
  - Skills call each other with "call the Skill tool with "name"". The
    `implement` and `fix` prompts, and `plan.md`, map that and `/name` to
    the vendored copy; `implement` skips the skill's ticket fetch and its
    final code-review; `review` replaces the skill's diff command and
    two-heading report with its own.

### Added

- **`sous issue view | create | child | edit | label | ready`.** The
  configured tracker as one command family, for a planning session or a
  skill that cannot call the engine's adapters. `view` prints ref, title,
  state, kind, labels, parent, children, open blockers, comments and the
  body (`--json`: the same as one object); `create` and `child` print the
  new ref alone; `edit` replaces only what its flags name; `label` adds
  and removes labels; `ready` sets `<labels>:ready`. A body comes from
  `--body-file <f>` or stdin (`-`). `<issue>` takes the forms `sous run`
  takes, in a single repository and in a home, where `create` needs
  `--repo <name>`. Every input is checked before anything is written.
  Works on the `github`, `beads` and `local` trackers.
- **A minimal bundled starter: `sous init --starter minimal`.** It copies
  the `bench` flow with its module step `hello-world` and agent step
  `tell-a-joke`, a `skills/INSTALL` naming the package's `sous-run`, the
  test harness and a README on adding a step and a flow: the start for
  writing your own flows, with no plan prompt, templates or vendored
  skills. `--starter`
  now takes a bundled starter's name (`default`, `minimal`) or a folder; a
  name that is not bundled is refused with the bundled ones. The package
  carries the starters as `starter/default` and `starter/minimal`; `sous
  init` without the flag copies the default as before. The checklist init
  prints leaves out the items whose files the copied starter lacks.

### Fixed

- **A run started with a short id is locked under the tracker's id.**
  `sous run abc.1` on a tracker that resolves it to `proj-abc.1` took its
  lock as `abc.1` while the run record, branch and worktree were named
  `proj-abc.1`: `sous status` and the UI showed one run twice, `sous run
  proj-abc.1` could start beside it, and `sous status abc.1` found no
  session. `sous run` now resolves the issue before it takes the lock and
  locks the resolved id, so both spellings contend for one lock, the run
  shows once and `sous watch` sees it; `sous status <issue>` asks the
  tracker for the resolved id when there is no session under the id as
  typed. An id the tracker does not know fails before any lock is taken.
- **The plan prompt works in a home repository again.** An entry's
  checkout holds definitions only, so its `.sous/sous issue` was a
  command not found on the first tracker verb. In a home the session now
  runs every `sous issue` verb and `sous status --json` with the home's
  `.sous/sous`, `--repo <name>` on `create` and `<name>#<id>` refs
  elsewhere; the settings, templates, preconditions and the spec stay in
  the entry's checkout.
- **GitHub state labels keep a human's colour.** `sous:running`,
  `sous:blocked`, `sous:merged` and `sous:ready` were created with
  `--force` on every run, overwriting the colour and description a human
  gave the label; they are now created once and left alone when they exist,
  as `type:*` and `repo:*` already were.
- **`sous-run` skill: the status answer renders as markdown.** The layout block is marked as markdown source to write as plain text, not inside a code fence, so the table shows as a table; blank lines keep the mode, daemon and UI lines apart; a title prefixed with the entry's name (`<name>: …`) drops the prefix in the table.

## 0.9.0

### Breaking

- **`sous.yaml`: one `tracker:` block says where the issues live.** The
  type, the location, whether the tracker is shared and the label prefix
  are one block, and the location has no default: the github adapter
  addresses `tracker.repo` on every call and never falls back to the
  checkout's origin; `local` needs `dir`; `beads` takes the checkout.
  `type`, `shared` and `labels` are required, and a module type takes its
  further keys under the same block. `sous validate`, `sous run` and
  `sous watch` refuse a `sous.yaml` without the block.

  ```yaml
  # before                          # after
  tracker: github                   tracker:
  trackerOptions:                     type: github
    repo: acme/web                    repo: acme/web
  labelPrefix: sous                   shared: false
                                      labels: sous
  ```

  The old keys are refused by `sous validate`, `sous run`, `sous watch`
  and the run viewer, one message each: `tracker is now a block: …`
  showing the block of the string's own type (`tracker: beads` with
  `type: beads`, `tracker: local` with `type: local, dir: issues`, a
  module path with `type: <path>`), `trackerOptions.repo is now
  tracker.repo`, `labelPrefix is now tracker.labels`. `sous init --starter`
  refuses a starter whose `sous.yaml` still has one of them, naming the
  file and line, before copying anything. `sous init` writes the block
  with `shared: false`, `labels: sous` and `repo` read from the
  checkout's origin when it is a github.com URL of exactly `owner/name`;
  without one (no origin, another host, a longer path) it writes `repo:
  owner/name` and says so, the one `sous.yaml` it writes that is refused
  until replaced. A
  tracker module still receives the label prefix as `env.labelPrefix`,
  and the block as its options.
- **`sous watch` runs an issue where its tracker lives.** An issue listed
  by an unshared tracker (`shared: false`) runs in the repository whose
  tracker listed it, with no `repo:*` label needed, in a home repository
  too; one naming another repository is skipped. On a shared tracker the
  one `repo:<name>` label picks the repository, and an unlabelled issue is
  skipped once with `tracker <location> is shared; add repo:<name>`. A
  shared issue listed by several entries runs once, and its start is
  preceded by `#42: running in web (acme/planning)`. Two `repos:` entries
  on one tracker without `shared: true` in both are a `sous validate`
  error in the home and a `sous watch` refusal naming both; both judge
  the entries the daemon loads, so an entry set aside for its `engine:`
  is not counted.
- **`sous run` in a home repository looks the issue up as `sous watch`
  does; `--repo` is gone.** `sous run 42` asks every distinct tracker of
  the `repos:` entries (by type and location) for issue 42, ready label or
  not, and runs it where the routing rule of `sous watch` says, so a home
  repository needs no tracker of its own. The arguments are read before
  any entry loads, so a usage error or `--repo` comes first. A number
  several trackers hold exits 2 listing `sous run <name>#42` once per
  tracker that holds it; `sous run web#42` loads and asks entry web
  alone, so another entry's broken settings do not stop it. Not found,
  or closed wherever found, exits 2 naming the trackers asked; not found
  also names the entries set aside and so not asked. `sous run 42 --repo
  api` exits 2 naming `sous run api#42`: update scripts to the qualified
  form. The command is `sous run <issue | name#issue> [--flow <name>]
  [--restart]`; outside a home repository the id goes to the tracker as
  typed but for one leading `#`, so an id containing `#` runs.
  Only a definite miss counts: a tracker that fails to answer stops the
  lookup with exit 2 naming it and its error. A tracker module's
  `getIssue` throws `IssueNotFoundError` from `sous-factory` (or any error
  with `code: "ISSUE_NOT_FOUND"`) for an id it has no issue under; any
  other error it throws stops `sous run` in a home repository.
- **`sous run <issue>`: the flow comes from the issue's labels.** The
  command is `sous run <issue | name#issue> [--flow <name>] [--restart]`. Without
  `--flow` the one flow whose `allowedLabels` accept the issue runs; none
  or several is exit 2 with a message naming the labels, or the flows and
  whether the issue carries several `type:*` labels or several flows
  declare one. A flow without `allowedLabels` (the starter's `bench`) is
  never picked and runs only as `sous run <issue> --flow bench`; `--flow`
  on a flow whose `allowedLabels` exclude the issue is refused as before.
  The old form `sous run task 42` is rejected with exit 2 and the new one
  in its message: update scripts to `sous run 42` or `sous run 42 --flow
  task`. `sous watch` picks with the same rule, so a kind-less ready issue
  no longer starts a flow without `allowedLabels`, and starts its runs as
  `sous run <issue> --flow <flow>`. The blocked comment, the `/sous-plan`
  report and `sous init` name `sous run <issue>`.
- **A project tracker module implements `list`.** `sous validate` and
  `sous run` report a module without it as lacking `list`; one that has
  no way to search returns the matching issues it knows of, or `[]`, in
  ascending numeric id order, as the `Tracker` port now says.
- **`engine:` in `sous.yaml` is required.** Existing projects add
  `engine: ^<their version>` to `.sous/sous.yaml` (`^0.8.0` on 0.8.0), as
  `sous init` writes it. `sous run` and `sous watch` refuse a repository
  without the key, or with a value that is no semver range, with exit 2
  and their prefix before any lock, naming the key and the line to add,
  or the value; `sous validate` reports the missing key as an error, a
  home repository's own included. `/sous-migrate` adds the line first.
- **A `.sous/` is an ES module package.** `sous validate` reports a
  `.sous/package.json` that is missing or lacks `"type": "module"`, and
  names the fix: steps loaded as CommonJS cannot import `sous-factory`.
- **`session.json` is schema version 10.** It gained the `engine` field;
  an older engine reports a new record as another schema version, and
  `sous ui` shows it unreadable with both versions. Finish or `--restart`
  runs started by an older engine before upgrading.

### Changed

- **`/sous-setup` asks for one repository or several; `/sous-migrate`
  moves a repository to definitions-only.** Setup asks first, before
  writing, recommending one repository for a single checkout; for
  several it installs or extends the home repository's `repos:`, writes
  each listed repository's `.sous/` with `sous init --no-install`,
  offers the dev install there for authoring, and names `sous watch` and,
  for a shared planning tracker, the `repo:<name>` labels to create. In
  both paths it writes each repository's `tracker:` block with you (type,
  location, `shared`, `labels`); a repository's own tracker needs no
  label. Manual how-tos 20 and 21 describe the one lookup with an example
  of repositories owning their issues and one of a shared tracker. With a home repository found beside
  the checkout or named, `/sous-migrate` offers to remove a repository's
  `sous` wrapper and `node_modules`, keep `package.json`, add `engine:`,
  register it in `repos:`, and tells its users what to type instead of
  `./sous`. Neither skill runs `sous run` any more: both print the smoke
  test for you to run.
- **`sous watch` runs listed repositories with its own engine.** The
  daemon starts each run as its own CLI with `SOUS_ROOT` at the
  repository's `.sous/`, never the repository's `.sous/sous` wrapper or
  install, and its start line shows that command and the checkout. A
  listed repository needs `.sous/sous.yaml` and an `engine:` range the
  daemon satisfies; a missing wrapper or `node_modules` no longer sets it
  aside, and `sous validate` no longer reports one. `sous run <issue>` in
  a home repository runs the issue in the `repos:` entry the daemon's
  lookup picks, or the one `sous run <name>#<issue>` names;
  lock, run record, logs and worktree stay in that repository's `.sous/`.
  That `sous run` refuses an entry the daemon would set aside, without
  `engine:` or outside its range, with the daemon's reason. Both start a
  child with the parent's loader flags only (`--import`, `--loader`,
  `--require`), so `sous watch --inspect` no longer makes every run fight
  for the debugger port.
- **A prerelease engine runs the repositories of its line.** `1.3.0-rc.1`
  satisfies `engine: ^1.2.0`; `1.2.0-rc.1`, which precedes `1.2.0`, does
  not.
- **`sous run` prints what a code step did.** After a module step's
  `start` line the run prints the step's summary, so the output shows
  `merge: squashed … into main as abc1234, pushed main to origin`, the
  line `sous watch` passes on for the runs it starts.
- **`/sous-plan` labels what it plans `repo:<name>` on a shared
  tracker.** The plan prompt and the tracker sheets read `tracker.type`
  and `tracker.labels` from the `tracker:` block. On a shared tracker
  (`tracker.shared: true`), at GO the issue and every child get one
  `repo:<name>` label, created in the tracker when missing: the
  repository's own name, or in a home repository the `repos:` entry the
  session asks for first, whose checkout then supplies the settings,
  tracker and templates and receives the spec and its commit. On a
  repository's own tracker it sets none. The github sheet addresses
  `tracker.repo` with `-R` on every `gh` call. A feature's children carry
  the parent's label; a feature split across
  repositories is refused as an epic. The tracker sheets
  gain **set the repo label**, and `templates/child.md` names the label.
- **`/sous-plan` asks whether the work may start now.** After GO and
  publishing, a second gate asks one question, recommending yes. On a yes
  the session sets `sous:ready` on the planned issue, never on a feature's
  children, creating the label where the tracker needs it, so `sous watch`
  picks it up; on a no the report names `sous:ready` as the manual step
  beside `./sous run`. The ground rules make `sous:ready` the one state
  label the session may set; it still never runs `./sous`. The tracker
  sheets gain **set ready**.

### Added

- **The `sous-run` skill: the factory from a Claude Code session.**
  `sous init` installs it into `.claude/skills/sous-run` next to
  `/sous-plan` and names both. The model invokes it on "what is
  running", "how is 42 doing", "run 42", "42 is blocked, what now" or
  "what happened on 42" (or `/sous-run <words>`): it reads `sous status
  --json`, answers status in one fixed layout, starts an issue named in
  the same turn, sets `<labels>:ready` on an explicit ask, explains a
  blocked run and condenses a report. It never pushes, edits a worktree,
  closes an issue or runs `sous watch`.
- **`sous status` without an issue: the factory overview.** It says
  whether this is a single repository or a home with its entries, each
  entry's tracker, whether a daemon runs and the run viewer answers, and
  one table of the issues that need attention: running, blocked, crashed,
  interrupted and ready. An issue handed back with `<labels>:ready` after
  a block, a crash or an interrupt is a ready row, as `sous watch` sees
  it. A tracker that is not built or does not answer, or a title it does
  not give, costs that entry a note line, never the overview: it prints
  the other entries and exits 0. `sous status <issue>` prints one issue's
  facts and timeline as before.
- **`sous status --json` and `sous status <issue> --json`.** Both forms
  print the same facts as one JSON document with stable keys, for a
  script or a skill to read instead of the text.
- **`sous init --no-install [<path>]`: a definitions-only `.sous/`.** It
  copies the starter and writes `engine:` but no `sous` wrapper and runs
  no `npm install`, for a repository a home repository's engine runs;
  `package.json` stays for the editor and the tests, as the checklist
  says. A path argument initialises that repository, and the checklist
  names the `repos:` entry to add in the current one. The manual's install
  chapter opens with the choice between one repository and several.
- **`engine:` in `sous.yaml`: the engine range a repository's definitions
  were written for.** `sous init` writes a caret on the version that ran it
  (`engine: ^0.9.0`). `sous run` and `sous watch` refuse a repository
  whose range the running engine does not satisfy with exit 2, before any
  lock, naming engine, range and repository, and over `repos:` the daemon
  skips such an entry, saying why once. `sous validate` rejects a value
  that is not a semver range and, in a home repository, reports each
  listed repository outside its range; `sous ui` shows it as an error row.
  `session.json` records the engine version that started the run, and
  `sous status` shows it.
- **`sous-factory` in a project's modules is the engine running the
  command.** `sous run`, `sous watch` and `sous validate` map
  `sous-factory`, `sous-factory/read` and `sous-factory/testing` in steps,
  evals, prepares and tracker modules to the running engine's own modules,
  one instance shared with the engine, so `instanceof SousError` holds in a
  step, and a `.sous/` without `node_modules` runs from an engine installed elsewhere,
  and a repository's own install on another version no longer mixes into
  a run. Every other import resolves through the repository's
  `node_modules` as before; `npx vitest` and `tsc` in `.sous/` still use
  the repository's install.
- **`tracker.list({ labels })`: the open issues carrying every named
  label, in ascending numeric id order.** The GitHub tracker pages through
  every matching issue with `gh api --paginate` (no cap; pull requests
  left out), beads asks `bd list`, the local tracker scans its folder, and
  `fakeTracker` in `sous-factory/testing` answers from its seeded issues.
  Closed issues and issues carrying only some of the labels are left out.
- **The starter `merge` step pushes what it merged, when asked.** With
  `push: origin` on its entry it fast-forwards the base branch from
  `origin` before the freshness check (a moved remote base routes back to
  `sync` under `resync`), squashes, and pushes the base branch, all under
  the repository lock; the summary and the issue comment name the push. A
  base that diverged from the remote's fails the step before squashing; a
  failed push keeps the squash locally and says so on the issue. Without
  the input nothing is fetched or pushed. The starter flows show the line
  commented out. The git port gains `fastForward(cwd, branch, remote)` and
  `push(cwd, branch, remote)`, and `fakeGit` in `sous-factory/testing`
  scripts them (`remoteAhead`, `diverged`, `pushError`, `pushed`).
- **`sous watch` runs the repository unattended.** It polls the tracker
  (every 60 seconds, `--interval <seconds>`) for open issues labelled
  `<prefix>:ready` with no open blockers and starts the repository's own
  `sous run <issue> --flow <flow>` for the lowest-numbered one whose
  labels pick one flow, as `sous run <issue>` picks it, one run at a time, counting a run
  started by hand. A blocked issue runs again once it also carries ready;
  a `<prefix>:running` issue with a stale lock is rerun once, and blocked
  with a comment naming its log folder when the rerun crashes too; setting
  ready on it hands it back to the same daemon. A ready issue whose lock
  names a dead pid has the lock removed before it starts. `--once` makes
  one pass and waits for its run; Ctrl-C or SIGTERM goes to the run's
  whole process group (the `.sous/sous` wrapper and the run under it),
  which records the interrupt, and once a signal has arrived no run
  starts, wherever the pass was. One `sous watch` per project
  (`.sous/locks/watch.pid`); skips are reported once, a quiet pass prints
  nothing. Manual how-to 20, "Run as an automated loop".
- **A blocker in another GitHub repository.** A `## Blocked by` line
  `owner/repo#n` is asked of that repository by the GitHub tracker in
  `blockers()` and `isClosed()`; the beads and local trackers fail with
  an error naming the reference, and `sous watch` skips the issue.
- **A home repository serves several repositories.** `repos:` in its
  `sous.yaml` maps names to checkout paths (relative to the repository,
  absolute or `~`; a plain list of paths is named by folder), each with
  its own `.sous/`; `sous validate` reports a path without one, and one
  whose `.sous/` has no `sous` wrapper. `sous watch` there asks each
  listed repository's tracker and starts its own `.sous/sous run <issue>
  --flow <flow>` in it, never on the home repository's engine: an entry without
  `.sous/sous` is reported once and runs nothing. One run per repository,
  repositories in parallel. Which entry runs an issue is the rule of the
  `tracker:` block (see Breaking): the one whose tracker listed it, picked
  by the `repo:<name>` label on a shared tracker.
- **The GitHub tracker addresses `tracker.repo`.** Every `gh` call
  addresses that repository (`-R`, or the path of a `gh api` endpoint),
  so a repository whose issues live elsewhere needs no `GH_REPO`.
- **`sous ui` over `repos:` lists the runs of every listed repository.**
  One list with the repository's folder in a column; a run opens with its
  flow graph, steps and logs as before, and a step change in any listed
  repository reaches the open page live. A run record on another session
  schema version is listed with its issue, title, flow and branch where
  they read, marked unreadable with its version, and the rest of the page
  renders. A listed repository whose `sous.yaml` the home engine cannot
  read (a newer engine's key, say) is one error row naming the problem,
  and the server starts. Without `repos:` the UI is unchanged.
- **`sous ui` refuses to start on a `repos:` problem.** A listed path
  without a `.sous/sous.yaml`, or two entries under one name, is printed
  and the UI exits 1, as `sous watch` does.
- **`name:` in `sous.yaml`.** The repository's name in `repo:<name>`
  labels; unset, the repository part of the `origin` remote, else the
  folder.
- **`sous-factory/read` exports `repoEntries`, `repoProblems` and
  `RepoEntry`.** The listed repositories of a home project with absolute
  paths, and what `sous validate` says about them, for tools that read
  a project beside the engine.

## 0.8.0

### Breaking

- **Session schema 9.** The step record gains `costUsd` and `costUnknown`.
  A run in flight under 0.7.0 does not survive the upgrade: `sous run` and
  `sous status` reject its `session.json` with the another-schema error.
  Finish or `--restart` such runs before upgrading the engine.
- **The starter's flows change shape.** `check-issue` sits after `init`
  in the task flow and after `next-work` in the feature flow, and
  `implement` takes a new `divergence` input. A project on the 0.7.0
  starter keeps working as it is; one that adopts `check-issue` copies
  `steps/check-issue/`, the flow entries and the `divergence` input.

### Added

- **What an agent call cost, in the run record, in `sous status` and in
  flows.** The Claude CLI's `total_cost_usd` becomes `costUsd` on the
  call's `iteration.agent.end` event; a call whose CLI reports no cost
  (Codex) carries none, never `0`. `sous status <issue>` shows
  `cost $x.xx` on every step line and on the run line, with a trailing
  `+` when some call reported no cost and nothing when none did. The step
  record gains `costUsd` and `costUnknown`, summed over every visit and
  iteration of the step for the work item, so a flow can route on money:
  `when: steps.fix.costUsd > 20`. `agentResult` in `sous-factory/testing`
  takes an optional cost as its third argument; `formatCost` is exported
  from `sous-factory/read`. **The session schema goes to 9:** a run in
  flight under an older engine does not survive the upgrade; `sous run`
  and `sous status` reject its `session.json` with the another-schema
  error. Finish or `--restart` such runs.

- **What a run cost, in `sous ui`.** Each agent iteration shows its cost
  after its token counts, the run's step table has a `Cost` column beside
  `Duration`, and the run header shows the run's total with its duration;
  a `+` marks a lower bound and its tooltip says how many agent calls
  reported no cost. A run without a costed call shows no figure, never
  `$0.00`. The strings are the ones `sous status` prints.

- **The starter's `check-issue` step.** The task flow runs it after
  `init`, the feature flow for each child after `next-work`, before
  anything is planned or built: an agent, read-only on the code, checks
  whether the issue still holds against the worktree and answers `holds`,
  `fixed`, `false-premise` or `unclear` with each command it ran and its
  result as the evidence. `holds` and `unclear` go on; `fixed` and
  `false-premise` stop the run as blocked with the evidence as the
  comment, and the human closes or rewrites the issue, never the run. A
  partly false issue whose defect is real goes on with the divergence as a
  line under the spec's `## Decisions`; with no spec on the branch yet,
  `plan` gets the lines through its new optional `divergence` input. In
  the feature flow `implement` gets them through its new `divergence`
  input and the child's `review` as a `## Decisions` section of its
  criteria; a project on an older starter that adopts `check-issue` adds
  `divergence` to its `implement` entries in both flows. A
  child closed after such a block is skipped without an agent on the next
  run. One more agent call per issue; a project that does not want it
  deletes the entry and points `init` at `plan` (task) or `next-work` at
  `implement` (feature). Projects on an older starter copy
  `steps/check-issue/` and the flow entries to adopt it.

- **`run: { shell }`.** A third kind of step beside `run.prompt` and
  `run.module`: a deterministic command run once per visit in the
  worktree, a `step.yaml` alone. Its `result.output` is
  `{ stdout, stderr, code }` plus `json` when the whole of stdout parses
  as JSON, so `when: result.output.code !== 0` and
  `when: result.output.json.count > 0` route; a non-zero exit is not a
  failure by itself. Inputs reach the command as `SOUS_INPUT_<NAME>`
  (`diffRange` is `SOUS_INPUT_DIFF_RANGE`), the run's facts as
  `SOUS_WORKTREE`, `SOUS_BRANCH`, `SOUS_BASE_BRANCH` and the rest; nothing
  is spliced into the command line. `sous validate` rejects `agent:` and
  `prepare` on a shell step and two inputs on one variable.
  `fakeSandbox().execCalls` in `sous-factory/testing` records the `env`
  a call passed. No upgrade step is needed; only a project test that
  reads `step.run.module` once `prompt` is ruled out must now rule out
  `shell` too, as the starter's `test/steps/steps.test.ts` does.

### Fixed

- **`Sandbox.close()` is idempotent.** A run whose worktree was already
  gone when the starter's `merge` ran (a flow that removes it in a step of
  its own, or a rerun of a `merge` that crashed after its clean-up) ended
  `crashed` with `exec failed: spawn sh ENOENT` and `sous run` exited 1,
  though the work had shipped. `close()` now resolves without running
  anything when the worktree directory does not exist, and `merge` labels,
  comments and answers `already in <base>`. A host command whose working
  directory does not exist now fails with
  `exec failed: spawn sh ENOENT (cwd <path> does not exist)`, which
  `ctx.exec` reports as its stderr. No upgrade step is needed; the
  starter's `merge` is unchanged.

## 0.7.0

### Added

- **`uiPort` in `sous.yaml`.** The port `sous ui` listens on at
  127.0.0.1, default 4680, so two projects on one machine each keep their
  own; `--port <n>` still wins for one start. The starter's `sous.yaml`
  writes it out. A taken port now ends in one line,
  `sous ui: port <n> is in use (another sous ui, or another project?); set uiPort in sous.yaml or pass --port`,
  and exit status 1 instead of a stack trace. No upgrade step is needed:
  without the key `sous ui` listens on 4680 as before.
- **`ctx.baseBranch`.** The `baseBranch` setting from `sous.yaml`, beside
  `ctx.branch`, readable in `when:` and `${{ }}` expressions, in modules
  and in evals; it is not a prompt placeholder. The starter's task and
  feature flows pass it to the sync and merge entries and diff
  `<baseBranch>...HEAD` in review-full and fix-review-full, and the verify
  eval takes its diff scope from it: `BASE_BRANCH` is gone from
  `steps/verify/eval.ts`. On a base other than `main`, setting
  `baseBranch` is now the whole migration. `ctxOf` and `portsOf` in
  `sous-factory/testing` take a `baseBranch` option, default `main`.

### Fixed

- **The review range survives an implement that committed nothing.** The
  starter's review and fix entries diffed
  `steps.implement.commits[0] + "^..HEAD"`, which became
  `undefined^..HEAD` when implement recorded no commits (the work was
  already on the branch), and the reviewer's `git diff` failed. Both
  flows now fall back to `<baseBranch>...HEAD`: the whole branch, which in
  the feature flow is wider than the slice but never skips the gate.

  To upgrade, copy `flows/task.yaml`, `flows/feature.yaml` and
  `steps/verify/eval.ts` from the starter, keeping your filled `CHECKS`
  in the eval. If your flows diverged, make three edits per flow instead:
  `baseBranch: ${{ ctx.baseBranch }}` on sync and merge,
  `diffRange: ${{ ctx.baseBranch + "...HEAD" }}` on review-full and
  fix-review-full, and on review and fix
  `diffRange: '${{ steps.implement.commits[0] ? steps.implement.commits[0] + "^..HEAD" : ctx.baseBranch + "...HEAD" }}'`
  (quoted: the ` : ` is not allowed in a plain YAML value). The setup
  checklist and the starter README no longer mention a base constant.

- **`- None.` is not an open question.** The spec template suggests
  `None.` for an empty `## Assumptions` or `## Open questions` list, and
  the starter's `plan` eval counted it as one item, so a spec with no open
  questions blocked the run at `plan` with "leaves 1 question open: None.".
  The eval now ignores an item that is only `None` or `None.`, in any
  case, and counts no assumption for it; the template says `None.` is the
  only item. Projects copy `steps/plan/eval.ts` and `templates/spec.md`
  from the starter.

## 0.6.0

### Changed

- **The sandbox is sous's own; `@ai-hero/sandcastle` is gone.** The
  engine runs the agent CLI itself: one module per agent
  (`adapters/agents/claude.ts`, `codex.ts`) builds the command line and
  parses the streamed lines; the host runner spawns it with the prompt on
  stdin in its own process group, applies the idle timeout and ends it on
  interrupt; the worktree comes from `git worktree add` on the git port.
  Behaviour that follows: the session id is carried by every provider, so
  resume is a provider capability and no longer a reason to keep a CLI out
  (sousfactory/planning#1 is closed); token usage is reported for Codex as
  well as Claude; the skill audit sees every tool call with its full input;
  Codex gets `--dangerously-bypass-approvals-and-sandbox` explicitly, as
  Claude gets `--permission-mode bypassPermissions`; a run no longer
  touches the host's global git config; Ctrl-C needs no listener juggling.
  The agent log keeps the agent's prose and one line per tool call, as
  before, under the same name.

- **Worktrees live under `.sous/worktrees/<branch-with-dashes>/`**, not
  `.sandcastle/worktrees/`. A run started before this release is found
  where its branch is checked out and goes on there; `--restart` removes
  it from there too. The worktree of a branch checked out anywhere else
  (the primary checkout, say) is refused instead of adopted. `sous init`
  writes `worktrees/` into `.sous/.gitignore`.

- **Upgrading a project from 0.5.0.** Add `worktrees/` to
  `.sous/.gitignore`. Nothing else: flows, steps, prompts and settings are
  unchanged, and `idleTimeoutSeconds` means what it did. A reused clean
  worktree is no longer fast-forwarded from `origin` on open; pull the
  branch yourself when it moved elsewhere.

## 0.5.0

### Added

- **`templates/`.** The shapes the prompts write live in one folder:
  `spec.md` (the headings every step reads by name, each with a
  placeholder saying what it holds and who writes it; the prompts explain
  no section of their own) with `spec-amendment.md`, `child.md` (the body of a slice, with the parsing
  contract of the GitHub and bd trackers in its comment) and `task.md`
  (a lone issue). The plan prompt and the tracker sheets point at them
  instead of inlining headings; the sheets keep only how the parent and
  the blockers are expressed. The `plan` step reaches the folder through
  `ctx.templatesDir`, a new ctx value and prompt placeholder backed by
  the `templatesDir` setting (default `templates`). The starter tests
  read the templates and hold the prompts and the plan step's eval to
  them.

- **`## Decisions` in the spec.** The `implement` and `fix` steps may
  append one line per decision they make while building to a
  `## Decisions` section at the end of `spec.md`, with its reason, and
  may touch nothing else under the spec folder: a departure from a story
  or a testing decision, or a review finding the fix refutes. The review
  prompt judges the decision instead of flagging the departure, and a
  decision whose reason does not hold is a finding as the departure would
  be. The `plan` step writes the section empty; a spec from `/sous-plan`
  gets it on the first decision.

- **The `plan` step.** The task flow derives a spec from the issue when
  the branch has none: `init → plan → implement`. Prepare finds
  `spec.md` in the worktree and skips the agent; otherwise the agent
  restates the issue into the spec headings, decides what the issue left
  open by the simplest reading and lists each choice under
  `## Assumptions`, and leaves a question open only when the readings
  differ in observable behaviour or the choice is expensive to reverse.
  Open questions fail the eval and the flow stops `blocked` with them as
  the comment; answer them in the file or the issue and run again. The
  review prompt treats an assumption as no criterion and one that
  contradicts the issue as a blocker.

### Changed

- **Upgrading a project from 0.4.0.** Copy `templates/`, `trackers/` and
  `steps/plan/` from the starter into `.sous/`, replace `prompts/plan.md`
  with the starter's (`prompts/plan.beads.md` is gone: the one prompt
  speaks to every tracker through its sheet), put `plan` between `init`
  and `implement` in the task flow, and take the implement, fix and
  review prompts' new `## Decisions` rules. `templatesDir` defaults to
  `templates`, so `sous.yaml` needs no new key.

- **`ctx.spec` is resolved when each step starts**, from the worktree as
  it stands (one file read, never a tracker call), instead of once per
  run. A step that writes the spec is seen by the steps after it. The
  executor port `spec` is a function of the spec folder now; fakes built
  with `portsOf` follow.

- **The spec is read from the worktree.** `sous run` reads
  `specs/<id>-<slug>/spec.md` from the run's worktree at every start, not
  from the primary checkout, so the spec travels with the branch: an
  amendment committed on the branch while the run was blocked reaches the
  next start, and a run on another machine sees the same text. A new run
  whose checkout has no planned folder looks for one on the branch too.
  The first run forks the branch from the local base, so pull before the
  first start when the spec was pushed from elsewhere. The starter's
  implement prompt forbids edits under the spec folder.
- **One plan prompt, a sheet per tracker.** `prompts/plan.md` speaks to the
  tracker only through verbs that `trackers/<tracker>.md` defines; the
  starter ships `github.md`, `beads.md` and `local.md`, and a tracker
  module gets a sheet beside it. `prompts/plan.beads.md` is gone: a
  project that moved it over `plan.md` takes the new `plan.md` and keeps
  `tracker: beads` in `sous.yaml`. The local tracker can be planned
  against for the first time.
- **`/sous-plan` follows the run state.** A running issue is refused. A
  blocked issue whose worktree is on this machine is amended there and
  committed on the branch without a push; blocked elsewhere is refused.
  With no run, the spec is committed and pushed on the base branch as
  before. The skill reconciles a feature's existing children into the
  child shape before drafting the missing slices, and a rerun with no new
  scope changes and commits nothing. `docs/PLAN-SKILL-FLOW.md` draws the
  procedure.

## 0.4.0

### Breaking

- **The spec is `ctx.spec`.** `sous run` reads `specs/<id>-<slug>/spec.md`
  from the repository checkout at every start, committed or not, and hands
  the markdown to every step as `ctx.spec` (`{{ctx.spec}}` in prompts,
  `${{ ctx.spec }}` in flows, `ctx.spec` in modules and evals). Without a
  file the issue is the spec: its title and body. A run never writes or
  commits a spec. Projects whose prompts read `{{ctx.specDir}}/spec.md`
  from the worktree, or whose `init` writes a stub, should switch to
  `ctx.spec`; `ctx.specDir` stays as the folder path.
- **Starter `init` only guards.** It checks the issue is open and the
  worktree is on the run's branch, and writes nothing. `implement`, `fix`
  and `sync-resolve` inline `{{ctx.spec}}`; the task flow's reviews and
  the feature flow's `review-full` judge against `ctx.spec`.
- **Starter folder renamed** from `starters/github` to `starters/default`.

### Changed

- **Re-entry after `blocked` starts a fresh attempt.** The step still evals
  the recorded result first with a fresh counter, so a hand fix moves on
  without an agent call. If that eval fails, `prepare` runs again, the
  prompt is rendered again from the current inputs and goes to a fresh
  session with `resume:` honoured as on a first visit; the old session and
  its eval log are dropped. A rerun after a crash or Ctrl-C keeps
  continuing the same attempt. To change a spec or acceptance text while a
  run is blocked, edit it on the checkout or in the issue and run again;
  `--restart` is for a branch that is wrong.
- The `run.start` event records where the spec came from (`file` or
  `issue`); `sous status` and the UI show it on the run.

### Added

- `/sous-setup` asks whether work is tracked on GitHub or in bd, checks that
  tracker's prerequisites and writes the answer into `sous.yaml`. The
  starter ships `prompts/plan.beads.md`: the plan procedure over `bd`, with
  a feature as an epic, acceptance criteria in bd's own field and blockers
  as `blocks` dependencies.
- `CHANGELOG.md`, and a GitHub Release per tag with its section as notes.
