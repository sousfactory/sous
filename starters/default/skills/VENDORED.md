# Vendored skills

Every folder here except `sous-plan/` and `sous-run/` is copied **verbatim** from Matt Pocock's
skills repo (<https://github.com/mattpocock/skills>, `skills/engineering/*` and
`skills/productivity/grilling`), so the factory has a pinned, offline-stable copy.

- License: MIT, Copyright (c) 2026 Matt Pocock; the upstream `LICENSE` is
  copied verbatim to [`LICENSE-mattpocock-skills`](LICENSE-mattpocock-skills).
- Source commit: `72188b29f453b07d5759c56e303e1542cb1cea92` (2026-12-04)
- Vendored: 2026-12-04

| Skill | Used by |
| --- | --- |
| `to-spec`, `grill-with-docs` (+ `grilling`, `domain-modeling`), `to-tickets` | `/sous-plan` (`prompts/plan.md`) |
| `implement` (+ `tdd`, `codebase-design`) | the `implement` step |
| `tdd` (+ `codebase-design`) | the `fix` step |
| `code-review` | the `review` step |

Upstream removed `resolving-merge-conflicts`; the `sync-resolve` step
carries its conflict-resolution instructions in its own prompt.

The factory does not run `/setup-matt-pocock-skills`: the step prompts supply
the context those skills expect, and point at the copies under `skills/`
through `{{ctx.skillsDir}}`. Where a skill says to call the Skill tool with
"name" (or names `/name`), the prompts send the agent to the vendored
`skills/<name>/SKILL.md`. Do not hand-edit the vendored files, so a diff
against upstream stays clean; re-vendor by copying again.

`sous-plan/` and `sous-run/` are sous's own skills, which `sous init`
installs into the repository's `.claude/skills/`.
