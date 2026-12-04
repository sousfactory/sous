# Spec: Re-vendor Matt Pocock's skills (pin ed37663 → upstream head, Nov 2026)

- **Issue:** #45
- **Status:** derived

## Problem Statement

A project that runs `sous init` gets the starter's `skills/` folder, a verbatim copy of mattpocock/skills at `ed37663` (2026-07-21). Upstream has moved on: `resolving-merge-conflicts` is gone, `domain-modeling` keeps its glossary in `GLOSSARY.md` instead of `CONTEXT.md`, `grilling` asks in rounds instead of one question at a time, skills call each other with "call the Skill tool with "name"" instead of `/name`, and `code-review`, `to-tickets`, `tdd` and `implement` gained content. Anyone adapting the starter, or comparing it against upstream, finds a stale pin, and anyone who re-vendors by copying (as `VENDORED.md` and manual chapter 23 say) breaks the prompts that quote the old wording, file names and the removed skill.

## Solution

The starter ships the skills of a current upstream commit, verbatim, plus `codebase-design`, which the new `tdd` points at. The plan prompt and the step prompts agree with the new skill wording: the glossary is `GLOSSARY.md`, grilling goes round by round, cross-skill calls in either form resolve to the vendored copy, and `sync-resolve` carries its own conflict-resolution instructions. A project that already has a `CONTEXT.md` keeps its glossary. `VENDORED.md`, the starter README, manual chapter 23 and the changelog say what changed.

## User Stories

1. As a starter adopter, I want every vendored skill folder to be byte-identical to the upstream commit named in `VENDORED.md`, so that a diff against upstream stays clean.
2. As a starter adopter, I want `VENDORED.md` to name the new source commit, its vendoring date and a table of which prompt uses which skill, so that I can see the pin and its users.
3. As a starter adopter, I want the upstream license copied verbatim at the new commit, so that the MIT notice is current.
4. As an implement agent, I want `codebase-design` (with `DEEPENING.md` and `DESIGN-IT-TWICE.md`) vendored beside the other skills, so that `tdd`'s pointer to it resolves to a file.
5. As a maintainer, I want `VENDORED.md` to list `codebase-design` with `tdd` under the `implement` step, so that the table matches what the prompts reach.
6. As a sync-resolve agent, I want the step prompt itself to tell me how to resolve conflicts (see the state, find primary sources, resolve every hunk preserving both intents, never abort, conclude the merge), so that conflicts are still resolved without a `resolving-merge-conflicts` skill.
7. As a maintainer, I want no starter file to point at `skills/resolving-merge-conflicts/`, so that no prompt names a folder that does not exist.
8. As a plan-session user, I want the plan prompt to name `GLOSSARY.md` and `GLOSSARY-FORMAT.md` wherever it named `CONTEXT.md` and `CONTEXT-FORMAT.md` (the writable files, § 6, the `git add` lines), so that the session writes the glossary the vendored skill describes.
9. As a plan-session user in a project that already has a `CONTEXT.md` and no `GLOSSARY.md`, I want the session to read that file as the glossary and rename it to `GLOSSARY.md` when it first writes the glossary, staged with the spec, so that my existing terms are kept under the new name.
10. As a plan-session user, I want the plan prompt to describe grilling as rounds of the whole decision frontier, numbered, each with a recommended answer and worded so "yes" accepts it, so that the prompt no longer contradicts the vendored `grilling` skill.
11. As a plan-session user, I want the rule in § 5 to send me to the vendored copy under `.sous/skills/` whether a skill names another by slash command or says to call the Skill tool with its name, so that `grill-with-docs`, `tdd` and `implement` resolve to the pinned copies.
12. As an implement agent, I want the prompt to say that wherever a skill says to call the Skill tool with "name", I read `{{ctx.skillsDir}}/<name>/SKILL.md` instead, so that `tdd` and `codebase-design` are reachable without a Skill tool.
13. As an implement agent, I want the prompt to keep "skip its final code-review" in the new wording and add "skip fetching the ticket and its spec; both are in this prompt", so that I neither review myself nor touch the tracker.
14. As a fix agent, I want the same Skill-tool mapping and the no-code-review rule in the new wording, so that following `tdd` never asks me to call a tool I do not have.
15. As a review agent, I want the prompt's overrides to take precedence over the new `code-review` where they meet: the step's diff command replaces the skill's `--merge-base` form and untracked-files listing, the spec source is the acceptance text, no `/setup-matt-pocock-skills`, and the step's output contract replaces the skill's two-heading report, so that the review stays read-only and its answer still parses.
16. As a maintainer, I want every "tell the user to run `/setup-matt-pocock-skills`" line in a skill a prompt reaches to be neutralised by that prompt, so that no headless step stops to ask for setup.
17. As a maintainer, I want the starter tests to pin the new skill set (with `codebase-design`, without `resolving-merge-conflicts`), the `GLOSSARY-FORMAT.md` reference in the plan prompt, and the absence of `/tdd`, `/code-review` quotes and "one question at a time" in the prompts, so that a later re-vendor that breaks them fails a test.
18. As a starter adopter, I want the starter README to describe `sync-resolve` without `resolving-merge-conflicts`, so that the overview matches the skills shipped.
19. As a reader of the manual, I want chapter 23 to say how prompts reach a skill that says "call the Skill tool with …" and what happens to an existing `CONTEXT.md`, so that adapting the starter after this change is documented.
20. As someone upgrading a project's `.sous/`, I want an `Unreleased` changelog entry naming the new pin, `codebase-design`, the folded `resolving-merge-conflicts`, and the `CONTEXT.md` → `GLOSSARY.md` rename with how an existing file is treated, so that I know what to carry over.

