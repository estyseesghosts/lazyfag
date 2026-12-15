# lazyfag

A local dashboard and manager for every git and jj repository under one directory.
It scans a root (default `~/workdir`), groups related repositories, shows their
state, and tells you which work is yours.

Status: read-only dashboard with live figures (M2): sizes, activity and build
folders are computed in the background and pushed to the page. Repository
management (staging, commits, bookmarks, push) is the next milestone. The write
gateway does not exist yet, so nothing under `src/` can modify a repository.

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
