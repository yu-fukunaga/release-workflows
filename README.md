# release-workflows

[![CodeQL](https://github.com/yu-fukunaga/release-workflows/actions/workflows/codeql.yml/badge.svg)](https://github.com/yu-fukunaga/release-workflows/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/yu-fukunaga/release-workflows)](https://github.com/yu-fukunaga/release-workflows/releases/latest)
[![License](https://img.shields.io/github/license/yu-fukunaga/release-workflows)](LICENSE)

Reusable workflows that create tags and GitHub Releases.

| Workflow | Role |
| --- | --- |
| `prepare-issue.yml` | Collects unreleased changes in a "Next release" issue |
| `create-release.yml` | Creates the tag and the Release |

## How the version is chosen

- A release happens only when the target files changed since the latest tag.
- Commit subjects decide the bump. Any `feat:` or `!` (such as `fix!:`) means minor; anything else is patch.
- For a merged PR, the subjects of the commits inside the PR are used, so the PR title is free-form. For a direct push, the commit's own subject is used.
- The type goes at the very start of the subject, with no emoji before it.
- Major is never chosen automatically.
- The first release is `v0.1.0`.

### Issue mode

The version is set by the `release:*` label on the "Next release" issue.

- On every push, the commits merged since the issue was last updated are judged and the label is set. If the issue has `release:patch` and they call for minor, it moves up to `release:minor`.
- While `release:minor` or `release:major` is set, no judging is done.
- Labels never go down automatically. If you revert a `feat:` PR, for example, change the label by hand.
- To pick a different version, change the label. `/release` fails unless there is exactly one.
- `/release` also fails right after a merge, until the issue has been updated. Wait for the update and try again.
- The issue also has a `release-target:<component>` label. The workflows use it to find their issue, so do not remove it.
- In a personal repository, the owner is assigned when the issue is created.
- After `/release` succeeds, the issue is renamed to `Release <tag>` (such as `Release v1.2.0`) and closed.

### Merge mode

- Everything since the latest release is judged. Usually that is just the merged PR.
- For a major version, push a tag such as `v1.0.0` by hand. No GitHub Release is created for it.

## Usage

Replace `<SHA>` with the commit SHA of a release of this repository, and put its tag in the comment.

### Issue mode

Comment `/release` on the issue to release. Only the repository owner can run it.
This is for personal repositories only; in an organization's repository nobody can run it.

```yaml
# .github/workflows/release.yml
name: Release
on:
  push:
    branches: [main]
  issue_comment:
    types: [created]
permissions: {}
jobs:
  prepare:
    if: github.event_name == 'push'
    permissions:
      contents: read
      issues: write
      pull-requests: read
    uses: yu-fukunaga/release-workflows/.github/workflows/prepare-issue.yml@<SHA> # v0.1.0
    with:
      paths: &paths |  # Exclusions. Remove the whole `with` if not needed
        :(exclude)README.md
        :(exclude).github
        :(exclude)docs
  publish:
    if: github.event_name == 'issue_comment'
    permissions:
      contents: write
      issues: write
      pull-requests: read
    uses: yu-fukunaga/release-workflows/.github/workflows/create-release.yml@<SHA> # v0.1.0
    with:
      paths: *paths
```

### Merge mode

Releases on every merge to main.

```yaml
# .github/workflows/release.yml
name: Release
on:
  push:
    branches: [main]
permissions: {}
jobs:
  publish:
    permissions:
      contents: write
      issues: write
      pull-requests: read
    uses: yu-fukunaga/release-workflows/.github/workflows/create-release.yml@<SHA> # v0.1.0
    with:
      paths: |  # Exclusions. Remove the whole `with` if not needed
        :(exclude)README.md
        :(exclude).github
        :(exclude)docs
```

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `component` | `default` | Name that separates issues and concurrency |
| `tag-prefix` | none | With `server/`, tags look like `server/v0.1.0` |
| `paths` | whole repository | Target git pathspecs, one per line. Exclude with `:(exclude)README.md` |

In issue mode, pass the same values to `prepare-issue.yml` and `create-release.yml`.

With `paths`, the Release notes list the subjects of the target commits (for squash merges, "PR title (#number)").
Without it, GitHub's generated notes are used.

## Monorepo

Call the workflows once per component with its own `component`, `tag-prefix` and `paths`. Each component then gets its own issue, tags and Release notes.
The issue title looks like "Next release: server".

```yaml
# .github/workflows/release.yml (issue mode; permissions as in the single-repository example)
jobs:
  prepare-server:
    if: github.event_name == 'push'
    uses: yu-fukunaga/release-workflows/.github/workflows/prepare-issue.yml@<SHA> # v0.1.0
    with: &server
      component: server
      tag-prefix: server/
      paths: apps/server
  publish-server:
    if: github.event_name == 'issue_comment'
    uses: yu-fukunaga/release-workflows/.github/workflows/create-release.yml@<SHA> # v0.1.0
    with: *server
  prepare-web:
    if: github.event_name == 'push'
    uses: yu-fukunaga/release-workflows/.github/workflows/prepare-issue.yml@<SHA> # v0.1.0
    with: &web
      component: web
      tag-prefix: web/
      paths: apps/web
  publish-web:
    if: github.event_name == 'issue_comment'
    uses: yu-fukunaga/release-workflows/.github/workflows/create-release.yml@<SHA> # v0.1.0
    with: *web
```

- `/release` acts only on that component's issue.
- **Keep each PR to one component.** The bump looks at every commit subject in the PR,
  so a PR with `feat:` for server and `fix:` for web makes web minor too.

`create-release.yml` outputs the created tag as `tag`. Tags created with `GITHUB_TOKEN` do not trigger other workflows,
so chain any follow-up jobs with `needs`.

## Caller setup

- Enable Issues (issue mode).
- Add this to the github-actions entry in `dependabot.yml`:

```yaml
    groups:
      release-workflows:
        patterns:
          - "yu-fukunaga/release-workflows*"
```
