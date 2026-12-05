# Spec: A minimal bundled starter: sous init --starter minimal with the bench flow, its two steps and sous-run only

- **Issue:** #52
- **Status:** derived

## Problem Statement

`sous init` copies one bundled starter, the default: three delivery flows, eleven steps, the plan prompt, templates, tracker sheets, the vendored skills and the tests. Someone who wants the engine and means to write their own flows and steps at once has no bundled starting point. `--starter <dir>` accepts any folder, but the shape `init` expects (the wrapper, a `package.json` with `type: module`, `sous.yaml`, the dirs, the test harness) is known only from reading the default, and the manual says only that `--starter <dir>` copies another folder.

## Solution

A second bundled starter, `minimal`, chosen with `sous init --starter minimal`. It holds just enough to run one flow end to end: the `bench` flow with its module step `hello-world` and its agent step `tell-a-joke`, the `sous-run` skill, the tracker sheets that skill reads, the project's test harness with the tests of those parts, and a short README on adding a step and a flow. `--starter` takes either the name of a bundled starter or a path to a folder; `sous init` without the flag still copies the default, which is unchanged. The manual and the CLI reference name both bundled starters and when to pick which.

## User Stories

1. As a new adopter, I want `sous init --starter minimal` in an empty repository to copy the minimal starter into `.sous/`, write `.sous/.gitignore` and `engine:` and the `tracker:` block as for the default, run `npm install` there, install `sous-run` into `.claude/skills/`, and print the checklist, so that I start from a working project.
2. As an existing user, I want `sous init` without `--starter` to copy the default starter exactly as before, so that nothing changes for me.
3. As a user with my own starter, I want `--starter <path>` to keep copying that folder, so that custom starters keep working.
4. As a user who mistypes, I want `--starter <name>` naming no bundled starter to be refused before anything is written, with the names of the bundled starters (`default`, `minimal`) in the message, so that I see what I can pick.
5. As a user, I want `sous init --starter default` to copy the default starter, so that both bundled starters are reachable by name.
6. As a new adopter, I want `./sous validate` to pass in the initialised minimal project, so that the files I start from are sound.
7. As a new adopter, I want `./sous run <any issue> --flow bench` to run `hello-world` and then `tell-a-joke` and end `done`, without labelling, commenting on or closing the issue and without committing, so that I see one module step and one agent step work end to end.
8. As a new adopter, I want `cd .sous && npm test` to pass in the fresh minimal project, so that I have a test harness from the first minute.
9. As a new adopter, I want the minimal `.sous/` to hold no `prompts/`, no `templates/`, no vendored skills and no `sous-plan`, and `skills/INSTALL` to list `sous-run` only, so that planning, the default starter's opinion, is not imposed.
10. As a new adopter, I want the minimal starter's `README.md` to say what is in it, how to add a step (`steps/<name>/step.yaml` with a module or a prompt), how to add a flow, and to link the manual's chapters, so that I can extend it without reading the default.
11. As a reader of the manual, I want § 1 and the CLI reference (§ 12, and `sous help`'s usage line) to name the two bundled starters, how to pick one with `--starter <name>`, and when to pick which, so that the choice is documented.
12. As a reader of the changelog, I want an Added line under Unreleased for the minimal starter and `--starter <name>`, so that the change is visible.
13. As a maintainer, I want the published package to carry both starters as `starter/default` and `starter/minimal`, so that `sous init` finds either from one install.

## Implementation Decisions

- **The source** is `starters/minimal`, beside `starters/default`; like the default it is not a workspace and depends on the published `sous-factory`.
- **Its files:** `sous.yaml` (the settings the issue lists: `baseBranch`, `branch`, `lifecycle`, `uiPort` and the `*Dir` settings, commented as in the default, with no `tracker:` block and no `engine:` line of its own, which init writes), the `sous` wrapper, `package.json`, `tsconfig.json`, `vitest.config.ts` and `flows/bench.yaml` as in the default; `steps/hello-world/` and `steps/tell-a-joke/` copied with their READMEs (neither imports `steps/_shared.ts`, so it is not copied); `skills/sous-run/` and a `skills/INSTALL` listing `sous-run`; `trackers/github.md`, `beads.md`, `local.md`; `test/`; `README.md`. No `.gitignore` file: init writes it.
- **Bundling:** the bundle script copies every folder under `starters/` into `packages/core/starter/<name>`; the default moves from `starter/` to `starter/default`. The package's `files` entry `starter` still covers both.
- **Resolution:** `init` resolves a `--starter` value that is a bare name (no path separator, not starting with `.`) to `<package>/starter/<name>`, and refuses a bare name with no such folder, listing the bundled names; any other value is a path, resolved as today. Without `--starter`, the bundled `default`. The test seam that replaces the bundled starter (`InitDeps.defaultStarter`) becomes a seam for the folder that holds the bundled starters, so tests can point both the default and a name at temp folders.
- **The checklist** `init` prints skips the items whose files the copied project does not have (`steps/verify/eval.ts`, `prompts/plan.md`); the other items stay as they are.
- **Docs:** manual § 1 (By hand: init, `--starter`) and § 2 ("The starter is optional": name the minimal starter as the bundled starting point for writing your own flows; the upgrade diff path becomes `node_modules/sous-factory/starter/<name>/`), § 12's init line and the CLI usage line say `--starter <name|dir>`; changelog Added line.
- **The default starter is untouched.**

## Testing Decisions

- `packages/core/test/commands/init.test.ts`, through `initCommand` with `--no-install` and temp starters as today: `--starter <name>` copies the bundled folder of that name; no flag copies `default`; a path still copies that folder; an unknown bare name exits non-zero, writes nothing and names the bundled starters; `defaultStarterDir` (or its replacement) points at `packages/core/starter`'s `default`; the checklist omits items whose files are absent.
- `starters/minimal/test/`, following the default's prior art, trimmed to the minimal starter's contents: `bench.test.ts` (hello-world and the tell-a-joke eval, as in the default), `flows.test.ts` (`validateProject` passes with `bench` as the only flow; the bench walk over the fakes of `sous-factory/testing` ends `done` with no commit, no comment and the issue untouched; no `checked-steps.ts`), `starter.test.ts` (every listed path exists, every step folder is listed, no `prompts/`, `templates/` or `skills/sous-plan`, `skills/INSTALL` lists `sous-run` alone, the README links the manual and names `step.yaml` and `flows/`).
- The minimal starter is tested as a project like the default: linked against the core just built, then its own typecheck and tests.
- Manual and changelog stay prose, as today.

## Out of Scope

- Any change to the default starter's files.
- Retiring the tracker sheets from either starter (planning#47); the minimal starter carries them until then.
- Changes to the `sous-setup` and `sous-migrate` skills.
- More bundled starters, or a starter registry beyond the folders the package carries.

## Assumptions

- A "bare name" is a `--starter` value without a path separator that does not start with `.`; such a value always resolves among the bundled starters, so a folder in the current directory is reached as `./<dir>`. The issue states that a bare name resolves to a bundled starter and that an unknown one is refused, which leaves only the boundary to define.
- `sous.yaml` holds the settings the issue lists and the `*Dir` settings of the default (`specsDir` included, since it is a dir setting the engine knows), and leaves out `idleTimeoutSeconds`, which the issue does not list and which defaults in the core; comments that mention `/sous-plan` are reworded or dropped.
- `sous-run` and the tracker sheets are copied verbatim from the default, including `sous-run`'s mention of `/sous-plan`; the issue asks for the skill as it is.
- The checklist "init prints" for the minimal starter is the existing one with the items whose files are absent left out, rather than items pointing at files the project lacks; the criterion "prints the checklist" holds either way.
- The bench flow test in the minimal starter's `flows.test.ts` is the default's bench case; the validate case lists `bench` alone.
- The repository's build and verify sequence (the root `starter:install` / `starter:test` scripts, CI and CONTRIBUTING's list) covers the minimal starter as well, since CONTRIBUTING requires every starter change to be tested as a project and the acceptance criterion is `npm test` passing in the fresh project.
- The README of the minimal starter follows CONTRIBUTING's rule for READMEs: short.

## Open questions

- None.

## Decisions

- The issue quotes the manual's advice as "take the default and delete"; the manual has no such line (§ init line 150 says only "`--starter <dir>` copies another folder instead of the bundled starter"), but it still offers no bundled starting point for writing your own flows, so the gap is real.
- The issue speaks of starters shipped as packages/core/starter/<name>; today the single default is bundled flat at packages/core/starter (bundle.mjs copies starters/default there and defaultStarterDir() returns <package>/starter), so both must move to starter/default alongside the new starter/minimal.
- The issue lists a .gitignore among the minimal starter's files; no starter carries one, because init writes .gitignore itself (init.ts:327), so the minimal starter needs no .gitignore file of its own.
- The issue speaks of 'the two steps' tests'; there are no per-step test files: hello-world and tell-a-joke are tested in starters/default/test/bench.test.ts, the bench flow end to end in test/flows.test.ts, and the starter smoke test is test/starter.test.ts, so the minimal starter takes those three files, trimmed to its own contents.
- The root `starter:install` and `starter:test` scripts loop over `default` and `minimal`, so CI and the release workflow, which call them, test the minimal starter as a project without a workflow change.
- `setupChecklist` takes a `has(file)` predicate and renumbers the items it keeps; the existing init tests, whose fixture starter has neither `steps/verify/eval.ts` nor `prompts/plan.md`, now expect the four-line checklist, and the full six-line one is asserted for a bundled default that has both files.
- The checklist item on `flows/*.yaml` still names the `type:*` labels for the minimal starter: the spec keeps the remaining items as they are, and the advice on agent models and `allowedLabels` still applies to flows the user writes.
- The minimal starter's `starter.test.ts` asserts nothing about `sous.yaml` lacking `tracker:` or `engine:`, since the same test runs in the initialised project, where init has written both.

## Further Notes

- Follow-up from the issue: when planning#47 moves the tracker verbs into the CLI and retires the sheets, `starters/minimal/trackers/` goes too; #47's acceptance criteria should name it beside the default's.
