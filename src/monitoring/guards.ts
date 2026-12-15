/**
 * Runtime checks for values read back from the cache. A value that fails a
 * check is a cache miss: it is recomputed, never trusted.
 */
import type {
  BuildFolderRecord,
  RepoActivity,
  RepoSizes,
  WorktreeInfo,
} from '../domain/monitoring.ts';
import type { TreeMeasure } from './sizes.ts';

type Fields = Readonly<Record<string, unknown>>;

/** A value stored with the fingerprint and time it was computed at. */
export interface CachedRecord<T> {
  readonly fingerprint: string;
  readonly computedAt: number;
  readonly value: T;
}

/** The build-folder result of one search, stored as a whole. */
export interface BuildSnapshot {
  readonly records: readonly BuildFolderRecord[];
  readonly searchErrors: number;
  readonly skippedLinks: number;
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null;
}

function isNumberOrNull(value: unknown): boolean {
  return value === null || typeof value === 'number';
}

function isStringOrNull(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

/** Activity from a cache file. */
export function isRepoActivity(value: unknown): value is RepoActivity {
  return (
    isFields(value) &&
    isNumberOrNull(value.lastMineCommitUnix) &&
    typeof value.lastMineScanTruncated === 'boolean' &&
    typeof value.changedEntries === 'number' &&
    typeof value.conflicts === 'number' &&
    isNumberOrNull(value.ahead) &&
    isNumberOrNull(value.behind) &&
    isStringOrNull(value.operation)
  );
}

/** Sizes from a cache file. */
export function isRepoSizes(value: unknown): value is RepoSizes {
  return (
    isFields(value) &&
    isNumberOrNull(value.worktreeBytes) &&
    typeof value.worktreeFiles === 'number' &&
    isNumberOrNull(value.gitBytes) &&
    isNumberOrNull(value.jjBytes) &&
    typeof value.errorCount === 'number' &&
    typeof value.skippedLinkCount === 'number'
  );
}

/** Worktree list from a cache file. */
export function isWorktreeList(value: unknown): value is readonly WorktreeInfo[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        isFields(item) &&
        typeof item.label === 'string' &&
        isStringOrNull(item.path) &&
        typeof item.locked === 'boolean' &&
        typeof item.prunable === 'boolean',
    )
  );
}

/** Tree totals from a cache file. */
export function isTreeMeasure(value: unknown): value is TreeMeasure {
  return (
    isFields(value) &&
    typeof value.bytes === 'number' &&
    typeof value.files === 'number' &&
    typeof value.errorCount === 'number' &&
    typeof value.skippedLinkCount === 'number' &&
    isNumberOrNull(value.latestMtimeMs) &&
    Array.isArray(value.sharedFiles) &&
    value.sharedFiles.every(
      (file: unknown) =>
        isFields(file) && typeof file.id === 'string' && typeof file.bytes === 'number',
    )
  );
}

function isBuildRecord(value: unknown): value is BuildFolderRecord {
  return (
    isFields(value) &&
    typeof value.path === 'string' &&
    typeof value.name === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.sizeBytes === 'number' &&
    typeof value.fileCount === 'number' &&
    isNumberOrNull(value.latestMtimeMs) &&
    typeof value.errorCount === 'number' &&
    typeof value.skippedLinkCount === 'number'
  );
}

/** Build-folder snapshot from a cache file. */
export function isBuildSnapshot(value: unknown): value is BuildSnapshot {
  return (
    isFields(value) &&
    Array.isArray(value.records) &&
    value.records.every((record: unknown) => isBuildRecord(record)) &&
    typeof value.searchErrors === 'number' &&
    typeof value.skippedLinks === 'number'
  );
}

/** Wraps a payload check in the fingerprint and timestamp envelope. */
export function cachedRecord<T>(
  isPayload: (value: unknown) => value is T,
): (value: unknown) => value is CachedRecord<T> {
  return (value): value is CachedRecord<T> =>
    isFields(value) &&
    typeof value.fingerprint === 'string' &&
    typeof value.computedAt === 'number' &&
    isPayload(value.value);
}
