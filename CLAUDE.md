# Repository guide

sous: a software factory for coding agents, as an npm workspace in
TypeScript. This file is an orientation map; the linked documents own the
rules and procedures.

## Sources of truth

- [Contributing](CONTRIBUTING.md): build and verify commands, how changes
  are tested, commit messages, releasing. Read it before the first commit.
- [The manual](docs/manual.md): what sous is and how a project uses it;
  the reference for steps, flows, expressions, settings, trackers.
- [Changelog](CHANGELOG.md): one section per version, the `Unreleased`
  section first; a change people would notice gets a line there.

Work is tracked as GitHub issues in a separate private repository; a
reference like `planning#10` is one of them.

## Code map

| Folder | What it is |
| --- | --- |
| `packages/core` | The engine, published as `sous-factory`: CLI (`src/cli.ts`, `src/commands/`), YAML loading (`src/config/`), the executor and `ctx` (`src/exec/`), the ports (`src/ports/`) and their adapters (`src/adapters/`: git, GitHub, beads, local issues, host exec, the sandbox and the agent providers under `agents/`), the run record (`src/session/`). The `sous-run` skill in `skills/`, which `sous init` installs for a starter's INSTALL entry. Tests in `test/`, fakes in `test/fakes/` published as `sous-factory/testing`. |
| `packages/ui` | The run viewer: a Vite app in `src/`, its server in `server/`, bundled into the core package at build. |
| `starters/default` | What `sous init` copies into a project: flows, steps, prompts, templates, vendored skills, and the project's own tests. Not a workspace; it depends on the published package. |
| `starters/minimal` | What `sous init --starter minimal` copies: the bench flow, its two steps, the INSTALL list and the tests; the start for writing your own flows. |
| `skills/` | `sous-setup` and `sous-migrate`, Claude Code skills for adopting sous in a repository. |
| `docs/` | The manual and the plan-phase diagram. |

The engine is what a second starter with a different philosophy would not
need to change; a starter is one opinion about planning and delivery. The
engine holds the CLI, the ports and their adapters, the executor and `ctx`,
the run record, the skill installer, and a skill that uses only engine
surface (`sous-run`); a starter holds the flows, steps, prompts, templates,
verify checks, the vendored skills and `sous-plan` with its plan procedure.
Two consequences: a session reaches the tracker through `sous issue`, never
through a sheet; a convention a starter's templates define (a body section
such as `## Acceptance criteria`) is read on the starter's side, never
hard-wired in `packages/core`.

The engine never imports a project: it loads steps, flows and the tracker
from `.sous/` at run time. The public surface is `sous-factory`,
`sous-factory/read` and `sous-factory/testing`.

Two facts the code does not show. A starter's tests ship with it and run
inside a project's `.sous/`, where `trackers/` may hold a module adapter and
`runs/`, `logs/` and `worktrees/` hold anything: they pin the starter's own
file list and never assert what a folder does not contain. Beads has no
running label, a bead is running when `bd update --claim` has set its owner
to `sous:<branch>`: so a prompt or a step reads run state from `sous status
--json`, never from a `<labels>:running` label alone.
