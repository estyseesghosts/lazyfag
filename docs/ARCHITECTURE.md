# Architecture

lazyfag is a local daemon with a web client. One Bun process owns all repository
state: discovery, ownership, caching and, eventually, VCS operations. The browser
only renders what the daemon knows.

## Layers

`src/` is split into layers with a strict import direction, enforced by
`test/invariants`:

| Layer       | Purpose                              | May import                                           |
| ----------- | ------------------------------------ | ---------------------------------------------------- |
| `domain`    | pure types and rules, no IO          | `domain`                                             |
| `vcs`       | git and jj adapters, process gateway | `domain`, `vcs`                                      |
| `discovery` | filesystem scan and grouping         | `domain`, `vcs`, `discovery`                         |
| `ownership` | mine/not-mine verdicts               | `domain`, `vcs`, `discovery`, `storage`, `ownership` |
| `storage`   | cache files                          | `domain`, `storage`                                  |
| `github`    | gh CLI integration (planned)         | `domain`, `storage`, `github`                        |
| `server`    | HTTP routing and state               | any layer, plus `web`                                |
| `web`       | pages and assets                     | `domain`, `web`                                      |

Root files (`main.ts`, `config.ts`) are the composition boundary and are exempt.
Dependencies point downward, and a cycle between layers fails the test suite.

## The process gateway

`src/vcs/exec.ts` is the only module that may spawn a process. It enforces argv
arrays (never a shell), a read-mode allowlist per VCS with restricted forms
(`git config` only `--get*`/`--list`, `jj git` only `remote list`, and so on), a
scrubbed environment with prompts and lazy fetches disabled, timeouts, output
caps, and a global concurrency limit.

Write mode will be a separate gateway with its own allowlist, journal and
confirmation rules. Extending the read allowlist with write commands is not
allowed.

## Discovery

A breadth-first walk from the root, bounded by depth. It skips `.git`, `.jj`
and known build directories, never follows a symlink outside the root, and
tracks real paths to prevent loops. Each directory is classified as a normal
repo, linked worktree, submodule or bare repo.

jj workspaces are resolved through `.jj/repo`: a directory in the main
workspace, a file naming the shared repo in secondary ones. `store/type` must be
`git`, and `store/git_target` names the backing git directory. A colocated
workspace shares its own `.git`.

Related repositories are grouped: nested repos, submodules and linked
worktrees/workspaces hang under their parent.

## Ownership

Two signals: remote owners parsed from remote URLs, and author/committer email
counts from a bounded history walk (5000 commits). Emails match exactly, and
GitHub noreply addresses map by login.

Verdicts:

- `mine`: my remote, or a local-only repo with only my commits.
- `shared`: someone else's remote where I have commits, or mixed authorship.
- `not-mine`: no positive signal.
- `unknown`: nothing scanned yet, or truncated history with no positive signal.

A truncated history never produces `not-mine` on its own, because the unseen
commits could be mine.

## Cache

The ownership scan is cached under `~/.cache/lazyfag` by repository fingerprint
(refs, jj operation heads, working-copy checkout mtime). The cache is an
optimization: a miss, an unreadable entry or corrupt JSON is recomputed, never
trusted. `src/storage/cache.ts` is the only module that writes files outside
repositories.

## Testing

`test/fixtures` builds real git and jj repositories: a plain git repo with mixed
authors and a matching remote, a non-colocated jj repo, a colocated one, nested
repos, a linked worktree, a bare repo, and a plain directory.

Integration tests run discovery and ownership against those fixtures. The
invariant tests parse `src/` with the TypeScript compiler API and fail on
forbidden imports or APIs; a self-test plants violations to prove the checker
catches them. The server tests exercise the request handler directly, including
Host, origin and method rejection.

## Planned next

The write gateway: operation descriptors validated server-side, a per-repo
mutex, a journal written before execution, dry-run previews, and undo through
jj's operation log or a recorded git HEAD. Then local operations, remotes and
push, and the commit-message and release-notes composers.
