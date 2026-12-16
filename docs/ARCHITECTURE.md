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
| `storage`    | cache and journal files              | `domain`, `storage`                                                |
| `writes`     | git write gateway, journal and undo  | `domain`, `vcs`, `storage`, `writes`                               |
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

Writes use a second function in the same module, `runGitWrite`, with its own
allowlist of git subcommands and a list of forbidden flags such as `--force`.
Only `src/writes` may call it. The read allowlist is unchanged, and nothing
outside the write gateway can reach a write subcommand, so the rule that reads
never change a repository still holds.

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
  covers refs, the git index, jj operation heads and the top-level listing. The
  activity fingerprint also covers the loose branch, remote and tag refs. A
  branch moves by renaming a file inside `refs/heads`, which the top-level
  listing does not show, so without them a commit left the activity figures
  stale until the age limit passed.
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
- `scan`: `repoCount`, `groupCount` and `scannedAt` (epoch milliseconds). The
  dashboard reloads when the repository count changes, and otherwise shows
  the new scan time.
- `job`: unchanged.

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
`log`, `diff`, `refs`, `worktrees` and `operations`, plus `commit` for git
repositories. A repository with jj metadata is read through jj, and any other
through git. Operations exist only for jj. The read views change nothing: the
read allowlists in `src/vcs/exec.ts` reject every mutating subcommand. The
write controls live in the `status` and `commit` views, and they appear only
for a writable git repository. See Writes below.

jj reads pass `--ignore-working-copy`, so working-copy figures show the last
snapshot. Log pages hold 100 commits. The graph is laid out from the top of
history, so it stays correct across pages. A diff lists its files first, and a
patch is read only for the file that is opened. A file list is cut at 2000
files, and a patch at 4000 lines per file. Each command's output is capped.

`GET /api/repos/<id>/evolog?change=<id>` returns a jj change's evolog as JSON.
In a jj log, the inspector's Evolution list shows the change's earlier versions,
newest first, with the operation that wrote each. Versions whose interdiff to
the next newer version changes no file are left out, except the newest and the
oldest earlier version; the server filters them (`loadEvolutionSteps`). Each links to the interdiff
from that version to the next newer one (`/repos/<id>/diff?rev=<newer>&from=<older>`),
read through `jj interdiff`. Pressing `v` in the log moves focus to that list.
The list is linear: it follows the evolog's order and does not draw a graph of
divergent versions.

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

## Writes

Every change to a git repository goes through the gateway in
`src/writes/gateway.ts`. A request names an operation descriptor, such as
`stage-hunks` with a path and hunk ids, and the server checks that descriptor
against the repository's current state before anything runs. Writes to one
repository run one at a time, through a lock keyed by repository, so a second
request waits for the first.

Git writes are refused in every jj repository, and a colocated repository
counts as a jj repository. jj is the only writer there, because git and jj both
move HEAD and the index, and a git write would leave jj's view stale. A refused
git write names the reason in the notice, and the notice points to the jj
operations. Plain git repositories without jj metadata take the git operations
as before.

jj operations are descriptors of their own, in `src/writes/jjDescriptors.ts`.
Each carries the operation id the browser saw, and the gateway refuses the run
when `jj op log` has moved on. The argv is built in `src/writes/jjOperations.ts`
and always starts with `jj --no-pager --color=never -R <workspace>`. The
process gateway allows only the subcommands and forms the operations use, and
refuses `--ignore-immutable`, `--config`, editors, interactive flags and any
`--allow-*` option. Rebase, abandon, bookmark delete, workspace forget and op
restore take a confirmation token, and so does a git reset of any mode. Before
and after each run the gateway reads the operation id, and it reads
`conflicts()` after a rewrite. Both ids and any new conflicts go into the
journal entry. Undo runs `jj op restore` to the entry's before operation, and it
is refused when the operation log no longer ends at the entry's after
operation.

Reads of a colocated or jj repository pass `--ignore-working-copy`, so they
never snapshot. A write snapshots first with `jj status`, so the operation it
checks and the operation it records both include the current working copy.

Destructive operations take two requests. Discard of files or hunks, a hard
reset, a branch delete and a stash drop are the operations the matrix marks
destructive. The first request returns a preview: the exact argv that will run,
the revisions it touches, and a token. The token is single use, expires after
120 seconds, and is bound to the descriptor and the repository state (HEAD, the
branch and the index tree). If the repository moves in between, the token is
refused and the preview has to be asked for again. The browser shows the preview
in a sheet whose default button is Cancel.

