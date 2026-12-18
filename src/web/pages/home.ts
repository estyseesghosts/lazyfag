/**
 * The dashboard: one window with a title row, a filter field, a source list of
 * ownership filters and kinds, a table of repositories and a status line.
 * Layout follows docs/design/design.md section 4.1.
 */
import type { Ownership } from '../../domain/ownership.ts';
import type { Repo } from '../../domain/repo.ts';
import type { Appearance } from '../appearance.ts';
import type { RepoCells } from '../cells.ts';
import { formatSince } from '../format.ts';
import { html, type RawHtml, raw } from '../html.ts';
import { renderHelp } from './help.ts';
import { renderPage } from './shell.ts';

/**
 * One row of the dashboard. A related repository (a worktree, workspace or nested checkout) sits
 * one level under its parent, and the parent counts them. Related rows start collapsed.
 */
export interface RepoRow {
  readonly repo: Repo;
  readonly ownership: Ownership;
  readonly depth: number;
  /** The parent repository's id for a related row, or null for a parent. */
  readonly parentId: string | null;
  /** On a parent, how many related repositories it has, before any filter. Zero on a related row. */
  readonly childCount: number;
  readonly cells: RepoCells;
}

/** Filters chosen in the source list and the filter field. Unknown values are dropped by the parser. */
export interface DashboardFilter {
  /** An ownership verdict, or null for all. */
  readonly verdict: string | null;
  /** The VCS kind, or null for all. */
  readonly kind: 'git' | 'jj' | null;
  /** Case-insensitive text matched against the repository id. */
  readonly query: string;
}

/** Counts shown beside each source-list entry, over every repository. */
export interface SourceCounts {
  readonly all: number;
  readonly verdicts: Readonly<Record<string, number>>;
  readonly git: number;
  readonly jj: number;
}

/** Everything the dashboard renders. */
export interface HomeModel {
  readonly root: string;
  readonly rows: readonly RepoRow[];
  readonly counts: SourceCounts;
  readonly filter: DashboardFilter;
  readonly warnings: readonly string[];
  /** When the latest scan finished, in epoch milliseconds, or null before the first one. */
  readonly scannedAt: number | null;
  /** The request time, for relative times such as the scan age. */
  readonly nowMs: number;
}

/** Ownership verdicts in source-list order, with their labels. */
export const VERDICT_FILTERS: readonly { readonly verdict: string; readonly label: string }[] = [
  { verdict: 'mine', label: 'Mine' },
  { verdict: 'shared', label: 'Shared' },
  { verdict: 'not-mine', label: 'Not mine' },
  { verdict: 'unknown', label: 'Unknown' },
];

/** Address of a repository's window, which opens on its status view. */
export function repoHref(repoId: string): string {
  return `/repos/${encodeURIComponent(repoId)}/status`;
}

/** The dashboard address with one filter changed and the others kept. */
export function filterHref(filter: DashboardFilter, change: Partial<DashboardFilter>): string {
  const next = { ...filter, ...change };
  const params = new URLSearchParams();
  if (next.verdict !== null) {
    params.set('verdict', next.verdict);
  }
  if (next.kind !== null) {
    params.set('kind', next.kind);
  }
  if (next.query !== '') {
    params.set('q', next.query);
  }
  const text = params.toString();
  return text === '' ? '/' : `/?${text}`;
}

function verdictLabel(verdict: string): string {
  return VERDICT_FILTERS.find((item) => item.verdict === verdict)?.label ?? verdict;
}

function sourceRow(label: string, count: number, href: string, current: boolean): RawHtml {
  const classes = current ? 'source-row is-current' : 'source-row';
  return html`<li><a class="${classes}" href="${href}"${current ? html` aria-current="page"` : ''}><span>${label}</span><span class="trail">${count}</span></a></li>`;
}

function sourceList(model: HomeModel): RawHtml {
  const { counts, filter } = model;
  const verdictRows = [
    sourceRow('All', counts.all, filterHref(filter, { verdict: null }), filter.verdict === null),
    ...VERDICT_FILTERS.map((item) =>
      sourceRow(
        item.label,
        counts.verdicts[item.verdict] ?? 0,
        filterHref(filter, { verdict: item.verdict }),
        filter.verdict === item.verdict,
      ),
    ),
  ];
  return html`<nav class="source" aria-label="Filter repositories">
    <p class="source-heading is-first">Ownership</p>
    <ul class="source-list">${verdictRows}</ul>
    <p class="source-heading">Kind</p>
    <ul class="source-list">
      ${sourceRow('Git', counts.git, filterHref(filter, { kind: 'git' }), filter.kind === 'git')}
      ${sourceRow('Jujutsu', counts.jj, filterHref(filter, { kind: 'jj' }), filter.kind === 'jj')}
    </ul>
  </nav>`;
}

