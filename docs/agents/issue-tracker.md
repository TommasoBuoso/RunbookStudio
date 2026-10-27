# Issue tracker: GitHub

Issues and specs live in GitHub Issues. Use `gh` from this clone;
it infers the repository from the git remote.

## Operations

- Create/publish: `gh issue create --title "..." --body "..."`
- Read/fetch ticket: `gh issue view <number> --comments`
- List: `gh issue list --state open --json number,title,body,labels,comments`
- Comment: `gh issue comment <number> --body "..."`
- Label: `gh issue edit <number> --add-label "..." --remove-label "..."`
- Close: `gh issue close <number> --comment "..."`

Use appropriate state/label filters when listing. Read labels alongside
the issue and comments using `gh issue view <number> --json labels`.
Use a heredoc for multiline bodies.

## Pull requests as a triage surface

**PRs as a request surface: no.**
