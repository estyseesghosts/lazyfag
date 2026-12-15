/** Repository activity: my last commit, dirty state, ahead/behind, and any paused operation. */
import type { Identity } from '../domain/identity.ts';
import type { RepoActivity } from '../domain/monitoring.ts';
import type { Repo } from '../domain/repo.ts';
import { isMineEmail } from '../ownership/rules.ts';
import { readGitAuthorCommits, readGitOperation, readGitStatus } from '../vcs/git/activity.ts';
import {
  buildAuthorRevset,
  readJjAuthorCommits,
  readJjChangedEntries,
  readJjConflictCount,
  readJjTrunkDistance,
} from '../vcs/jj/activity.ts';

/** Commits scanned for my most recent authorship before the answer is marked truncated. */
export const ACTIVITY_SCAN_LIMIT = 5000;

/** Latest author time among commits that are mine, or null when none qualify. */
function latestMine(
  identity: Identity,
  commits: readonly { readonly email: string; readonly authorUnix: number }[],
): number | null {
  let latest: number | null = null;
  for (const commit of commits) {
    if (isMineEmail(identity, commit.email) && (latest === null || commit.authorUnix > latest)) {
      latest = commit.authorUnix;
    }
  }
  return latest;
}

/** Reads a git repository's activity. Bare repositories have no working tree to inspect. */
async function readGitActivity(
  repo: Repo,
  identity: Identity,
  signal: AbortSignal,
): Promise<RepoActivity> {
  const target = { gitDir: repo.gitDir, worktreePath: repo.worktreePath };
  const scan = await readGitAuthorCommits(target, ACTIVITY_SCAN_LIMIT, { signal });
  const status = repo.worktreePath === null ? null : await readGitStatus(target, { signal });
  const operation = await readGitOperation(repo.gitDir);
  return {
    lastMineCommitUnix: latestMine(identity, scan.commits),
    lastMineScanTruncated: scan.truncated,
    changedEntries: status?.changedEntries ?? 0,
    conflicts: status?.conflictedEntries ?? 0,
    ahead: status?.ahead ?? null,
    behind: status?.behind ?? null,
    operation,
  };
}

/** Reads a jj workspace's activity. Dirty state is as of the last recorded snapshot. */
async function readJjActivity(
  repo: Repo,
  identity: Identity,
  signal: AbortSignal,
): Promise<RepoActivity> {
  const workspacePath = repo.jj?.workspacePath ?? repo.worktreePath ?? repo.gitDir;
  const revset = buildAuthorRevset(identity.emails, identity.githubLogins.length > 0);
  const scan = await readJjAuthorCommits(workspacePath, revset, ACTIVITY_SCAN_LIMIT, { signal });
  const changedEntries = await readJjChangedEntries(workspacePath, { signal });
  const conflicts = await readJjConflictCount(workspacePath, { signal });
  const distance = await readJjTrunkDistance(workspacePath, { signal });
  return {
    lastMineCommitUnix: latestMine(identity, scan.commits),
    lastMineScanTruncated: scan.truncated,
    changedEntries,
    conflicts,
    ahead: distance.ahead,
    behind: distance.behind,
    operation: conflicts > 0 ? 'conflicts' : null,
  };
}

/**
 * Measures one repository's activity. Every read is cancellable through the
 * signal, and a failed read throws rather than reporting an empty answer.
 */
export function readRepoActivity(
  repo: Repo,
  identity: Identity,
  signal: AbortSignal,
): Promise<RepoActivity> {
  return repo.jj === null
    ? readGitActivity(repo, identity, signal)
    : readJjActivity(repo, identity, signal);
}
