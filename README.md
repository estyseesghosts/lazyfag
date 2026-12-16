# lazyfag

A local dashboard and manager for every git and jj repository under one directory.
It scans a root (default `~/workdir`), groups related repositories, shows their
state, and tells you which work is yours.

Status: read-only dashboard and repository windows (M3). The dashboard shows
size, build folders and activity per repository, pushed live. Each repository
opens in a window with status, log, diff, refs, worktrees and, for jj, the
operation log. Nothing in the UI changes a repository. Repository management
(staging, commits, bookmarks, push) is the next milestone, and the write gateway
does not exist yet, so nothing under `src/` can modify a repository.

Press `?` in any screen to list its keys. [docs/keybindings.md](docs/keybindings.md)
has the full table.

## Requirements

- Bun >= 1.4
- git >= 2.44
- jj >= 0.48, only for jj repositories
- Linux

## Run

```sh
bun install
bun run start --root ~/workdir --port 7777
```

Open <http://127.0.0.1:7777/>. The server binds `127.0.0.1` only.

Options:

```text
--root <dir>            directory to scan (default ~/workdir)
--port <n>              HTTP port on 127.0.0.1 (default 7777)
--depth <n>             maximum scan depth (default 6)
--cache-dir <dir>       cache directory (default ~/.cache/lazyfag)
--me <email>            commit email that counts as mine (repeatable)
--github-owner <login>  GitHub login that counts as mine (repeatable)
--config <file>         JSON config file (default ~/.config/lazyfag/config.json)
--help, -h              show this help
```

## Configuration

The config file accepts `root`, `port`, `maxDepth`, `cacheDir`, `me` (array)
and `githubOwner` (array). Command-line flags win over the file, and the file
wins over defaults.

Ownership defaults are `jules@foxtails.me` and GitHub login `estyseesghosts`.
A commit is yours when its author or committer email matches exactly, or is a
GitHub noreply address for one of your logins. A repository is yours when a
remote owner matches, and otherwise judged by its commit authors.

## Quality

```sh
bun run verify
```

That runs, in order: strict `tsc --noEmit`, Biome formatting and linting,
type-aware ESLint, and the full test suite. The test suite includes static
invariant checks over `src/`: layer boundaries, a single process gateway, a
single filesystem writer, and a single future network module. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

TypeScript is pinned to 6.x because typescript-eslint does not support
TypeScript 7 yet. The tsconfig is written for the strictest compiler settings
available in that line.

Browser smoke tests run separately, because they need Playwright's cached
Chromium:

```sh
bun run e2e
```

They open the dashboard, a repository window and the help panel headless, in
both colour schemes. The browser is never shown.

## License

lazyfag is licensed under the GNU Affero General Public License v3.0 only (see `LICENSE.md`). The vendored Geist fonts under `src/web/public/fonts` stay under the SIL Open Font License 1.1 (see `src/web/public/fonts/OFL.txt`).
