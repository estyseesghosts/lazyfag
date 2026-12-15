/**
 * Disk-use measurement. Walks never follow symbolic links, count each path
 * once, and report unreadable entries instead of failing the whole walk.
 */
import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { RepoSizes } from '../domain/monitoring.ts';
import type { Repo } from '../domain/repo.ts';

/** Totals for one directory tree. */
export interface TreeMeasure {
  readonly bytes: number;
  readonly files: number;
  readonly errorCount: number;
  readonly skippedLinkCount: number;
  /** Newest file mtime in epoch milliseconds; null when the tree holds no files. */
  readonly latestMtimeMs: number | null;
}

/** Metadata directories that belong to the repository, not to its working tree. */
const METADATA_ENTRIES: ReadonlySet<string> = new Set(['.git', '.jj']);

interface Accumulator {
  bytes: number;
  files: number;
  errorCount: number;
  skippedLinkCount: number;
  latestMtimeMs: number | null;
}

async function statFiles(
  directory: string,
  names: readonly string[],
  accumulator: Accumulator,
): Promise<void> {
  const results = await Promise.all(
    names.map(async (name) => {
      try {
        return await lstat(join(directory, name));
      } catch {
        return null;
      }
    }),
  );
  for (const info of results) {
    if (info === null) {
      accumulator.errorCount += 1;
      continue;
    }
    accumulator.bytes += info.size;
    accumulator.files += 1;
    if (accumulator.latestMtimeMs === null || info.mtimeMs > accumulator.latestMtimeMs) {
      accumulator.latestMtimeMs = info.mtimeMs;
    }
  }
}

/**
 * Sums file sizes under root. Symbolic links are counted as skipped and never
 * followed. skipTopLevel names are ignored only directly under root. Throws
 * when the signal aborts, so a cancelled walk never reports a partial total.
 */
export async function measureTree(
  root: string,
  signal: AbortSignal,
  skipTopLevel: ReadonlySet<string> = new Set(),
): Promise<TreeMeasure> {
  const accumulator: Accumulator = {
    bytes: 0,
    files: 0,
    errorCount: 0,
    skippedLinkCount: 0,
    latestMtimeMs: null,
  };
  const pending: string[] = [root];
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    if (signal.aborted) {
      throw new Error(`size walk of ${root} was cancelled`);
    }
    let entries: Dirent[];
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      accumulator.errorCount += 1;
      continue;
    }
    const isTop = directory === root;
    const files: string[] = [];
    for (const entry of entries) {
      if (isTop && skipTopLevel.has(entry.name)) {
        continue;
      }
      if (entry.isSymbolicLink()) {
        accumulator.skippedLinkCount += 1;
      } else if (entry.isDirectory()) {
        pending.push(join(directory, entry.name));
      } else if (entry.isFile()) {
        files.push(entry.name);
      }
    }
    await statFiles(directory, files, accumulator);
  }
  return { ...accumulator };
}

/**
 * Measures a repository's working tree, git directory and jj directory.
 * Each part is measured once; a non-colocated jj store is not counted in the
 * git figure because it sits inside the jj directory.
 */
export async function readRepoSizes(repo: Repo, signal: AbortSignal): Promise<RepoSizes> {
  const worktree =
    repo.worktreePath === null
      ? null
      : await measureTree(repo.worktreePath, signal, METADATA_ENTRIES);
  const gitInsideWorkspace = repo.jj === null || repo.jj.colocated;
  const git = gitInsideWorkspace ? await measureTree(repo.gitDir, signal) : null;
  const jj =
    repo.jj === null ? null : await measureTree(join(repo.jj.workspacePath, '.jj'), signal);
  return {
    worktreeBytes: worktree?.bytes ?? null,
    worktreeFiles: worktree?.files ?? 0,
    gitBytes: git?.bytes ?? null,
    jjBytes: jj?.bytes ?? null,
    errorCount: (worktree?.errorCount ?? 0) + (git?.errorCount ?? 0) + (jj?.errorCount ?? 0),
    skippedLinkCount:
      (worktree?.skippedLinkCount ?? 0) +
      (git?.skippedLinkCount ?? 0) +
      (jj?.skippedLinkCount ?? 0),
  };
}
