# sous: the default starter

**The most popular dev skills, run in a deterministic flow.**

This folder is a project's factory: the `.sous/` that `sous init` copies
into a repository tracked on GitHub or in bd. It wires Matt Pocock's engineering
skills into flows the `sous` engine runs without a human: `implement` and
`tdd` write the code, `code-review` judges it, `tdd` again fixes what the
review found, the `sync-resolve` step brings the base branch in, and
`to-spec`, `to-tickets` and `grilling` turn an idea into a spec and
sub-issues during `/sous-plan`. The skills do the craft. The flow decides
what happens next: routes are conditions in YAML, evals are code, review
rounds and retries are capped, and the only exits are `done` and `blocked`.

Everything here is yours to edit. Keep the steps, replace some, or write
flows of your own; the engine (`sous-factory`) loads whatever `.sous/`
holds.

## What's in the box

Three flows:

| Flow | Accepts | What it does |
| --- | --- | --- |
| `task` | `type:task`, `type:bug` | One issue: init → check-issue → plan → implement → review ⇄ fix → sync → review-full ⇄ fix → merge. `check-issue` stops the run when the issue no longer holds against the code; `plan` derives a spec from the issue when the branch has none. |
| `feature` | `type:feature` | A parent issue delivered sub-issue by sub-issue (next-work → check-issue → implement → review ⇄ fix → close-work, repeated), then synced, reviewed as a whole and landed through a GitHub pull request: the run waits on the review as a decision, a requested change goes to a fix round, a merged PR ends it. Needs `remote:` in `sous.yaml`. |
| `bench` | any issue | A smoke test: one module step, two agent steps (the second resumes a session), nothing committed, the issue untouched. |

`feature` in one picture: `/sous-plan` turns the parent issue into a spec
and sub-issues with acceptance criteria; the flow takes the sub-issues one
by one, reviews the whole branch after the last, and opens a pull request
for it; the run waits until the PR is merged, and answers a review that
requests changes with a fix round.

```mermaid
flowchart LR
  init --> nw[next-work] --> ci[check-issue] --> implement --> review
  ci -- closed --> nw
  review -- findings --> fix --> review
  review -- ok --> cw[close-work] --> nw
  nw -- none left --> sync --> rf[review-full]
  rf -- findings --> frf[fix] --> rf
  rf -- ok --> sync
  sync -- main quiet --> pr[pull-request]
  pr -- open --> waiting([blocked: decision])
  pr -- merged --> done([done])
  pr -- changes --> frf
  pr -- conflicts --> sync
  pr -- closed --> blocked([blocked: fix])
  pr -- unlanded --> blocked
```

![The feature flow mid-run in sous ui](https://raw.githubusercontent.com/sousfactory/sous/main/docs/images/feature-flow.png)

Fifteen steps, each with its own `README.md`:

| Step | Kind | Does |
| --- | --- | --- |
| `init` | module | Checks the issue is open and the worktree is on the run's branch. |
| `check-issue` | prompt with prepare | Checks the issue against the code before anything is planned or built; stops the run with the evidence when it is already fixed or rests on a false premise. |
| `plan` | prompt with prepare | Derives a spec from the issue when the branch has none; records assumptions, stops on questions it may not decide. |
| `next-work` | module | Puts the next open child with no open blockers on the bench. |
| `implement` | prompt | Implements the work item following the `implement` and `tdd` skills, commits. |
| `review` | prompt | Judges the diff cold and read-only against the criteria, following `code-review`. |
| `fix` | prompt | Addresses blocking findings or a failed verification, commits. |
| `verify` | eval-only | Runs the project's checks from `steps/verify/eval.ts`; the eval of `implement`, `fix` and `sync-resolve`. |
| `close-work` | module | Comments the commits on the sub-issue, closes it, marks the work done. |
| `sync-resolve` | prompt with prepare | Merges the base branch in; the agent runs only on a conflict or failing checks. |
| `merge` | module | Squashes the branch onto the base branch, cleans up, labels and comments; the end of `task`. |
| `pull-request` | module | Pushes the branch and opens a squash PR through `gh`, then on each re-entry reads it: merged, changes requested, conflicting, closed, merged without local commits (unlanded) or still open; the end of `feature`. |
| `hello-world`, `tell-a-joke`, `remember` | module, prompt, prompt | The bench; `remember` pins the session resume. |

Plus `skills/` (the vendored skills and `sous-plan`; `INSTALL` also lists
`sous-run`, which the engine package ships; see
`skills/VENDORED.md`), `prompts/plan.md` (what `/sous-plan` follows),
`sous.yaml` (settings) and `test/` (the flows and steps walked through the
engine over fakes: `npx vitest run`).

## Install and use

It arrives with the engine:

```
npm install -D sous-factory
npx sous init                 # copies this folder into .sous/, installs it, adds /sous-plan and /sous-run
```

`package.json` pins `sous-factory`, TypeScript and vitest for the editor,
`npx tsc` and the tests under `test/`. In a repository served by a home
repository's engine (`sous init --no-install`) it stays, since its
`"type": "module"` makes the steps ES modules, but its install is optional:
runs never use it, so `npm install` there only when you author steps or run
the tests.

Or, guided, with the `sous-setup` skill from the
[sous repository](https://github.com/sousfactory/sous/tree/main/skills/sous-setup)
and `/sous-setup` in Claude Code. Four things are the project's to set:

1. `steps/verify/eval.ts`: the `CHECKS` to run. Until the
   list is filled, every verify passes with a `WARN` in the log.
2. `sous.yaml`: the `tracker:` block, `baseBranch`, the branch template,
   `lifecycle`. `sous init` appends the block with `repo` read from the
   checkout's origin; check it says where the issues live:

   ```yaml
   tracker:
     type: github          # github, beads, local, or a module path
     repo: acme/web        # github: owner/name; local: dir; beads: nothing
     shared: false         # true when the tracker holds other repositories' issues too
     labels: sous          # prefix of sous:ready, sous:running, sous:blocked
   ```

   On a shared tracker each issue carries `repo:<name>`, the repository it
   runs in; on a repository's own tracker it needs none.
3. The flows: the agent and model per step, `allowedLabels`; on GitHub,
   create the `type:task`, `type:bug` and `type:feature` labels (bd derives
   them from the bead type).
4. `prompts/plan.md`: follow its `ADAPT` notes. It speaks to the tracker
   through `sous issue`, the engine's commands for the configured tracker,
   so it plans the same on `github`, `beads`, `local` and a module of your
   own. The spec and the issue
   bodies it writes are the files under `templates/`, which the steps and
   the tests read too.

Then:

```
./sous validate                   # every flow and step
npx vitest run                    # the flows over fakes
./sous run <issue> --flow bench   # smoke test
/sous-plan <issue>                # in Claude Code: spec and sub-issues
./sous run <issue>                # status and ui to follow
```

In Claude Code, ask in plain words ("what is running", "how is 42
doing", "42 is blocked, what now"): the `sous-run` skill reads
`sous status --json` and answers.

The [manual](https://github.com/sousfactory/sous/blob/main/docs/manual.md)
covers the rest: [getting started](https://github.com/sousfactory/sous/blob/main/docs/manual.md#part-i-getting-started)
and the [how-tos](https://github.com/sousfactory/sous/blob/main/docs/manual.md#part-iii-how-tos)
for changing checks, models, steps, flows, the plan phase and the tracker.

## This project

<!-- replace: what this project's flows and checks are -->
<!-- replace: which steps were changed or added, and why -->
<!-- replace: how to run and watch a run here -->