function kindBadges(repo: Repo): RawHtml {
  const badges: RawHtml[] = [];
  if (repo.jj !== null) {
    badges.push(html`<span class="badge">jj</span>`);
    if (repo.jj.colocated) {
      badges.push(html`<span class="badge">colocated</span>`);
    }
    if (!repo.jj.isMainWorkspace) {
      badges.push(html`<span class="badge">workspace</span>`);
    }
  } else {
    badges.push(html`<span class="badge">git</span>`);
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
  const counted = ownership.mineCommits + ownership.otherCommits;
  const counts =
    counted > 0 ? `${ownership.mineCommits} mine, ${ownership.otherCommits} other` : '';
  return html`<span class="verdict" title="${ownership.reasons.join('; ')}">${verdictLabel(ownership.verdict)}</span>
    <span class="evidence is-block">${counts}</span>`;
}

function remoteCell(repo: Repo): RawHtml {
  if (repo.remotes.length === 0) {
    return html`<span class="dim">local only</span>`;
  }
  const shown = repo.remotes
    .slice(0, 2)
    .map((remote) =>
      remote.owner !== null && remote.repo !== null
        ? html`<span class="evidence">${remote.owner}/${remote.repo}</span> `
        : html`<span class="evidence">${remote.displayUrl}</span> `,
    );
  const extra =
    repo.remotes.length > 2 ? html`<span class="dim">+${repo.remotes.length - 2}</span>` : '';
  return html`<div class="remote">${shown}${extra}</div>`;
}

/**
 * The control at the start of a parent's name: a disclosure triangle when it has related rows, and a
 * same-width gap when it has none, so the names line up. The triangle is a button that keys.js and
 * dashboard.js drive. Its state is kept in aria-expanded.
 */
function disclosureControl(row: RepoRow): RawHtml {
  if (row.childCount === 0) {
    return html`<span class="disclosure-gap" aria-hidden="true"></span>`;
  }
  return html`<button type="button" class="disclosure" data-disclosure="${row.repo.id}" aria-expanded="false" aria-label="Related repositories"></button>`;
}

/** The sort keys carried on a row element, for dashboard.js to order by. Missing keys are omitted. */
function sortAttributes(row: RepoRow): RawHtml {
  const { sort } = row.cells;
  return html` data-sort-repository="${sort.repository}"${sort.remote === null ? '' : html` data-sort-remote="${sort.remote}"`}${sort.ownership === null ? '' : html` data-sort-ownership="${sort.ownership}"`}${sort.size === null ? '' : html` data-sort-size="${sort.size}"`}${sort.build === null ? '' : html` data-sort-build="${sort.build}"`}${sort.activity === null ? '' : html` data-sort-activity="${sort.activity}"`}`;
}

function repoRow(row: RepoRow, hidden: boolean): RawHtml {
  const path = row.repo.worktreePath ?? row.repo.gitDir;
  const lead =
    row.depth > 0
      ? html`<span class="indent" aria-hidden="true">└ </span>`
      : disclosureControl(row);
  const count =
    row.childCount > 0 ? html`<span class="child-count">${row.childCount} related</span>` : '';
  const parent = row.parentId === null ? '' : html` data-parent="${row.parentId}"`;
  return html`<tr data-repo="${row.repo.id}"${parent}${sortAttributes(row)}${hidden ? raw(' hidden') : ''}>
    <td class="repo-cell is-primary">
      <div class="repo-name">${lead}<a data-list-item href="${repoHref(row.repo.id)}" title="${row.repo.id}">${row.repo.id}</a> ${kindBadges(row.repo)}${count}</div>
      <div class="path" title="${path}">${path}</div>
    </td>
    <td class="is-wrap">${remoteCell(row.repo)}</td>
    <td class="is-wrap">${ownershipCell(row.ownership)}</td>
    <td class="is-num" data-cell="size">${row.cells.size}</td>
    <td data-cell="build">${row.cells.build}</td>
    <td data-cell="activity">${row.cells.activity}</td>
  </tr>`;
}

/** The toolbar: the monitor actions, then the name filter at the right. The actions post to /api/monitor. */
function toolbar(model: HomeModel): RawHtml {
  return html`<div class="toolbar" role="toolbar" aria-label="Repositories">
    <button type="button" class="tool" data-monitor="rescan">Rescan</button>
    <button type="button" class="tool" data-monitor="measure">Measure sizes</button>
    <button type="button" class="tool" data-monitor="build-dirs">Build dirs</button>
    <span class="tool-sep" aria-hidden="true"></span>
    <span class="spacer"></span>
    <a class="tool" href="/preferences">Preferences</a>
    ${filterField(model.filter)}
  </div>`;
}

function filterField(filter: DashboardFilter): RawHtml {
  return html`<form class="filter-form" method="get" action="/" role="search">
    <label class="filter-field">
      <span class="visually-hidden">Filter by name</span>
      <input id="filter" class="field" type="search" name="q" value="${filter.query}" placeholder="Filter by name" autocomplete="off">
    </label>
    ${filter.verdict === null ? html`` : html`<input type="hidden" name="verdict" value="${filter.verdict}">`}
    ${filter.kind === null ? html`` : html`<input type="hidden" name="kind" value="${filter.kind}">`}
  </form>`;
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

/**
 * A sortable column header. The button cycles descending, ascending, then
 * back to the default (activity, most recent first) on the third click;
 * dashboard.js owns the cycle. Activity starts marked descending.
 */
function sortHeader(key: string, label: string, numeric: boolean, current: boolean): RawHtml {
  const cls = numeric ? ' class="is-num"' : '';
  const sorted = current ? html` aria-sort="descending"` : '';
  const arrow = current ? '▼' : '';
  return html`<th scope="col"${raw(cls)} data-sort-key="${key}"${sorted}><button type="button" class="sort-btn" data-sort="${key}">${label} <span class="sort-arrow" aria-hidden="true">${arrow}</span></button></th>`;
}

function table(model: HomeModel): RawHtml {
  if (model.rows.length === 0) {
    return html`<p class="empty">No repositories match. <a href="/">Show all</a>.</p>`;
  }
  // A related row is hidden only while its parent is listed; a related row whose parent a filter removed shows alone.
  const parents = new Set(model.rows.filter((row) => row.depth === 0).map((row) => row.repo.id));
  return html`<table class="table">
    <thead>
      <tr>
        ${sortHeader('repository', 'Repository', false, false)}
        ${sortHeader('remote', 'Remote', false, false)}
        ${sortHeader('ownership', 'Ownership', false, false)}
        ${sortHeader('size', 'Size', true, false)}
        ${sortHeader('build', 'Build dirs', false, false)}
        ${sortHeader('activity', 'Activity', false, true)}
      </tr>
    </thead>
    <tbody>${model.rows.map((row) => repoRow(row, row.parentId !== null && parents.has(row.parentId)))}</tbody>
  </table>`;
}

function statusLine(model: HomeModel): RawHtml {
  const unknown = model.counts.verdicts.unknown ?? 0;
  const noun = model.counts.all === 1 ? 'repository' : 'repositories';
  const scan =
    model.scannedAt === null
      ? 'not scanned yet'
      : `scanned ${formatSince(model.scannedAt, model.nowMs)}`;
  return html`<footer class="status" data-repo-total="${model.counts.all}">
    <span class="seg">${unknown === 0 ? 'no unknown owner' : `${unknown} unknown owner`}</span>
    <span class="seg">${model.counts.all} ${noun}</span>
    <span class="seg">root <span class="mono">${model.root}</span></span>
    <span class="seg seg-right" data-scan-status>${scan}</span>
  </footer>`;
}

/** Renders the dashboard inside the shared page shell. Pure: all data comes from the model. */
export function renderHome(model: HomeModel, csrfToken: string, appearance: Appearance): RawHtml {
  return renderPage(
    { title: 'Repositories', csrfToken, scripts: ['keys', 'dashboard'], appearance },
    html`<main class="win is-key">
    <header class="frame">
      <div class="title-row"><span>Repositories</span><span class="app">&nbsp;&mdash; lazyfag</span></div>
      ${toolbar(model)}
    </header>
    <div class="body">
      ${sourceList(model)}
      <div class="pane">
        ${warningsSection(model.warnings)}
        ${table(model)}
      </div>
    </div>
    ${statusLine(model)}
  </main>
  ${renderHelp(['dashboard'], null)}`,
  );
}
