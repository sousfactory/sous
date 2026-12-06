# Spec: In a home repository the plan prompt runs `sous issue` in an entry's checkout, which has no engine

- **Issue:** #75
- **Status:** derived

## Problem Statement

A human runs `/sous-plan` in a home repository (`repos:` in `.sous/sous.yaml`). Step 1 of the plan prompt has the session pick an entry and then work as if `/sous-plan` had been invoked in that entry's checkout, so every tracker verb runs there as `.sous/sous issue <verb> …`. An entry's checkout, written by `sous init --no-install` from the home, holds a definitions-only `.sous/`: flows, steps, prompts and `sous.yaml`, no `sous` wrapper and no installed engine. The first verb, **read the issue**, fails as command not found, on every tracker, and so does `.sous/sous status --json` in step 3. Before the tracker sheets were retired these verbs ran plain `gh` or `bd`; since then every verb is an engine command, and the engine of a home setup is the home's `.sous/`.

## Solution

In a home repository the plan session runs every tracker verb, and the run-state read of step 3, from the home repository's checkout with the home's `.sous/sous`, naming the chosen entry: `--repo <name>` on **create the issue**, `<name>#<id>` refs on every other verb. Everything else stays in the entry's checkout as today: its settings and templates, the preconditions, and the spec, written and committed there. Nothing is written in the home repository. In a single repository the session behaves exactly as before.

## User Stories

1. As a human planning in a home repository, I want **read the issue** to run with the home's `.sous/sous issue view <name>#<id>`, so that the first verb finds an engine.
2. As a human planning a new issue in a home repository, I want **create the issue** to run with the home's `.sous/sous issue create … --repo <name>`, so that the issue is created on the chosen entry's tracker, which the CLI requires in a home.
3. As a human planning in a home repository, I want every other tracker verb (**set the kind**, **update the body**, **create a child**, **add a blocker**, **set the acceptance criteria**, **set the repo label**, **set ready**, **list the children**, **parent of the issue**) to run from the home with `<name>#<id>` refs, so that each one reaches the entry's tracker.
4. As a human planning in a home repository, I want step 3 to read the run record with `.sous/sous status --json` run from the home, taking the `runs` of the chosen entry, so that the run-state check works.
5. As a human planning in a home repository, I want the settings (`baseBranch`, the `branch` template, `tracker.labels`, `tracker.shared`, `specsDir`) and the templates to still come from the chosen entry's `.sous/`, so that the entry's own conventions shape the spec and the bodies.
6. As a human planning in a home repository, I want the preconditions (primary checkout, base branch, clean tree) still checked in the entry's checkout, so that the spec lands on the entry's base.
7. As a human planning in a home repository, I want the spec still written and committed in the entry's checkout (or its run's worktree), so that the run finds it.
8. As a human planning in a home repository, I want nothing written in the home repository, so that the home stays a list and an engine.
9. As a human planning in a single repository, I want the prompt to read as it does today, so that nothing changes there.
10. As a maintainer of the starter, I want the prompt tests to pin that the home runs the verbs and the entry holds the files, so that the two halves cannot drift apart again.
11. As a reader of the manual, I want the plan-phase chapter and the multi-repo chapter to each say in one sentence where `sous issue` runs in a home, so that the manual matches the prompt.
12. As someone upgrading sous, I want a `Fixed` line in the changelog's Unreleased section, so that I learn the home path of the plan prompt works again.

## Implementation Decisions

