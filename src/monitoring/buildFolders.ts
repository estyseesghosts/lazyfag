/**
 * Finds build folders under a root, the walk half of Get-BuildFolderSize.ps1.
 * A folder that classifies as build output is recorded and never searched
 * further, so nested build trees are counted once, inside their parent.
 */
import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { classifyBuildFolder, isBuildNameCandidate } from '../domain/buildFolder.ts';

/** Directory names that are never searched, matching the script. */
const EXCLUDED_DIRECTORIES: ReadonlySet<string> = new Set(['.git', '.jj', '.hg', '.svn']);

/** A folder the classifier accepted as build output. */
export interface BuildFolderCandidate {
  readonly path: string;
  readonly name: string;
  readonly kind: string;
}

/** Result of one search. */
export interface BuildFolderSearch {
  readonly candidates: readonly BuildFolderCandidate[];
  readonly errorCount: number;
  readonly skippedLinkCount: number;
}

/** Search limits. */
export interface BuildFolderSearchOptions {
  /** Deepest folder to consider below root; 0 means no limit. */
  readonly maxDepth: number;
  readonly includeWeakInSourceDirectory: boolean;
}

interface Frame {
  readonly path: string;
  readonly depth: number;
}

async function listDirectory(path: string): Promise<Dirent[] | null> {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return null;
  }
}

async function listNames(path: string): Promise<string[]> {
  const entries = await listDirectory(path);
  return entries === null ? [] : entries.map((entry) => entry.name);
}

/** Classifies one directory, listing its own children only when its name needs it. */
async function classifyAt(
  path: string,
  parentPath: string,
  parentEntries: readonly string[],
  options: BuildFolderSearchOptions,
): Promise<string | null> {
  const name = basename(path);
  const parentName = basename(parentPath);
  if (!isBuildNameCandidate(name, parentName, options.includeWeakInSourceDirectory)) {
    return null;
  }
  return classifyBuildFolder({
    name,
    parentName,
    ownEntries: await listNames(path),
    parentEntries,
    includeWeakInSourceDirectory: options.includeWeakInSourceDirectory,
  });
}

/**
 * Searches root for build folders. Symbolic links are counted and never
 * followed. Throws when the signal aborts, so a cancelled search returns no
 * partial list.
 */
export async function findBuildFolders(
  root: string,
  options: BuildFolderSearchOptions,
  signal: AbortSignal,
): Promise<BuildFolderSearch> {
  const candidates: BuildFolderCandidate[] = [];
  let errorCount = 0;
  let skippedLinkCount = 0;

  const rootKind = await classifyAt(root, dirname(root), await listNames(dirname(root)), options);
  if (rootKind !== null) {
    return {
      candidates: [{ path: root, name: basename(root), kind: rootKind }],
      errorCount,
      skippedLinkCount,
    };
  }

  const pending: Frame[] = [{ path: root, depth: 0 }];
  for (let frame = pending.pop(); frame !== undefined; frame = pending.pop()) {
    if (signal.aborted) {
      throw new Error(`build folder search of ${root} was cancelled`);
    }
    if (options.maxDepth > 0 && frame.depth >= options.maxDepth) {
      continue;
    }
    const children = await listDirectory(frame.path);
    if (children === null) {
      errorCount += 1;
      continue;
    }
    // The children of this folder are classified against its own listing.
    const siblingNames = children.map((entry) => entry.name);
    for (const child of children) {
      if (child.isSymbolicLink()) {
        skippedLinkCount += 1;
        continue;
      }
      if (!child.isDirectory() || EXCLUDED_DIRECTORIES.has(child.name)) {
        continue;
      }
      const childPath = join(frame.path, child.name);
      const kind = await classifyAt(childPath, frame.path, siblingNames, options);
      if (kind !== null) {
        candidates.push({ path: childPath, name: child.name, kind });
      } else {
        pending.push({ path: childPath, depth: frame.depth + 1 });
      }
    }
  }
  return { candidates, errorCount, skippedLinkCount };
}

/**
 * Drops every candidate that sits inside another candidate, so a build tree is
 * counted once, inside its outermost folder. The walk already stops at a build
 * folder, so this only guards the sums against a listing that nests them.
 * Input order is kept.
 */
export function withoutNested(candidates: readonly BuildFolderCandidate[]): BuildFolderCandidate[] {
  const kept: string[] = [];
  const byDepth = [...candidates].sort((a, b) => a.path.length - b.path.length);
  for (const candidate of byDepth) {
    if (!kept.some((parent) => candidate.path.startsWith(`${parent}${sep}`))) {
      kept.push(candidate.path);
    }
  }
  const keptPaths = new Set(kept);
  return candidates.filter((candidate) => keptPaths.has(candidate.path));
}