## Implementation Decisions

- The vendored folders are replaced wholesale by the upstream folders at the pin, including their subfolders (`agents/` where upstream has one); nothing in them is hand-edited. Every adaptation lives in the prompts.
- `codebase-design` sits flat beside the other vendored skills, like them.
- `resolving-merge-conflicts` is folded into the `sync-resolve` prompt and its folder is dropped; the folded steps live under the prompt's existing "How to work" conflict bullet, and the existing overrides (primary sources, base-branch behaviour wins, quickest compile instead of the full checks, never abort, reset, rebase or push) still bind them.
- One general mapping replaces the slash-command quotes in the implement and fix prompts: a skill's "call the Skill tool with "name"" or `/name` means the vendored `{{ctx.skillsDir}}/<name>/SKILL.md`. The `codebase-design` pointer in `tdd` needs no prompt line of its own.
- The implement prompt keeps committing as it does today; the new `implement` skill's "commit, then code-review" is satisfied by the commit rule and the skip.
- The review prompt's fixed-point, spec-source and setup overrides stay; it gains the diff-command and report-shape precedence. The new standards search and the smell baseline need no override: the prompt already lets the skill locate the standards, and severities follow the prompt's scale.
- The plan prompt replaces the grilling parenthesis with the round method rather than overriding the skill.

## Testing Decisions

- The seam is the starter's prompt and skill files as `test/prompts.test.ts` reads them; prior art is its `skills/` block (folder list, `VENDORED.md`, license), its `REQUIRED_SKILLS` list for the plan prompt, and its per-step "thin layer over the skills" checks.
- The `skills/` list gains `codebase-design` (and its `DEEPENING.md`, `DESIGN-IT-TWICE.md`) and loses `resolving-merge-conflicts`; `REQUIRED_SKILLS` names `GLOSSARY-FORMAT.md`; "references only skill paths that exist" then catches a stale path.
- New pins in the same file: no step prompt or `plan.md` quotes `/tdd` or `/code-review` as a call; `plan.md` has no "one question at a time"; the `sync-resolve` prompt names no skill folder and keeps "preserve both intents" and the never-abort rule.
- `test/steps/sync-resolve.test.ts` and the flow tests stay as they are; they exercise the step through the fakes and must still pass.
- Byte-identity with upstream is not tested (the tests are offline); it is checked by diffing against the pinned commit during review.

