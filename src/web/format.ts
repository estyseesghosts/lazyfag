/** Plain-text rendering of monitoring figures, shared by the dashboard and the event stream. */
import type { RepoFigures } from '../domain/monitoring.ts';

const BINARY_UNITS: readonly string[] = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
const BINARY_BASE = 1024;
const MILLIS_PER_DAY = 86_400_000;

/** Bytes in binary units, one decimal under 10 of a unit and whole numbers above. */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= BINARY_BASE && unit < BINARY_UNITS.length - 1) {
    value /= BINARY_BASE;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${BINARY_UNITS[unit] ?? 'B'}`;
}

/** Age of an epoch-seconds timestamp, in whole days and months, relative to now. */
export function formatAge(unixSeconds: number, nowMs: number): string {
  const days = Math.floor((nowMs - unixSeconds * 1000) / MILLIS_PER_DAY);
  if (days <= 0) {
    return 'today';
  }
  if (days === 1) {
    return 'yesterday';
  }
  if (days < 60) {
    return `${days} days ago`;
  }
  if (days < 730) {
    return `${Math.floor(days / 30)} months ago`;
  }
  return `${Math.floor(days / 365)} years ago`;
}

/**
 * One line summarizing a repository's figures. Missing figures are named as
 * not measured yet, so an empty cell never looks like a zero.
 */
export function figureSummary(figures: RepoFigures, nowMs: number): string {
  const parts: string[] = [];
  const { activity, sizes, worktrees } = figures;
  if (sizes !== null) {
    if (sizes.worktreeBytes !== null) {
      parts.push(`worktree ${formatBytes(sizes.worktreeBytes)}`);
    }
    if (sizes.gitBytes !== null) {
      parts.push(`git ${formatBytes(sizes.gitBytes)}`);
    }
    if (sizes.jjBytes !== null) {
      parts.push(`jj ${formatBytes(sizes.jjBytes)}`);
    }
  }
  if (activity !== null) {
    parts.push(
      activity.lastMineCommitUnix === null
        ? 'no commits by you'
        : `last yours ${formatAge(activity.lastMineCommitUnix, nowMs)}`,
    );
    if (activity.changedEntries > 0) {
      parts.push(`${activity.changedEntries} changed`);
    }
    if (activity.conflicts > 0) {
      parts.push(`${activity.conflicts} conflicted`);
    }
    if (activity.ahead !== null && activity.behind !== null) {
      parts.push(`ahead ${activity.ahead}, behind ${activity.behind}`);
    }
    if (activity.operation !== null) {
      parts.push(`${activity.operation} in progress`);
    }
  }
  if (worktrees !== null && worktrees.length > 1) {
    parts.push(`${worktrees.length} worktrees`);
  }
  if (parts.length === 0) {
    parts.push('not measured yet');
  }
  if (figures.updating) {
    parts.push('updating');
  }
  return parts.join(' · ');
}
