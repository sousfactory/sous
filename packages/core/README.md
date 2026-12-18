# sous-factory

*Agents do the work. The graph decides what happens next.*

**A software factory, defined as code.** Your development flow is a graph
in YAML, in your repo: implement, review, fix, merge, or any step you write.
The steps, prompts and checks live next to the code they build. Runs
wherever you start it, with the agent CLI you already have.

This package is the engine: the executor, the `sous` CLI, the trackers
(GitHub, beads, local files, or a module of your own), the sandbox, the run
record, the live run viewer (`sous ui`) and the starter that `sous init`
copies into a repository. It ships no steps of its own: the steps and flows
live in your repository's `.sous/` and are yours to edit.

## Install

Once per machine: Node 22, `gh auth login`, and `claude`, `codex`, `opencode` or
`copilot` on the `PATH`. Then, from a repository's root:

```
npm install -D sous-factory
npx sous init                 # copies the starter into .sous/, installs it, adds /sous-plan and /sous-run
cd .sous && ./sous validate
./sous run <issue> --flow bench   # a smoke test; touches neither the issue nor the code
```

`init` ends with a checklist of what to adapt by hand. For a guided setup in
Claude Code, install the
[`sous-setup` skill](https://github.com/sousfactory/sous/tree/main/skills/sous-setup)
from the repository first and run `/sous-setup`; it does the install and
init too.

## Documentation

- [Homepage](https://sousfactory.com): what sous is and why.
- [README](https://github.com/sousfactory/sous#readme): quick start, how
  it works, what is in the box.
- [The manual](https://github.com/sousfactory/sous/blob/main/docs/manual.md):
  getting started, concepts and reference, the
  [CLI](https://github.com/sousfactory/sous/blob/main/docs/manual.md#12-cli),
  how-tos.
- [The starter](https://github.com/sousfactory/sous/tree/main/starters/default):
  the flows and steps `sous init` copies, with a README per step.
- [`sous-factory/testing`](https://github.com/sousfactory/sous/blob/main/docs/manual.md#22-test-steps-and-flows):
  the fakes and the harness for a project's own tests.

MIT.