- Only the home-repository wording of the plan prompt changes: the "A home repository" case of step 1, and wherever the home case is named for the tracker verbs and the run record (step 3's `.sous/sous status --json`). The single-repository wording, the verb definitions and their command shapes stay as they are.
- In a home the command is the home's `.sous/sous issue <verb> …`, run from the home repository's checkout. **Create the issue** adds `--repo <name>`; every verb taking an issue names it `<name>#<id>`, including the parent of **create a child** and each `--blocked-by`. This is the surface the CLI already has: `sous issue create` requires `--repo` in a home and refuses it in a single repository, and every verb accepts `<name>#<id>` and resolves it against that entry's tracker.
- The tracker the verbs reach is still the chosen entry's, configured in its `.sous/sous.yaml`; the home's engine looks it up through the `<name>#<id>` ref or `--repo <name>`.
- `.sous/sous status --json` in step 3 runs from the home; the session reads the `runs` of the entry named `<name>` (the home status reports one entry per `repos:` item; run records stay in each entry's `.sous/`).
- Everything else stays targeted at the entry's checkout: settings, templates, preconditions, the spec, its commit, and every `git` command. "Nothing is written in the home repository" stays.
- The manual gets one sentence each in chapter 17 (Adapt the plan phase), which today says the chosen checkout holds "the settings and the tracker", and chapter 21 (Multi-repo setup), whose "Definitions here, engine there" paragraph already says the engine is the home's.
- The changelog's Unreleased section gets one line under `### Fixed`.

## Testing Decisions

- The seam is the prompt text, as `starters/default/test/prompts.test.ts` already reads it (the flattened prompt and `toContain` / `indexOf` on its phrases). The existing case "in a home repository asks which repos: entry the work targets and works in that checkout only" is the prior art; it is extended or joined by a case pinning both halves:
  - the home runs the verbs: the home's `.sous/sous issue`, `--repo <name>` on **create**, `<name>#<id>` refs, and `sous status --json` from the home;
  - the entry holds the files: settings and templates from the entry's `.sous/`, preconditions there, the spec written and committed there, and "Nothing is written in the home repository".
- The existing assertions on the single-repository wording keep passing unchanged, which pins that branch.
- The engine's `sous issue` behaviour in a home (`--repo`, `<name>#<id>`) is already covered in `packages/core`; no engine test is added.

## Out of Scope

- Any change to the engine, the CLI or `sous init --no-install` (for example installing a wrapper in an entry).
- The single-repository branch of the prompt.
- The `sous-plan` skill, the `sous-run` skill and the other starters.
- Any redefinition of `REF`, `ISSUE`, the slug or the branch template.

## Assumptions

- The home's `.sous/sous` is invoked from the home repository's checkout, the place the session started in, exactly as the single-repository wording invokes `.sous/sous` "from the checkout"; the issue says "in the home repository's checkout" and no other location is considered.
- `<name>#<id>` refs apply to every argument naming an issue, including `--blocked-by` and the parent of **create a child**, not only to the first positional ref; the issue says "on every other verb" and the CLI accepts the qualified form in all of them.
- `--body-file` keeps its rule (an absolute path, or `-` with the body on stdin); the body file is not placed in the home repository, so "Nothing is written in the home repository" still holds. The issue does not name a location and the prompt names none today.
- `REF` keeps its definition, "the issue as `sous issue view` writes its ref"; run from the home that ref reads `<name>#<id>`, and the prompt does not redefine it. The issue asks for no change there.
- `ISSUE`, the spec folder `specs/<ISSUE>-<slug>/` and the branch template keep using the bare id, as today; the `<name>#<id>` form is the argument to the tracker verbs only.
- In step 3 the session reads the `runs` of the chosen entry from the home's `sous status --json`; the step already says "the `runs` of its entry", and in a home that entry is `<name>`.
- The "manual's plan-phase chapter" is chapter 17 (Adapt the plan phase) and the "multi-repo chapter" is chapter 21 (Multi-repo setup); chapter 1's description of `prompts/plan.md` is not touched.

## Open questions

- None.

## Decisions

- The issue says the prompt tells the session to run each tracker verb as `.sous/sous issue <verb>` in the entry's checkout; the prompt actually says to work as if invoked there (`cd <path>`), with the tracker `.sous/sous issue` speaks to taken from that checkout's `.sous/`. Both lead to the same command in a checkout that has no wrapper, so the defect is real.
- Chapter 17's existing sentence said the chosen checkout holds "the settings and the tracker"; besides the one new sentence it now says the checkout's `.sous/sous.yaml` names the tracker, because the old wording contradicted the new one.

## Further Notes

- Found by a full review in a benchmark rerun of #47 (planning#71); main has the same text.
- Run from the home, `sous issue view` writes refs as `<name>#<id>`, while the run's merge step builds its subject from the tracker's own ref (`#<id>`); the prompt's "lands as `fix(REF)`" therefore reads `<name>#<id>` in a home. The issue does not touch this, and the spec leaves it as it falls out.
