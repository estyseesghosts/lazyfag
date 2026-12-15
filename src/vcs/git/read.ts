/** Read-only git queries used by discovery and ownership. */
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { CommitEmailScan } from '../commitEmails.ts';
import { type GitTarget, runGitRead } from '../exec.ts';
import type { RawRemote } from '../remote.ts';

/** Directories that describe one git repository on disk. */
export interface ResolvedGitDirs {
  readonly gitDir: string;
  readonly commonDir: string;
  readonly isBare: boolean;
}

/**
 * Resolves the git dir, common dir and bareness of a directory through
 * rev-parse. Returns undefined when the directory is not a git repository.
 */
export async function resolveGitDirs(
  dir: string,
  gitDirHint?: string,
  worktreePath: string | null = dir,
): Promise<ResolvedGitDirs | undefined> {
  const dotGit = join(dir, '.git');
  let gitDir = gitDirHint ?? dotGit;
  try {
    const entry = await stat(dotGit);
    if (entry.isFile()) {
      const content = await readFile(dotGit, 'utf8');
      const match = /^gitdir:\s*(.+)$/m.exec(content);
      const named = match?.[1]?.trim();
      if (named !== undefined && named !== '') {
        gitDir = isAbsolute(named) ? named : resolve(dir, named);
      }
    }
  } catch {
    // No .git entry: rev-parse below decides whether this is a bare repo.
  }
  const target: GitTarget = { gitDir, worktreePath };
  const result = await runGitRead(target, [
    'rev-parse',
    '--absolute-git-dir',
    '--git-common-dir',
    '--is-bare-repository',
  ]);
  if (!result.ok) {
    return undefined;
  }
  const lines = result.stdout.trim().split('\n');
  const absoluteGitDir = lines[0] ?? '';
  const commonDirRaw = lines[1] ?? '';
  const isBare = (lines[2] ?? '') === 'true';
  if (absoluteGitDir === '') {
    return undefined;
  }
  const commonDir =
    commonDirRaw === ''
      ? absoluteGitDir
      : isAbsolute(commonDirRaw)
        ? commonDirRaw
        : resolve(isBare ? absoluteGitDir : dir, commonDirRaw);
  return { gitDir: absoluteGitDir, commonDir, isBare };
}

/** Lists the configured remotes of a repository. */
export async function readGitRemotes(target: GitTarget): Promise<RawRemote[]> {
  const result = await runGitRead(target, ['config', '--get-regexp', '^remote\\..*\\.url$']);
  if (!result.ok) {
    return [];
  }
  const remotes: RawRemote[] = [];
  for (const line of result.stdout.split('\n')) {
    const separator = line.indexOf(' ');
    if (separator < 0) {
      continue;
    }
    const key = line.slice(0, separator);
    const url = line.slice(separator + 1).trim();
    const match = /^remote\.(.+)\.url$/.exec(key);
    const name = match?.[1];
    if (name !== undefined && url !== '') {
      remotes.push({ name, url });
    }
  }
  return remotes;
}

/** Scans up to limit commits from all refs, collecting author and committer emails. */
export async function readGitCommitEmails(
  target: GitTarget,
  limit: number,
): Promise<CommitEmailScan> {
  const result = await runGitRead(target, [
    'log',
    '--all',
    '--max-count',
    String(limit + 1),
    '--format=%ae%x09%ce',
  ]);
  if (!result.ok) {
    return { pairs: [], truncated: false };
  }
  const lines = result.stdout.split('\n').filter((line) => line !== '');
  const truncated = lines.length > limit;
  const pairs = [];
  for (const line of lines.slice(0, limit)) {
    const tab = line.indexOf('\t');
    if (tab < 0) {
      continue;
    }
    pairs.push({ author: line.slice(0, tab), committer: line.slice(tab + 1) });
  }
  return { pairs, truncated };
}
