# Vendored skills

Every folder here except `sous-plan/` is copied **verbatim** from Matt Pocock's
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
the context those skills expect, and call each skill through the Skill tool
("call the Skill tool with "implement""), which reaches the copy `sous init`
installed from this folder (see below); a skill reaching another one does
the same. Do not hand-edit the vendored files, so a diff
against upstream stays clean; re-vendor by copying again.

`sous-plan/` is sous's own skill. `sous-run`, the other, ships in the engine
package; `INSTALL` lists it and init installs the package's copy.

## What `sous init` installs

[`INSTALL`](INSTALL) is the list of skills `sous init` installs into the
repository: one entry per line, `<name>` or `<name> model-invocable`, `#`
comments and blank lines ignored. An entry names the folder of that name
here first and the engine package's skill of that name second, so a folder
here overrides a package skill (`sous-run` is the package's; no folder here
carries it). Init copies each listed folder whole
(`SKILL.md` and every file beside it) into the skills folder of every agent
the flows name: `.claude/skills/` for `claude`, `.agents/skills/` for
`codex`. A folder here that `INSTALL` does not list is not installed, and a
starter test fails for a skill folder the list leaves out.

The copies here stay verbatim. An installed copy of an entry marked
`model-invocable` differs from upstream by the dropped flag lines only: the
`disable-model-invocation:` line of the `SKILL.md` front matter and the
`allow_implicit_invocation:` line of `agents/openai.yaml`, so a run can call
a skill upstream marks user-invoked. Every other entry is installed byte for
byte, flags included.
