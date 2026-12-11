<!-- Thanks for the pull request. CONTRIBUTING.md holds the rules this template points at. -->

## What changes for people who run sous

<!-- The behaviour before and after, in a few sentences. Link the issue it fixes: "Fixes #3". -->

## Why this shape

<!-- Why the change lives where it does and what alternatives were weighed. The same text makes a good commit body. -->

## Checklist

- [ ] `npm run build && npm run typecheck && npm test` pass; a change under `starters/` also passes `npm run starter:install && npm run starter:test`.
- [ ] Behaviour is covered by unit tests through the fakes in `sous-factory/testing`; nothing in a test touches git, a tracker or an agent.
- [ ] `CHANGELOG.md` has a line under `## Unreleased` when a user, step author or starter adopter would notice the change.
- [ ] Commit subjects are conventional (`fix(scope):`, `feat(scope):`, ...), bodies start with the behaviour or problem, and there are no `Co-Authored-By` or other trailers.
- [ ] `docs/manual.md` is updated where the change moves a documented rule.