## Out of Scope

- Upstream skills the starter does not vendor (`implement-spec`, `diagnosing-bugs`, `triage`, `setup-matt-pocock-skills` and the rest).
- Any change to `skills/sous-plan/` or `skills/sous-run/`.
- An engine change, or any automated migration of a project's files beyond what the plan session does with an existing `CONTEXT.md`.
- The ignored `.sous/` factory this repository runs itself on.

## Assumptions

- The pin is `72188b2` (upstream head on 2026-12-04, see Decisions), not `abeeaf9`: the issue allows a later pin, and the later commits are on the same vendored skills.
- `resolving-merge-conflicts` is folded into `steps/sync-resolve/prompt.md` and its folder removed, the issue's recommendation; keeping a frozen copy would leave a non-upstream folder among verbatim ones.
- An existing `CONTEXT.md` (and `CONTEXT-MAP.md`) is handled by the plan prompt, the first of the issue's two options: read as the glossary when `GLOSSARY.md` (`GLOSSARY-MAP.md`) is missing, renamed to the new name when the session first writes the glossary, and staged with the spec. `sous-migrate` ports skills to flows and is the wrong home. The acceptance criterion "no reference to `CONTEXT.md` remains outside the changelog" is read as no reference to it as the current glossary: this one fallback line in `plan.md`, and its note in manual chapter 23, are the documented behaviour the same criterion asks for.
- `plan.md` describes the round-by-round method instead of overriding `grilling` back to one question at a time; the issue offers both and the plan session is interactive, so the skill's method applies as written.
- The implement and fix prompts use one general "call the Skill tool with "name" → `{{ctx.skillsDir}}/<name>/SKILL.md`" mapping, which also makes `tdd`'s `codebase-design` pointer reachable; the issue's "no prompt change" for `codebase-design` is read as no line naming it.
- The review prompt gains only the precedence lines in story 15; the issue asks to check the overrides, and the standards search and smell baseline do not conflict with them.
- The only `/setup-matt-pocock-skills` lines a step reaches are in `code-review` (already overridden by the review prompt) and `to-spec`/`to-tickets` (already overridden by `plan.md`); `implement`, `tdd` and `codebase-design` have none, so no further prompt change is needed for them.
- The starter README's mention of `resolving-merge-conflicts` is updated with the fold, as a file that names the removed skill.
- Manual chapter 23 keeps its procedure and gains the Skill-tool mapping and the `CONTEXT.md` note; the changelog entry goes under `Unreleased` as `### Changed`.

## Open questions

- None.

## Decisions

- The issue names upstream head as abeeaf9 (2026-11-19); upstream head is now 72188b2 (2026-12-04), with 10 more commits on the vendored skills (implement fetches the ticket's spec too, code-review reviews uncommitted work, implement commits before code-review, grilling stops asking while sub-agents explore); the issue allows a later pin, and the drift from ed37663 is real either way.
- The issue says to vendor codebase-design at skills/engineering/codebase-design/; the starter's skill folders are flat (starters/default/skills/<name>/), so it goes at starters/default/skills/codebase-design/, as the acceptance criteria already say.
- The issue lists the manual among the places that name CONTEXT.md; docs/manual.md has no CONTEXT reference (grep -c gives 0), so the manual only needs the re-vendoring in chapter 23 and the note on an existing CONTEXT.md; prompts/plan.md, test/prompts.test.ts and skills/tdd do still name the old file.
- VENDORED.md's table gains a `fix` row (`tdd` + `codebase-design`) beside the `implement` row the issue asks for: the fix prompt points at `tdd`, which reaches `codebase-design`, so the table would otherwise understate who uses them.
- The vendoring note in VENDORED.md names `resolving-merge-conflicts` once, to say upstream removed it and where its steps went; the test pins only that the table no longer lists it.

## Further Notes

None.
