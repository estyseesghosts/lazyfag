/** Read-only git queries behind repository activity: status, recent authors, operations, worktrees. */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { type CommandOptions, type GitTarget, requireSuccess, runGitRead } from '../exec.ts';

/** Working-tree and branch state from `git status --porcelain=v2 --branch`. */
export interface GitStatusSummary {
  /** Commits this branch has that its upstream lacks; null without an upstream. */
  readonly ahead: number | null;
  /** Commits the upstream has that this branch lacks; null without an upstream. */
  readonly behind: number | null;
  /** Changed, renamed and untracked entries. */
  readonly changedEntries: number;
  /** Unmerged entries. */
  readonly conflictedEntries: number;
}

/** One commit's author email and author time, from a bounded log scan. */
export interface GitAuthorCommit {
  readonly email: string;
  /** Author time in seconds since the epoch. */
  readonly authorUnix: number;
}

/** Commits read by a bounded scan. */
export interface GitAuthorScan {
  readonly commits: readonly GitAuthorCommit[];
  /** True when the scan stopped at its limit before history ended. */
  readonly truncated: boolean;
}

/** Parses `git status --porcelain=v2 --branch` output. */
export function parseGitStatus(text: string): GitStatusSummary {
  let ahead: number | null = null;
  let behind: number | null = null;
  let changedEntries = 0;
  let conflictedEntries = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
      if (match !== null) {
        ahead = Number(match[1]);
        behind = Number(match[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ') || line.startsWith('? ')) {
      changedEntries += 1;
    } else if (line.startsWith('u ')) {
      conflictedEntries += 1;
    }
  }
  return { ahead, behind, changedEntries, conflictedEntries };
}

/** Reads branch and working-tree state without taking any repository lock. */
export async function readGitStatus(
  target: GitTarget,
  options: CommandOptions = {},
): Promise<GitStatusSummary> {
  const result = requireSuccess(
    await runGitRead(target, ['status', '--porcelain=v2', '--branch'], options),
    `git status in ${target.gitDir}`,
  );
  return parseGitStatus(result.stdout);
}

/** Parses `%ae<TAB>%at` lines into commits, dropping malformed lines. */
export function parseGitAuthorLog(text: string): GitAuthorCommit[] {
  const commits: GitAuthorCommit[] = [];
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) {
      continue;
    }
    const authorUnix = Number(line.slice(tab + 1));
    if (!Number.isInteger(authorUnix)) {
      continue;
    }
    commits.push({ email: line.slice(0, tab), authorUnix });
  }
  return commits;
}

/** Scans up to limit commits from every ref, collecting author email and time. */
export async function readGitAuthorCommits(
  target: GitTarget,
  limit: number,
  options: CommandOptions = {},
): Promise<GitAuthorScan> {
  const result = requireSuccess(
    await runGitRead(
      target,
      ['log', '--all', '--max-count', String(limit + 1), '--format=%ae%x09%at'],
      options,
    ),
    `git log in ${target.gitDir}`,
  );
  const commits = parseGitAuthorLog(result.stdout);
  return { commits: commits.slice(0, limit), truncated: commits.length > limit };
}

/** Operation markers in a git directory, checked in the order a user would notice them. */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Names the operation git has paused, if any, by its state files. Each
 * worktree has its own git directory, so this reports that worktree's state.
 */
export async function readGitOperation(gitDir: string): Promise<string | null> {
  if (await exists(join(gitDir, 'rebase-merge'))) {
    return 'rebase';
  }
  if (await exists(join(gitDir, 'rebase-apply'))) {
    return (await exists(join(gitDir, 'rebase-apply', 'applying'))) ? 'am' : 'rebase';
  }
  if (await exists(join(gitDir, 'MERGE_HEAD'))) {
    return 'merge';
  }
  if (await exists(join(gitDir, 'CHERRY_PICK_HEAD'))) {
    return 'cherry-pick';
  }
  if (await exists(join(gitDir, 'REVERT_HEAD'))) {
    return 'revert';
  }
  if (await exists(join(gitDir, 'BISECT_LOG'))) {
    return 'bisect';
  }
  return null;
}
