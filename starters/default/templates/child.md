## What to build

The end-to-end behaviour this slice makes work, from the user's
perspective, not a layer-by-layer list.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Where

Measured with `git grep -l` for <the names>: <n> files.

Source and config:
- `path/one.ts`

Tests and fixtures:
- `test/one.test.ts`

Docs, prompts, templates:
- `docs/manual.md`

<!--
The body of a child issue (a slice of a feature), as /sous-plan publishes
it and reconciles existing children into it. Copy the sections, not this
comment. The body is these three sections and nothing else: the parent and
the blockers are tracker data, given to `sous issue child <parent>` and
its `--blocked-by` flags (or `sous issue edit <child> --blocked-by` for an
existing child), and every tracker keeps them the way it keeps them
natively. Nothing in the body is parsed for structure.

Beside the body, a child of a shared tracker carries the label
`repo:<name>`, the same as its parent's: a feature runs in one
repository, so its children never name another. `sous issue child`
copies the parent's label. On a repository's own tracker the child
carries none.

The whole body goes to the implement and review steps verbatim, so
`## Acceptance criteria` is their definition of done. Write criteria that
can be checked from outside: behaviour or a named test, never the
repository's build or test commands. On bd the criteria live in the
bead's own field, and the steps get the description followed by them.

`## Where` is the slice's measured touch list: every file in which `git
grep -l` finds a name this slice introduces, renames or removes, grouped
as source, tests and docs, the names and the count in the lead sentence.
Located, never estimated: a file is listed because grep found a name in
it, none on a guess; new files are not listed. It says where, never how:
the criteria and the spec decide what the change is. A slice whose names
grep finds nowhere is new code and says so in one line instead of a list.
The implement step opens every listed file before writing and names in
its summary any it leaves untouched and why; the reviewer uses the list
as a checklist.
-->
