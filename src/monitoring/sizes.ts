/**
 * Disk-use measurement. Walks never follow symbolic links, count each path
 * once, and report unreadable entries instead of failing the whole walk.
 */
import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { RepoSizes } from '../domain/monitoring.ts';
import type { Repo } from '../domain/repo.ts';

/**
 * A file with more than one hard link, identified by device and inode. Its bytes
 * are on disk once, however many paths reach it.
 */
export interface SharedFile {
  readonly id: string;
  readonly bytes: number;
}

/** Totals for one directory tree. */
export interface TreeMeasure {
  /** Bytes on disk for the tree: each inode counts once inside the tree. */
  readonly bytes: number;
  readonly files: number;
  readonly errorCount: number;
  readonly skippedLinkCount: number;
  /** Newest file mtime in epoch milliseconds; null when the tree holds no files. */
  readonly latestMtimeMs: number | null;
  /** Distinct multi-link inodes in the tree, so sibling trees can avoid counting them twice. */
  readonly sharedFiles: readonly SharedFile[];
}

/** Metadata directories that belong to the repository, not to its working tree. */
const METADATA_ENTRIES: ReadonlySet<string> = new Set(['.git', '.jj']);

interface Accumulator {
  bytes: number;
  files: number;
  errorCount: number;
  skippedLinkCount: number;
  latestMtimeMs: number | null;
  readonly sharedFiles: SharedFile[];
  readonly sharedIds: Set<string>;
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
    accumulator.files += 1;
    if (info.nlink > 1) {
      const id = `${info.dev}:${info.ino}`;
      if (!accumulator.sharedIds.has(id)) {
        accumulator.sharedIds.add(id);
        accumulator.sharedFiles.push({ id, bytes: info.size });
        accumulator.bytes += info.size;
      }
    } else {
      accumulator.bytes += info.size;
    }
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
    sharedFiles: [],
    sharedIds: new Set(),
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
  return {
    bytes: accumulator.bytes,
    files: accumulator.files,
    errorCount: accumulator.errorCount,
    skippedLinkCount: accumulator.skippedLinkCount,
    latestMtimeMs: accumulator.latestMtimeMs,
    sharedFiles: accumulator.sharedFiles,
  };
}

/**
 * Bytes each tree adds when the trees are summed the way du sums them: an
 * inode reached from several trees is counted in the first tree that holds it.
 * Input and output are in the same order, so the first tree in a list owns the
 * shared bytes. Summing the raw bytes instead double-counts hard links.
 */
export function bytesNotCountedBefore(trees: readonly TreeMeasure[]): number[] {
  const seen = new Set<string>();
  return trees.map((tree) => {
    let bytes = tree.bytes;
    for (const shared of tree.sharedFiles) {
      if (seen.has(shared.id)) {
        bytes -= shared.bytes;
      } else {
        seen.add(shared.id);
      }
    }
    return bytes;
  });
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
