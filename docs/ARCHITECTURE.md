# Architecture

lazyfag is a local daemon with a web client. One Bun process owns all repository
state: discovery, ownership, caching and, eventually, VCS operations. The browser
only renders what the daemon knows.

## Layers

`src/` is split into layers with a strict import direction, enforced by
`test/invariants`:

| Layer        | Purpose                              | May import                                                         |
| ------------ | ------------------------------------ | ------------------------------------------------------------------ |
| `domain`     | pure types and rules, no IO          | `domain`                                                           |
| `vcs`        | git and jj adapters, process gateway | `domain`, `vcs`                                                    |
| `discovery`  | filesystem scan and grouping         | `domain`, `vcs`, `discovery`                                       |
| `ownership`  | mine/not-mine verdicts               | `domain`, `vcs`, `discovery`, `storage`, `ownership`               |
| `monitoring` | background figures and build folders | `domain`, `vcs`, `discovery`, `ownership`, `storage`, `monitoring` |
| `storage`    | cache files                          | `domain`, `storage`                                                |
| `github`     | gh CLI integration (planned)         | `domain`, `storage`, `github`                                      |
| `server`     | HTTP routing, events and state       | any layer, plus `web`                                              |
| `web`        | pages and assets                     | `domain`, `web`                                                    |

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

## Monitoring

`src/monitoring` computes per-repository figures and the build-folder list in
the background. Requests read what is already known and never wait for a
computation.

Figures for each repository:

- activity: your last commit, changed entries, conflicts, ahead and behind,
  and any rebase, merge, cherry-pick, revert, bisect or jj conflict in progress.
  The author history is read up to 5000 commits.
- sizes: worktree, `.git` and `.jj` bytes. Symlinks are counted and never
  followed.
- worktrees: linked git worktrees, and jj workspace names.

Build folders come from a search of the root for build output such as
`node_modules`, `target`, `dist` and CMake build trees. The rules are ported from
`Get-BuildFolderSize.ps1`. A matching folder is reported once and not searched
inside, so build output nested in another one counts toward its parent.

Hard-linked files count once. Package managers link installed files from a
shared cache, so one inode appears in many build folders. Within a tree each
inode is counted once. Across folders, a shared inode is charged to the first
folder that reaches it, and a folder nested in another is dropped before
sizing, so nothing is counted twice.

Freshness:

- Each figure stores a fingerprint and the time it was computed. The fingerprint
  covers refs, the git index, jj operation heads and the top-level listing.
- A figure is stale when its fingerprint changed or its age passed the limit:
  60 seconds for activity, 10 minutes for sizes, worktrees and build folders.
- A stale figure is served at once and recomputed in the background
  (stale-while-revalidate). Only stale figures are queued, so an unchanged
  repository costs a fingerprint check and nothing else.
- Jobs run through a scheduler with at most 4 running at once. A key that is
  already queued is not queued twice, and a change while it runs queues one
  re-run. Removing a repository cancels its jobs.

Known limits:

- jj dirty state reflects the last working-copy snapshot. Reads use
  `--ignore-working-copy`, so monitoring never snapshots a repository.
- Sizes are validated from the top level only. An in-place edit deep inside a
  tree shows up when the age limit passes, not at once.
- jj ahead and behind are shown only when a remote trunk bookmark exists.

## Live updates

`GET /api/events` is a server-sent event stream. The first `snapshot` event
carries `repos`, one cell row per repository, and `jobs`. A cell row holds
`repoId`, `size`, `build` and `activity`, each as display text. Later events:

- `repo`: one cell row, plus `updating`, when its figures change.
- `build`: `computedAt`, `stale`, `updating`, `searchErrors`, `skippedLinks`
  and `cells` for every repository.
- `job` and `scan`: unchanged.

A comment heartbeat is sent every 15 seconds. At most 8 streams are open at
once, and further clients get 503. A stream is released when its client
disconnects. Only GET is accepted, so HEAD gets 405.

`GET /api/monitor` returns the figures, build folders, running jobs and recorded
job failures as JSON.

The dashboard script `/assets/dashboard.js` sets each cell with `textContent`,
located by `data-repo` and `data-cell`. The page CSP allows scripts and styles
from this origin only, and no element carries a `style` attribute.

## Repository windows

`/repos/<id>/<view>` renders one repository window. The views are `status`,
`log`, `diff`, `refs`, `worktrees` and `operations`. A repository with jj
metadata is read through jj, and any other through git. Operations exist only
for jj. Every view is read-only: no route accepts a write, and the read
allowlists in `src/vcs/exec.ts` reject every mutating subcommand.

jj reads pass `--ignore-working-copy`, so working-copy figures show the last
snapshot. Log pages hold 100 commits. The graph is laid out from the top of
history, so it stays correct across pages. A diff lists its files first, and a
patch is read only for the file that is opened. A file list is cut at 2000
files, and a patch at 4000 lines per file. Each command's output is capped.

`GET /api/repos/<id>/evolog?change=<id>` returns a jj change's evolog as JSON.
The window has no evolog view.

Measured on a 24,027-commit git repository with a remote. Each number is the
median of three runs of the read function, not the full HTTP request:

| Read                        | Median |
| --------------------------- | ------ |
| status                      | 15 ms  |
| refs                        | 33 ms  |
| log page 1 (100 commits)    | 130 ms |
| log page 100 (offset 9,900) | 163 ms |
| diff list, one commit       | 1.4 ms |
| one file patch              | 1.8 ms |
| diff list, working copy     | 3.9 ms |

Assets served under `/assets/` are `tokens.css`, `app.css`, `dashboard.js`,
`keys.js` and the two Geist variable fonts. Anything else is a 404.

Keys are defined once, in `src/web/keybindings.ts`. The `?` help panel and
`docs/keybindings.md` are both generated from that table. `bun run docs:keys`
regenerates the document, and a test fails when it is stale.

## Cache

Ownership scans and monitoring figures are cached under `~/.cache/lazyfag`. A
file is named by the SHA-256 of its key, and stores the key again, so keys
cannot collide and a mismatched entry is ignored. A fingerprint (refs, jj
operation heads, working-copy checkout mtime) decides whether an entry is still
valid. The cache is an optimization: a miss, an unreadable entry or corrupt JSON
is recomputed, never trusted. `src/storage/cache.ts` is the only module that
writes files outside repositories.

## Testing

`test/fixtures` builds real git and jj repositories: a plain git repo with mixed
authors and a matching remote, a non-colocated jj repo, a colocated one, nested
repos, a linked worktree, a bare repo, and a plain directory.
`test/fixtures/monitoring.ts` builds a build-folder tree with known byte totals,
a nested build folder, and symbolic links that point back into the tree.

Integration tests run discovery and ownership against those fixtures, and the
monitor's cold, warm, stale and removal paths against the same repositories. The
invariant tests parse `src/` with the TypeScript compiler API and fail on
forbidden imports or APIs; a self-test plants violations to prove the checker
catches them. The server tests exercise the request handler directly, including
Host, origin and method rejection, the event stream and its client limit.

Headless browser tests (`bun run e2e`) open the dashboard, a repository
window and the help panel in both colour schemes, using Playwright's cached
Chromium. They run outside `verify`, because they need that browser binary.

## Planned next

The write gateway: operation descriptors validated server-side, a per-repo
mutex, a journal written before execution, dry-run previews, and undo through
jj's operation log or a recorded git HEAD. Then local operations, remotes and
push, and the commit-message and release-notes composers.