Before a command runs, the gateway writes a journal entry marked pending. When
the command finishes, the same entry is marked succeeded or failed. The journal
keeps one JSON file per write, written through a temporary file and a rename.
Its default directory is `~/.local/state/lazyfag/journal`. Pass `--journal-dir`
or set `journalDir` in the config file to move it. The journal is the record
of what happened, so an unreadable entry is reported rather than skipped.

Undo is a journaled operation too. `POST /api/repos/<id>/undo` takes the last
entry that succeeded and applies its inverse from the starting state and any
backup the entry holds. It refuses when the repository has changed since the
entry was written, and when the journal cannot restore what was lost. The
clearest case is a discard that removed untracked files. The journal holds no
copy of those files, so the undo is refused and the refusal names the reason.

The write routes accept POST only. Each one checks that the Origin names the
loopback address the server binds, that the body is JSON, and that the
`X-CSRF-Token` header matches the token rendered into every page's `csrf-token`
meta element. The write client, `/assets/writes.js`, reads that token and sends
it with each request. After a write the route queues fresh figures for that
repository and then replies, so the dashboard follows the write without a
reload.

Measured on a 5,000-file, 2,000-commit git repository, through HTTP on
localhost, with one run each of five. A commit took a median of 40 ms (runs of
37 to 43 ms). Staging one hunk took a median of 25 ms, with runs of 12 to 47 ms.
The two slowest stage runs came first, while the process was still warming up.

## Preferences

`GET /preferences` renders the Preferences window, whose one setting is
Appearance: System, Light or Dark. The choice is a cookie named
`lazyfag-appearance`, and every page renders it on the root element as
`data-appearance`, so the first paint already has the right tokens. System,
the default and the cookie's absence, follows `prefers-color-scheme`.
`POST /api/preferences/appearance` stores a choice. It is a mutating route, so
it needs the CSRF token and the loopback origin like every other POST, and it
changes only the cookie.

## Cache

Ownership scans and monitoring figures are cached under `~/.cache/lazyfag`. A
file is named by the SHA-256 of its key, and stores the key again, so keys
cannot collide and a mismatched entry is ignored. A fingerprint (refs, jj
operation heads, working-copy checkout mtime) decides whether an entry is still
valid. The cache is an optimization: a miss, an unreadable entry or corrupt JSON
is recomputed, never trusted. The journal lives beside it in its own directory
and is not an optimization, so it is never silently skipped. `src/storage` is
the only directory that writes files outside repositories, and it holds the
cache and the journal.

## Testing

`test/fixtures` builds real git and jj repositories: a plain git repo with mixed
authors and a matching remote, a non-colocated jj repo, a colocated one, nested
repos, a linked worktree, a bare repo, and a plain directory.
`test/fixtures/monitoring.ts` builds a build-folder tree with known byte totals,
a nested build folder, and symbolic links that point back into the tree.
`test/fixtures/writes.ts` builds a git repository with a file long enough for
two hunks, and captures everything a write can change so a test can compare
the state before and after.

Integration tests run discovery and ownership against those fixtures, and the
monitor's cold, warm, stale and removal paths against the same repositories. The
write safety suite in `test/safety` runs the operations and refusals
against those repositories and checks the state on disk. The invariant tests
parse `src/` with the TypeScript compiler API and fail on forbidden imports or
APIs; a self-test plants violations to prove the checker catches them. The
server tests exercise the request handler directly, including Host, origin and
method rejection, the event stream and its client limit.

Headless browser tests (`bun run e2e`) open the dashboard, a repository
window and the help panel in both colour schemes, using Playwright's cached
Chromium. They also run the write flows in a git repository: stage a hunk,
commit, amend, discard behind a sheet, hard reset behind a sheet, and undo. Each
flow reads the repository with git afterwards, so the test checks the disk and
not the page. They run outside `verify`, because they need that browser binary.

## Planned next

The Files and History screens come next, from the approved
`docs/design/files-history.md`. After them, M6 adds remotes, fetch, explicit
rebase onto trunk, dry-run-first push and `gh` checks, M7 adds the remaining
history operations, conflicts, tags and worktree management, and M8 adds the
commit message and release notes composers and packaging.
