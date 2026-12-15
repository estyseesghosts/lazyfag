/** The repository dashboard page. */
import type { Ownership } from '../../domain/ownership.ts';
import type { Repo } from '../../domain/repo.ts';
import { html, type RawHtml } from '../html.ts';

/** One row of the dashboard, with indentation for related repositories. */
export interface RepoRow {
  readonly repo: Repo;
  readonly ownership: Ownership;
  readonly depth: number;
  /** Plain-text figures summary, already formatted by the server. */
  readonly figures: string;
}

/** Everything the dashboard renders. */
export interface HomeModel {
  readonly root: string;
  readonly rows: readonly RepoRow[];
  readonly warnings: readonly string[];
}

const VERDICT_LABELS: Readonly<Record<string, string>> = {
  mine: 'mine',
  shared: 'shared',
  'not-mine': 'not mine',
  unknown: 'unknown',
};

function kindBadges(repo: Repo): RawHtml {
  const badges: RawHtml[] = [];
  if (repo.jj !== null) {
    badges.push(html`<span class="badge badge-vcs">jj</span>`);
    if (repo.jj.colocated) {
      badges.push(html`<span class="badge">colocated</span>`);
    }
    if (!repo.jj.isMainWorkspace) {
      badges.push(html`<span class="badge">workspace</span>`);
    }
  } else {
    badges.push(html`<span class="badge badge-vcs">git</span>`);
  }
  if (repo.kind === 'bare') {
    badges.push(html`<span class="badge">bare</span>`);
  }
  if (repo.kind === 'worktree') {
    badges.push(html`<span class="badge">worktree</span>`);
  }
  if (repo.kind === 'submodule') {
    badges.push(html`<span class="badge">submodule</span>`);
  }
  return html`${badges}`;
}

function ownershipCell(ownership: Ownership): RawHtml {
  const label = VERDICT_LABELS[ownership.verdict] ?? ownership.verdict;
  const counted = ownership.mineCommits + ownership.otherCommits;
  const counts =
    counted > 0 ? `${ownership.mineCommits} mine / ${ownership.otherCommits} other` : '';
  return html`<span class="pill pill-${ownership.verdict}" title="${ownership.reasons.join('; ')}">${label}</span>
    <span class="muted counts">${counts}</span>`;
}

function remoteCell(repo: Repo): RawHtml {
  if (repo.remotes.length === 0) {
    return html`<span class="muted">local only</span>`;
  }
  const shown = repo.remotes
    .slice(0, 2)
    .map((remote) =>
      remote.owner !== null && remote.repo !== null
        ? html`<span class="remote">${remote.owner}/${remote.repo}</span>`
        : html`<span class="remote">${remote.displayUrl}</span>`,
    );
  const extra =
    repo.remotes.length > 2 ? html`<span class="muted">+${repo.remotes.length - 2}</span>` : '';
  return html`${shown} ${extra}`;
}

function repoRow(row: RepoRow): RawHtml {
  const path = row.repo.worktreePath ?? row.repo.gitDir;
  const indent = row.depth > 0 ? html`<span class="indent" aria-hidden="true">└ </span>` : '';
  return html`<tr>
    <td class="repo-cell">
      <div class="repo-name">${indent}<span>${row.repo.id}</span> ${kindBadges(row.repo)}</div>
      <div class="mono muted path">${path}</div>
      <div class="muted" data-figures="${row.repo.id}">${row.figures}</div>
    </td>
    <td>${remoteCell(row.repo)}</td>
    <td>${ownershipCell(row.ownership)}</td>
  </tr>`;
}

function warningsSection(warnings: readonly string[]): RawHtml {
  if (warnings.length === 0) {
    return html``;
  }
  return html`<section class="warnings">
    <h2>Warnings</h2>
    <ul>${warnings.map((warning) => html`<li>${warning}</li>`)}</ul>
  </section>`;
}

/** Renders the dashboard. Pure: all data comes from the model. */
export function renderHome(model: HomeModel): RawHtml {
  const body =
    model.rows.length === 0
      ? html`<p class="empty">No repositories found under <span class="mono">${model.root}</span>.</p>`
      : html`<table class="repos">
        <thead>
          <tr><th>Repository</th><th>Remote</th><th>Ownership</th></tr>
        </thead>
        <tbody>${model.rows.map((row) => repoRow(row))}</tbody>
      </table>`;
  return html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>lazyfag</title>
  <link rel="stylesheet" href="/assets/app.css">
</head>
<body>
  <header class="top">
    <h1>lazyfag</h1>
    <p class="muted">${model.rows.length} repositories in <span class="mono">${model.root}</span></p>
  </header>
  <main>
    ${warningsSection(model.warnings)}
    ${body}
  </main>
  <script src="/assets/dashboard.js" defer></script>
</body>
</html>`;
}
