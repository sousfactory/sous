# Spec: Install the vendored skills as native Claude Code skills (Skill tool instead of file paths)

- **Issue:** #46
- **Status:** draft

## Problem Statement

The starter vendors nine of Matt Pocock's skills under `.sous/skills/`, but a session never knows them as skills. The plan prompt says "Follow `.sous/skills/grill-with-docs/SKILL.md`", the step prompts say "Follow the skill in `{{ctx.skillsDir}}/implement/SKILL.md`", and a redirect rule in `plan.md` plus overrides in the `implement` and `fix` prompts translate every cross-skill call in the upstream text ("call the Skill tool with "tdd"", `/code-review`) back into a file read. Every upstream wording change forces a prompt change on our side (planning#45 was one). A hand-copied skill of the same name in `~/.claude/skills/` is what a literal "call the Skill tool with "grilling"" reaches, not the pinned copy. And the engine carries a skill audit (`packages/core/src/skills.ts`, the `skills` field of the envelope, the `skills` event) that guesses from Read calls and shell commands whether the agent really read a skill, and prints warnings such as "tdd: the instructions point to it, but the skills list leaves it out" on nearly every run.

## Solution

`sous init` installs the skills a list in the starter names into the skills folder of every agent provider the flows use (`.claude/skills/` for Claude Code, `.agents/skills/` for Codex), beside `sous-plan` and `sous-run`. The project commits them. Prompts then reach a skill the way its author wrote it: "call the Skill tool with "implement"". The redirect rule and the `/tdd` translation go away; the overrides that change behaviour (pick the seams yourself, skip the final code-review, do not run the full suite) stay. Four vendored skills are marked user-invoked upstream (`disable-model-invocation: true`), which the Skill tool enforces: the installed copy of a skill the list marks `model-invocable` has that flag dropped, so both the headless run and the `/sous-plan` session can call it. `.sous/skills/` stays the verbatim, pinned source. `sous validate` warns when a personal copy in `~/.claude/skills/` shadows an installed skill or when a listed skill is not installed. The skill audit is removed; the agent log's one line per tool call already names every Skill call.

## User Stories

