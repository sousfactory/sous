# Events are the record, log lines are a view of them

A run's history is its typed event log (`runs/<issue>/events.jsonl`), folded by `sous status` and the viewer. We decided that what a human reads while a run proceeds is rendered from those same events by one renderer, at a chosen level, and that no code writes prose about a moment that has an event: `sous run` renders its own event stream, `sous watch` renders the event files of the children it started, and the two show the same lines for the same run. A `Logger` port with levels is injected, never global, and the adapters that act (git, host exec, trackers, the agent runner) log one diagnostic line at their choke point, never at call sites.

## Considered Options

- Log statements at call sites with a global logger, as in most Java services: every moment described twice (an event and a line), the daemon reading its children's stdout, and no way to show the same progress from a record after the fact. Rejected: the duplication was already there in the executor and it is what the daemon's regex on `pushed X to Y` was papering over.
- Events only, no logger: nothing can be said about a fault that has no event (a failed side effect, an adapter's command). Rejected: diagnostics at the seams need a sink.

## Consequences

- A new moment worth showing gets an event first; the renderer maps it to a line. Adding a line without an event is the deviation to question.
- Command answers (`init`, `validate`, `status`, `issue`) are not log lines and never go through the logger.
