# remember

Test bench: asks the agent for a word, rejects it once, and expects the same
word back from the resumed session. Touches nothing.

| | |
| --- | --- |
| Kind | prompt |
| Inputs | — |
| Output | `{ word, recalled }` |
| Eval | rejects iteration 1 on purpose; passes iteration 2 only when `word` repeats iteration 1's and `recalled` is true; max 2 |
| Used by | `bench` |
