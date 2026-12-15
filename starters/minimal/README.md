# sous: the minimal starter

The smallest project the `sous` engine runs: one flow, one module step, one
agent step, and the test harness. `sous init --starter minimal` copies it
into `.sous/`; from there you write your own flows and steps. For ready
delivery flows (implement, review, fix, merge) and the plan phase, take the
default starter instead (`sous init`).

## What's here

| Path | What it is |
| --- | --- |
| `flows/bench.yaml` | `hello-world` → `tell-a-joke` → `remember` → `done`, with `lifecycle: steps`: any issue id works, nothing is committed, the issue stays untouched. |
| `steps/hello-world/` | A module step: `step.yaml` and `run.ts`. |
| `steps/tell-a-joke/` | An agent step: `step.yaml`, `prompt.md` and an `eval.ts` that checks the answer. |
| `steps/remember/` | An agent step whose eval rejects the first answer on purpose: the retry must repeat a word from the resumed session. |
| `skills/INSTALL` | Lists `sous-run`, the skill that controls and watches runs from a Claude Code session and reaches the tracker through `sous issue`; init installs the engine package's copy. |
| `sous.yaml` | The settings; init adds `engine:` and the `tracker:` block. |
| `test/` | The steps and the flow walked through the engine over fakes: `npx vitest run`. |

Smoke test: `./sous validate`, then `./sous run <any issue> --flow bench`.

## Add a step

Make a folder `steps/<name>/` with a `steps/<name>/step.yaml` naming its
inputs and its `run:`: `module: ./run.ts` for code (like `hello-world`) or
`prompt: prompt.md` for an agent (like `tell-a-joke`), with an `output`
schema and, if you like, an `eval:`. See the manual's
[Steps](https://github.com/sousfactory/sous/blob/main/docs/manual.md#5-steps)
and [Add a step](https://github.com/sousfactory/sous/blob/main/docs/manual.md#15-add-a-step).

## Add a flow

Write `flows/<name>.yaml`: an `entry`, then `steps:` entries that `uses:` a
step folder, pass it `with:` inputs, give an agent step its `agent:`, and
`routes:` to the next entry, `done` or `blocked`. Run it with
`./sous run <issue> --flow <name>`, or give it `allowedLabels` so an issue's
label picks it. See the manual's
[Flows](https://github.com/sousfactory/sous/blob/main/docs/manual.md#6-flows),
[Add or change a flow](https://github.com/sousfactory/sous/blob/main/docs/manual.md#16-add-or-change-a-flow)
and [Test steps and flows](https://github.com/sousfactory/sous/blob/main/docs/manual.md#22-test-steps-and-flows).