1. A project with `skills/INSTALL` listing `grill-with-docs model-invocable`, `grilling`, … and a flow whose agents are `claude`: after `sous init`, `.claude/skills/<name>/SKILL.md` exists for every listed name, including `sous-plan` and `sous-run`, and for no unlisted folder of `.sous/skills/`.
2. A listed skill with the `model-invocable` marker whose `SKILL.md` frontmatter has `disable-model-invocation: true`: the installed `SKILL.md` has no `disable-model-invocation` line and is otherwise byte-identical; its `agents/openai.yaml`, when present, has no `allow_implicit_invocation` line. A listed skill without the marker is installed byte-identical, frontmatter included; `sous-plan` keeps its flag.
3. A skill folder's other files (`tests.md`, `mocking.md`, `ADR-FORMAT.md`, `GLOSSARY-FORMAT.md`, `agents/openai.yaml`, `DEEPENING.md`, …) are installed beside `SKILL.md`.
4. When a flow names an agent of kind `codex`, the listed skills are also installed into `.agents/skills/`; when every agent is `claude`, no `.agents/` folder is written. The provider module declares its skills folder; a kind the engine does not know is refused as today.
5. `sous init --no-install <path>` installs the skills into `<path>`'s skills folders, never into the home repository that ran it.
6. `init` with no `skills/INSTALL` in the starter installs nothing and says so in one line (the `--starter <dir>` case); a line naming a folder that does not exist under `skills/` fails init with the line quoted before anything is written.
7. `init` prints one line naming the installed skills and their target folders.
8. `sous validate` prints `warning: ~/.claude/skills/<name> shadows .claude/skills/<name>; Claude Code prefers the personal copy` for every listed skill that also exists under the home directory's `.claude/skills/`, and `warning: .claude/skills/<name> missing; run sous init` for a listed skill absent from a provider's folder. Both are warnings: the exit code stays 0, the `ok:` line still prints. With no `skills/INSTALL`, validate says nothing about skills.
9. The `implement` prompt tells the agent to call the Skill tool with "implement" and keeps its behavioural overrides: the acceptance criteria are the pre-agreed seams, skip the final call to the Skill tool with "code-review", do not run the full test suite or build, run single test classes, do not touch the tracker. It contains no `{{ctx.skillsDir}}` and no "read and follow `…/SKILL.md`" rule.
10. The `fix` prompt tells the agent to call the Skill tool with "tdd" for behaviour changes and keeps "do not run the code-review skill". The `review` prompt tells the agent to call the Skill tool with "code-review" and keeps its overrides, including "do not consult the tracker and do not run any `/setup-*` command". The `sync-resolve` prompt names no skill (unchanged from #45).
11. `prompts/plan.md` says "call the Skill tool with "grill-with-docs"" in step 6, with "to-spec" in step 7 and with "to-tickets" in step 8, names the ADR and glossary formats as the files beside the `domain-modeling` skill without a `.sous/skills/` path, and has no rule mapping a Skill tool call or slash command to a file. Its ADAPT note on the skills says they are installed by `init` from `.sous/skills/INSTALL`.
12. No prompt of the starter contains `{{ctx.skillsDir}}`; `ctx.skillsDir` is gone from the placeholders the engine offers, and a prompt that still uses it is refused by `sous validate` like any unknown placeholder. The `skillsDir` setting stays: it names the folder `init` copies from (`skills` by default).
13. An agent's `<result>` envelope is valid with `summary`, `commits` and `output` only; the output contract appended to every agentic prompt no longer mentions `skills`; an envelope that still carries a `skills` array is accepted and the array ignored.
14. No run writes a `skills` event; the event type and the executor hook are gone; `sous status` on a run record written before this change that contains `skills` events still prints its timeline.
15. `skills/INSTALL` of the starter lists `grill-with-docs model-invocable`, `to-spec model-invocable`, `to-tickets model-invocable`, `implement model-invocable`, `grilling`, `domain-modeling`, `tdd`, `codebase-design`, `code-review`, `sous-plan`, `sous-run`; a starter test checks every listed folder exists with a `SKILL.md`, and that every folder under `skills/` with a `SKILL.md` is listed (nothing vendored and forgotten).
16. `VENDORED.md` says the `.sous/skills/` copies are verbatim, that `INSTALL` is the list `init` installs, and that an installed copy marked `model-invocable` differs from upstream by the dropped flag lines only.
17. The manual: § 1 init step 3 names the list and the provider folders; § 8.4 describes the Skill tool reach, the dropped flags, the shadowing rule (a personal skill beats a project skill of the same name, plugin skills never conflict, install Matt's skills as the plugin rather than copies) and the two validate warnings, and no longer describes the audit; § 23 describes updating a vendored skill as copy, re-run init, no prompt change; the home-mode text says skills live per served repository, the home holds none; the troubleshooting table has a row for the shadowing warning.
18. The changelog has a Changed entry (skills installed and reached through the Skill tool, `ctx.skillsDir` gone, the audit and the `skills` envelope field removed) under Unreleased.
19. The sous repository's own `.gitignore` ignores `/.claude/skills/` wholesale (replacing the two `sous-*` lines); the local run phase sees the installed skills through Claude Code's fallback to the main checkout.

## Implementation Decisions

- **The list is `skills/INSTALL`** in the starter: one entry per line, `<name>` or `<name> model-invocable`, `#` comments and blank lines ignored. Order is irrelevant. The engine reads it from the copied `.sous/skills/INSTALL`; it hard-codes no skill name, so `SKILLS = ["sous-plan", "sous-run"]` in `init.ts` disappears.
- **Dropping the flags is a line filter**, not a YAML rewrite: in `SKILL.md`, the frontmatter line matching `^disable-model-invocation:` is removed; in `agents/openai.yaml`, the line matching `^\s*allow_implicit_invocation:` is removed (an emptied `policy:` key may stay). Everything else is copied byte for byte with `cp -r`.
- **The provider declares its skills folder.** `Provider` gains `skillsDir: string` (`.claude/skills` for `claude`, `.agents/skills` for `codex`). `init` collects the distinct `agent.kind` values of the flows it copied and installs into each kind's folder. A flow-less starter installs for `claude`.
- **`init` writes into the repository that gets the `.sous/`**: the current one, or the `<path>` of `--no-install <path>`; in a home repository nothing but the `repos:` hint changes.
- **validate** reads the same list, resolves the home directory through an injectable dependency (`os.homedir()` by default), and emits warnings through its existing `out`; no new exit code.
- **The audit goes entirely**: `skills.ts`, `skillAudit` in the executor, `skillsSchema` and `skills` in `envelopeSchema` (not required, not listed; an extra property is tolerated as before), `SKILLS_CONTRACT*` in the output contract, the `skills` event type, `SkillReport` from the public index and `Envelope`, the `skills` arguments of the test fakes. Event readers already skip types they do not know.
- **`ctx.skillsDir` goes** from `Ctx`, `CTX_PLACEHOLDERS`, `ctxPlaceholders` and the executor ports; the `skillsDir` setting remains and `init` uses it to find the list and the folders.
- **Prompt wording** follows upstream: `call the Skill tool with "<name>"`. The step prompts keep every override that changes behaviour and drop every override that only redirected a call to a file. The tests that pinned `{{ctx.skillsDir}}/<skill>/SKILL.md` per step now pin `the Skill tool with "<skill>"` per step.
- **The sous repository** keeps its factory local: ignore `/.claude/skills/` as a whole. The installed skills exist on disk in the main checkout; a run worktree has no `.claude/skills` and Claude Code (2.1.277+) loads the main checkout's. No fallback rule in the prompts.
- **No migration, no refresh verb.** An upgrade re-runs the copy by hand or with `init --force`.

## Testing Decisions

- `packages/core/test/commands/init.test.ts`: the fake starter gains `skills/INSTALL` and flagged skills; cases cover the list honoured and unlisted folders skipped, the marker dropping the two flag lines and nothing else, a bare entry copied verbatim, side files copied, a `codex` flow adding `.agents/skills/`, `--no-install <path>` writing into `<path>`, a missing list installing nothing with one line, an entry naming a missing folder refused before writing, the printed line.
- `packages/core/test/commands/validate.test.ts` (or beside the existing validate tests): an injected home dir with a same-named skill yields the shadowing warning, a listed skill absent from the folder yields the missing warning, both leave exit 0, no list yields no skill output.
- `packages/core/test/adapters/agent.test.ts`: an envelope without `skills` parses; one with a `skills` array parses and the array is not in the result; the output contract text has no `skills` line.
- `packages/core/test/exec/executor.test.ts` and `test/fakes/executor.ts`: no `skills` event in any walk; `ctx.skillsDir` is not a placeholder; `skills.test.ts` is deleted.
- `packages/core/test/session`: a record with a legacy `skills` event still renders in status.
- `starters/default/test/prompts.test.ts`: each agentic prompt names its skill as `the Skill tool with "<skill>"`; no prompt contains `{{ctx.skillsDir}}` or a redirect rule; `plan.md` names grill-with-docs, to-spec and to-tickets through the Skill tool and no `.sous/skills/` path; `INSTALL` lists existing folders and every skill folder is listed; `VENDORED.md` names `INSTALL`.
- `starters/default/test/starter.test.ts`: the required files include `skills/INSTALL`.
- Manual and changelog checks stay prose, as today.

## Out of Scope

- Moving `sous-run` into the engine, tracker verbs in the CLI, retiring the tracker sheets (planning#47).
- Vendoring further skills (`diagnosing-bugs`, `retro`); the list makes that a one-line change later.
- A refresh or upgrade command for installed skills; the OpenCode and Copilot providers (planning#8), which bring their own `skillsDir` when they arrive.
- Any change to flows, step order or the plan procedure beyond the wording of how a skill is reached.

## Assumptions

- None.

## Open questions

- None.

## Decisions

- The issue asks that `sous init --no-install <path>` install the skills into `<path>`'s folders and never into the home repository; the code already does this, because `initCommand` resolves `repoRoot` from the path and copies into `join(repoRoot, SKILLS_TARGET)` (packages/core/src/commands/init.ts). The slice is still needed for the INSTALL list, the model-invocable rewrite and the per-provider folders, so this criterion only has to keep holding once those exist.
- init reads and checks `skills/INSTALL` in the starter before it copies anything, then installs from the copied `.sous/skills/`: the two are the same bytes, and only the starter's copy can be checked "before anything is written".
- init also refuses an INSTALL line that is neither `<name>` nor `<name> model-invocable` (a misspelt marker), quoting it like a missing folder, rather than installing the skill without the drop the author meant.
- The agent kinds come from a lenient read of the copied flows' `steps[].agent.kind`, not from `parseFlow`: a flow that does not parse is `sous validate`'s to report, and flows naming no agent install for `claude` like a flow-less starter.
- The changelog gets an entry for the INSTALL list in this slice, ahead of the spec's single Changed entry (user story 18), because `init`'s behaviour changes now.
- init refuses, before writing anything, when a provider folder already holds a skill folder of a listed name, and `--force` replaces such a folder whole (removed, then copied): generic names like `tdd` or `code-review` may be a repository's own skill, which must not be overwritten unasked or left as a hybrid of both copies. The agent kinds are therefore read from the starter's flows, the same bytes as the copied ones.
- #49 names only `prompts/plan.md` for the plan phase, but the run-phase `steps/plan/prompt.md` also sends the agent to `{{ctx.skillsDir}}/domain-modeling`, `grilling` and `to-spec` `SKILL.md`; the first criterion covers every file under `steps/`, so it moves to the Skill tool wording too.
- #49 drops `skillsDir` from the executor ports without naming its other user: `skillAudit(prompt, skillsDir)` (packages/core/src/exec/executor.ts, packages/core/src/skills.ts) finds the skills a prompt points to by that folder's path and reads their texts from it; the audit has to learn the expected skills another way (the Skill tool names in the prompt, the installed folder) rather than lose them.
- #49 names manual § 23 and the home-mode text, but the manual also documents `ctx.skillsDir` in the placeholder table and in the prompt sections on skills (docs/manual.md, the `ctx.skillsDir` row, "Prompts point to skills by path", "path, `{{ctx.skillsDir}}/<skill>/SKILL.md`"); those go too, or the manual documents a placeholder `sous validate` refuses.
- The home-mode text (manual, multi-repo paragraph under the overview) says nothing about skills today, so the sentence that skills live per served repository and the home holds none is added, not corrected.
- #49 speaks of one starter test pinning `{{ctx.skillsDir}}/<skill>/SKILL.md`; test/prompts.test.ts has two: the "thin layer over the skills" test per step and the implement/fix test pinning `{{ctx.skillsDir}}/<name>/SKILL.md` as the Skill-tool mapping; both are replaced.
- The skill audit stays until its own slice removes it: it now loads the skill texts from the installed folder of the step's agent (`<repoRoot>/.claude/skills` for `claude`, from the provider's `skillsDir`) and counts `the Skill tool with "<name>"` in a prompt or a skill text as a reference, so it keeps its expected skills without `ctx.skillsDir`.
- `plan.md` keeps one `.sous/skills/` path, `.sous/skills/INSTALL`, because its ADAPT note must say init installs from that list; the criterion "no `.sous/skills/` path" is read as no path into a skill folder, and the test pins `.sous/skills/INSTALL` as the only such path.
- The run-phase `steps/plan/prompt.md` reaches `domain-modeling`, `grilling` and `to-spec` through the Skill tool, keeping its "do not ask its questions" and write-only overrides; the starter test pins those three names for the `plan` step.
- Manual § 8.4 keeps describing the skill audit and the `skills` list for now; only its opening sentence on reaching skills changes, since the audit is still in the engine.
- Manual § 23 says "re-run init" as `sous init --force --starter <dir>` or the same copy by hand, because `init --force` copies the starter over `.sous/` and would otherwise revert a copy made only under `.sous/skills/`.
- `sous validate` reports a `skills/INSTALL` line init would refuse (a misspelt marker, a missing folder) as a `warning:` quoting the line, not an error: the issue makes every skill finding a warning with exit 0, and init refuses the line anyway.
- The shadowing warning is checked for every listed skill whatever agent kinds the flows name, since the `/sous-plan` session is always Claude Code; the missing warning is checked per provider folder of the flows' kinds, read leniently like init does.
- The changelog gets a Changed entry for the validate warnings in this slice, ahead of the spec's single Changed entry, because validate's output changes now.
- #51 lists "the `skills` arguments of the test fakes" among what is removed, but packages/core/test/fakes/ has none: `grep -rn -i skill packages/core/test/fakes/` finds nothing; the `skills` uses in tests are in test/skills.test.ts, test/exec/executor.test.ts, test/exec/prompt.test.ts and test/adapters/agent.test.ts, so those are what change, and the audit's removal is still needed because the envelope schema requires `skills` and the executor still emits `skills` events.
- #51 asks that `sous status` keep printing a timeline from a run record with legacy `skills` events; today packages/core/src/session/timeline.ts does so through its typed `case "skills"`, so removing the `skills` event type must keep that record readable (an unknown event type ignored) rather than add new reading code.
- The Unreleased changelog entry for the Skill tool reach already ends with "The skill audit now looks for the expected skills in the installed folder of the step's agent"; completing the #46 entry means replacing that sentence with the audit's removal, not only adding lines.
- Event readers do not skip unknown types (parseEvents throws "is not an event" on one), so the event log drops lines of a retired type, `RETIRED_EVENT_TYPES = ["skills"]` in packages/core/src/session/events.ts, and still fails on any other unknown type: a corrupt record stays an error while a pre-#51 record keeps folding in `sous status` and `sous ui`.
- parseEnvelope removes a `skills` key from the parsed envelope instead of only tolerating it, so no step, `output` event or session sees the retired list; other extra keys pass through as before.
- `AgentResult.toolCalls` stays though the audit was its only reader: the port and the sandbox adapter's collection are left for a later cleanup rather than widening this slice.

## Further Notes

Verified in this planning session with a scratch project and `claude -p` (Claude Code 2.1.335): a Skill tool call on a skill with `disable-model-invocation: true` is blocked by the harness unless the user message itself contains `/<name>` as a separate word; a slash word inside another skill's content or inside a file the session reads does not count. That is why the installed copy drops the flag instead of the prompts carrying slash words.
