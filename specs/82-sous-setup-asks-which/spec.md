# Spec: sous-setup asks which starter to install and describes skill installation through INSTALL

- **Issue:** #82
- **Status:** derived

## Problem Statement

A human adopting sous with `/sous-setup` always gets the `default` starter: step 2 runs `npx sous init` without asking, though the engine bundles `minimal` too and `sous init --starter minimal` is documented. Steps 3 and 4 then assume the default starter's files (`steps/verify/eval.ts`, `allowedLabels` in the flows, `prompts/plan.md`), which a minimal project does not have. The skill's description, step 2 and S3 also still say `init` places `/sous-plan` and `sous-run` under `.claude/skills/`, while since 0.10.0 the starter's `skills/INSTALL` list decides which skills are installed and into which agent folder; the minimal starter installs `sous-run` only.

## Solution

`/sous-setup` asks which starter to install before `init`, recommending `default`, and runs the matching `init` command, for one repository and for several. After `init` it adapts only the files the copied starter has, saying in one line what it skips and why. Its text describes skill installation as what the starter's `skills/INSTALL` lists, installed into the skills folder of every agent the flows name. The manual's description of `/sous-setup` mentions the starter choice.

## User Stories

1. As a human running `/sous-setup` for one repository without `.sous/sous.yaml`, I want step 2 to ask which starter to install before `init`, so that I can pick `minimal` instead of always getting `default`.
2. As that human, I want each choice described in one line (`default`: the plan-and-deliver loop; `minimal`: the start for writing your own flows) with `default` recommended, so that I can choose without reading the manual.
3. As that human, I want my answer to become `npx sous init` (default) or `npx sous init --starter minimal`, so that the starter I picked is the one copied.
4. As a human setting up several repositories, I want S3 to ask the starter once for all listed repositories or per repository, and to pass the same `--starter` flag to `sous init --no-install <path>`, so that each listed repository gets the starter I chose.
5. As a human with the `minimal` starter, I want step 3 to adapt `sous.yaml` (tracker block, baseBranch, branch, lifecycle) and the flow's `agent:` model, so that the bench flow runs against my tracker with my model.
6. As a human with the `minimal` starter, I want step 3 to skip `steps/verify/eval.ts`, `allowedLabels` (and the label creation that goes with it) and `prompts/plan.md` with one line saying the starter has no such file or key, so that I am not asked to edit files that do not exist.
7. As a human with the `default` starter, I want steps 3 and 4 to work as today, so that nothing changes for the common case.
8. As a human with either starter, I want step 4's smoke test to name `./sous run <issue> --flow bench`, so that I have one command that exists in both starters.
9. As a reader of the skill's description, step 2 and S3, I want skill installation described as what the starter's `skills/INSTALL` lists, installed into the skills folder of every agent the flows name (`.claude/skills/` for claude, `.agents/skills/` for codex), so that the text is true for both starters and both agents.
10. As a human with the `minimal` starter and an existing development-loop skill, I want step 5 to say in one line that `/sous-migrate` is the natural next step, since the project will write its own flows, so that I know where to go after setup.
11. As a reader of `docs/manual.md`, I want the description of `/sous-setup` to mention that it asks which starter to install, so that the manual matches the skill.
12. As a human with several repositories, I want S4 to apply step 3's rule per listed repository, adapting only the files its starter has, so that a minimal listed repository is not asked for missing files.

## Implementation Decisions

- The change is to the `sous-setup` skill text, the manual's `/sous-setup` paragraph and a changelog line; no engine change: `sous init --starter` and the INSTALL list already exist.
- The skill decides what to adapt from the files the copied starter actually has in `.sous/`, not from the `init` checklist and not only from the answer to the starter question: the checklist prints the flows line (agent models and `allowedLabels`, create the labels) for every starter, minimal included.
- The starters' file lists, which the adapt steps are checked against: `default` has `steps/verify/eval.ts`, `prompts/plan.md`, `allowedLabels` in `task.yaml` and `feature.yaml`, and an INSTALL list with nine vendored skills plus `sous-plan` and `sous-run`; `minimal` has `sous.yaml`, the `bench` flow with one `agent:` model and no `allowedLabels`, the steps `hello-world` and `tell-a-joke`, and an INSTALL list with `sous-run` only.
- Only the two bundled starters are offered; the recommendation is `default`.

## Testing Decisions

No test pins the skill: it is a Markdown file. The reviewer checks the two starters' file lists (above) against the adapt steps of step 3, S3 and S4, and checks every acceptance criterion of the issue against the skill text. The starters' own tests and the engine's tests are unchanged.

## Out of Scope

- Any change to `sous init`, its `setupChecklist` (the flows line stays as it is for every starter) or the INSTALL lists.
- Offering `--starter <dir>` (a folder of the project's own) in the skill.
- Changes to `/sous-migrate`.

## Assumptions

- The starter question is asked only when step 2 runs `init` (no `.sous/sous.yaml`); when step 2 is skipped, nothing is asked and steps 3 and 4 adapt what `.sous/` holds. Why: the skill skips what is done, and the starter is already chosen then.
- Step 3 skips a file or key by checking `.sous/` for it (`steps/verify/eval.ts`, `prompts/plan.md`, `allowedLabels` in a flow), so a project with either starter, or an earlier setup, is handled by one rule. Why: the issue points at the checklist's "only for files the copied starter has" rule, and the code shows the answer alone would not cover an existing `.sous/`.
- With no `allowedLabels` in any flow, step 3 also skips offering to create the `type:*` labels on the tracker. Why: the labels exist to match `allowedLabels`; the issue's skip of `allowedLabels` implies it.
- S2, which installs the engine in the home repository "as in step 2 above", asks the starter question for the home repository too; S3 then asks once for all listed repositories (offering the home's answer) or per repository, as the human prefers. Why: S2 already defers to step 2, and the issue leaves the once-or-per-repository form open.
- S4 follows step 3's skip rule for each listed repository. Why: S4 is "step 3 above" per repository, and the issue names S3's same assumption.
- Step 1's tracker question and prerequisites stay unchanged for `minimal`, including the agent CLI check (both starters name `claude`). Why: step 3 keeps the tracker block for `minimal`, and the bench flow runs an agent step.
- The manual's "The guided route" paragraph (and its "one repository or several" paragraph where it names `sous init --no-install <path>`) gets the starter choice. Why: those are where the manual describes `/sous-setup`.
- A line under the changelog's `Unreleased` section records the new question. Why: CLAUDE.md says a change people would notice gets a line there.

## Open questions

- None.

## Decisions

- The issue says init.ts setupChecklist prints advice only for files the copied starter has; it does so for verify CHECKS and prompts/plan.md, but its flows line ('agent models and allowedLabels; create the labels on the tracker') prints for every starter, minimal included. The skill must decide what to adapt from the starter's actual files, not mirror the checklist; the issue rules out an engine change, so the checklist stays as is.

## Further Notes

None.
- Step 3 decides each adapt item by looking in `.sous/` for the file or key (not by the starter answer alone), so a setup rerun on an existing `.sous/` takes the same rule; S2 asks the starter for the home repository and S3 offers that answer for the listed ones.
- Step 5 detects the minimal starter by the absence of a `task` or `feature` flow, since step 2 may have been skipped and nothing was asked.
