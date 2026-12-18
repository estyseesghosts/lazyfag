/**
 * Text for the dashboard's Size, Build dirs and Activity columns. The server
 * formats every value, so the browser only sets textContent. A missing figure
 * reads "not scanned", so an empty cell never looks like zero.
 */
import type { BuildFolderRecord, RepoActivity, RepoSizes } from '../domain/monitoring.ts';
import type { Ownership } from '../domain/ownership.ts';
import type { Repo } from '../domain/repo.ts';
import { formatAge, formatBytes } from './format.ts';

/** The text shown while a figure has not been measured yet. */
export const NOT_SCANNED = 'not scanned';

/**
 * Sort keys for one repository row, one per dashboard column. Ownership is
 * my share of the counted commits, between 0 and 1. A missing figure (no
 * remote, nothing scanned yet, no commit of mine) is null and sorts last in
 * either direction, so the unknown never masquerades as the smallest.
 */
export interface RepoSortKeys {
  readonly repository: string;
  readonly remote: string | null;
  readonly ownership: number | null;
  readonly size: number | null;
  readonly build: number | null;
  readonly activity: number | null;
}

/** Cell text for one repository row, with the keys its columns sort by. */
export interface RepoCells {
  readonly repoId: string;
  readonly size: string;
  readonly build: string;
  readonly activity: string;
  readonly sort: RepoSortKeys;
}

/** The sort keys for one row, from the same figures the cell text is formatted from. */
export function sortKeysFor(
  repo: Repo,
  ownership: Ownership,
  sizes: RepoSizes | null,
  activity: RepoActivity | null,
  folders: readonly BuildFolderRecord[],
  searched: boolean,
): RepoSortKeys {
  const counted = ownership.mineCommits + ownership.otherCommits;
  const remotes = repo.remotes
    .map((remote) =>
      remote.owner !== null && remote.repo !== null
        ? `${remote.owner}/${remote.repo}`
        : remote.displayUrl,
    )
    .join(' ')
    .toLowerCase();
  return {
    repository: repo.id.toLowerCase(),
    remote: remotes === '' ? null : remotes,
    ownership: counted > 0 ? ownership.mineCommits / counted : null,
    size:
      sizes === null
        ? null
        : (sizes.worktreeBytes ?? 0) + (sizes.gitBytes ?? 0) + (sizes.jjBytes ?? 0),
    build: searched ? folders.reduce((sum, folder) => sum + folder.sizeBytes, 0) : null,
    activity: activity?.lastMineCommitUnix ?? null,
  };
}

/**
 * Total bytes on disk for a repository. A lower bound when any entry could
 * not be read, which the text says in words.
 */
export function sizeText(sizes: RepoSizes | null): string {
  if (sizes === null) {
    return NOT_SCANNED;
  }
  const total = (sizes.worktreeBytes ?? 0) + (sizes.gitBytes ?? 0) + (sizes.jjBytes ?? 0);
  return sizes.errorCount > 0 ? `at least ${formatBytes(total)}` : formatBytes(total);
}

/**
 * Number and total size of the build folders inside a repository. Before the
 * first search completes, the column says so instead of showing none.
 */
export function buildText(folders: readonly BuildFolderRecord[], searched: boolean): string {
  if (!searched) {
    return NOT_SCANNED;
  }
  if (folders.length === 0) {
    return 'none';
  }
  const bytes = folders.reduce((sum, folder) => sum + folder.sizeBytes, 0);
  const count = folders.length === 1 ? '1 folder' : `${folders.length} folders`;
  return `${count}, ${formatBytes(bytes)}`;
}

/**
 * Working-copy state and the age of my last commit. Changed entries and
 * conflicts are counted, and "clean" is said only when nothing is pending.
 */
export function activityText(activity: RepoActivity | null, nowMs: number): string {
  if (activity === null) {
    return NOT_SCANNED;
  }
  const parts: string[] = [];
  if (activity.conflicts > 0) {
    parts.push(`${activity.conflicts} conflicted`);
  }
  if (activity.operation !== null) {
    parts.push(`${activity.operation} in progress`);
  }
  if (activity.changedEntries > 0) {
    parts.push(`${activity.changedEntries} changed`);
  }
  if (parts.length === 0) {
    parts.push('clean');
  }
  if (activity.lastMineCommitUnix !== null) {
    parts.push(`yours ${formatAge(activity.lastMineCommitUnix, nowMs)}`);
  }
  return parts.join(' · ');
}

/**
 * Assigns each build folder to the deepest repository that contains it, so a
 * folder inside a nested repository is counted once, in that repository only.
 */
export function buildFoldersByRepo(
  repos: readonly Repo[],
  folders: readonly BuildFolderRecord[],
): Map<string, BuildFolderRecord[]> {
  const byRepo = new Map<string, BuildFolderRecord[]>();
  for (const folder of folders) {
    let owner: Repo | null = null;
    for (const repo of repos) {
      const root = repo.worktreePath ?? repo.gitDir;
      const inside = folder.path === root || folder.path.startsWith(`${root}/`);
      if (inside && (owner === null || root.length > (owner.worktreePath ?? owner.gitDir).length)) {
        owner = repo;
      }
    }
    if (owner !== null) {
      const list = byRepo.get(owner.id) ?? [];
      list.push(folder);
      byRepo.set(owner.id, list);
    }
  }
  return byRepo;
}
