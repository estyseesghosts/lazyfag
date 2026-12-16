/** Builds the dashboard model from the query string and the current state. */
import type { Ownership } from '../domain/ownership.ts';
import type { Repo } from '../domain/repo.ts';
import {
  type DashboardFilter,
  type HomeModel,
  type RepoRow,
  type SourceCounts,
  VERDICT_FILTERS,
} from '../web/pages/home.ts';
import { allRepoCells } from './cells.ts';
import type { AppState } from './state.ts';
import { currentOwnership } from './state.ts';

/** Longest name filter accepted from the query string. */
const MAX_QUERY_LENGTH = 200;

/** Reads the dashboard filters from a URL. Unknown or malformed values are ignored, never echoed as HTML. */
export function parseDashboardFilter(url: URL): DashboardFilter {
  const verdict = url.searchParams.get('verdict');
  const kind = url.searchParams.get('kind');
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  return {
    verdict: VERDICT_FILTERS.some((item) => item.verdict === verdict) ? verdict : null,
    kind: kind === 'git' || kind === 'jj' ? kind : null,
    query,
  };
}

function matches(repo: Repo, ownership: Ownership, filter: DashboardFilter): boolean {
  if (filter.verdict !== null && ownership.verdict !== filter.verdict) {
    return false;
  }
  if (filter.kind === 'jj' && repo.jj === null) {
    return false;
  }
  if (filter.kind === 'git' && repo.jj !== null) {
    return false;
  }
  return filter.query === '' || repo.id.toLowerCase().includes(filter.query.toLowerCase());
}

function countsFor(rows: readonly RepoRow[]): SourceCounts {
  const verdicts: Record<string, number> = {};
  let jj = 0;
  for (const row of rows) {
    verdicts[row.ownership.verdict] = (verdicts[row.ownership.verdict] ?? 0) + 1;
    if (row.repo.jj !== null) {
      jj += 1;
    }
  }
  return { all: rows.length, verdicts, git: rows.length - jj, jj };
}

/** The dashboard for one request: every repository, counted, then filtered for display. */
export function dashboardModel(state: AppState, filter: DashboardFilter, nowMs: number): HomeModel {
  const cellsById = new Map(allRepoCells(state, nowMs).map((cells) => [cells.repoId, cells]));
  const everyRow: RepoRow[] = [];
  const addRow = (repo: Repo, depth: number, parentId: string | null, childCount: number): void => {
    const cells = cellsById.get(repo.id);
    if (cells === undefined) {
      return;
    }
    everyRow.push({
      repo,
      ownership: currentOwnership(state, repo),
      depth,
      parentId,
      childCount,
      cells,
    });
  };
  for (const group of state.monitor.groupList()) {
    addRow(group.root, 0, null, group.children.length);
    for (const child of group.children) {
      addRow(child, 1, group.root.id, 0);
    }
  }
  const rows = everyRow.filter((row) => matches(row.repo, row.ownership, filter));
  return {
    root: state.config.root,
    rows,
    counts: countsFor(everyRow),
    filter,
    warnings: state.warnings,
    scannedAt: state.monitor.lastScanAt(),
    nowMs,
  };
}
