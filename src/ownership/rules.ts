/** Ownership rules: who counts as me, in a commit or in a remote. */
import { join } from 'node:path';
import { fingerprintPaths } from '../discovery/fingerprint.ts';
import type { Identity } from '../domain/identity.ts';
import type { Ownership, OwnershipSignals, OwnershipVerdict } from '../domain/ownership.ts';
import type { Repo } from '../domain/repo.ts';
import type { JsonCache } from '../storage/cache.ts';
import type { CommitEmailScan } from '../vcs/commitEmails.ts';
import { readGitCommitEmails } from '../vcs/git/read.ts';
import { readJjCommitEmails } from '../vcs/jj/read.ts';

/** Commits examined per repository before ownership is marked truncated. */
export const OWNERSHIP_COMMIT_LIMIT = 5000;

interface OwnershipCacheRecord {
  readonly fingerprint: string;
  readonly ownership: Ownership;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * True when the email is mine: an exact match against a configured email, or
 * a GitHub noreply address for one of my logins.
 */
export function isMineEmail(identity: Identity, email: string): boolean {
  const normalized = normalizeEmail(email);
  if (identity.emails.some((mine) => normalizeEmail(mine) === normalized)) {
    return true;
  }
  const noreply = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/.exec(normalized);
  const login = noreply?.[1];
  return login !== undefined && identity.githubLogins.some((mine) => mine.toLowerCase() === login);
}

function matchesLogin(identity: Identity, owner: string): boolean {
  return identity.githubLogins.some((login) => login.toLowerCase() === owner.toLowerCase());
}

/**
 * Turns raw signals into a verdict.
 *
 * A repository whose remote belongs to me is mine. A repository with someone
 * else's remote where I have commits is shared. A local-only repository with
 * only my commits is mine. No positive signal means not mine, and a truncated
 * history with no positive signal means unknown rather than a false negative.
 */
export function classifyOwnership(identity: Identity, signals: OwnershipSignals): Ownership {
  const matchedOwner = signals.remoteOwners.find((owner) => matchesLogin(identity, owner));
  const hasRemote = signals.remoteOwners.length > 0;
  const hasCommits = signals.mineCommits + signals.otherCommits > 0;
  let verdict: OwnershipVerdict;
  if (matchedOwner !== undefined) {
    verdict = 'mine';
  } else if (!hasRemote && signals.mineCommits > 0 && signals.otherCommits === 0) {
    verdict = 'mine';
  } else if (signals.mineCommits > 0) {
    verdict = 'shared';
  } else if (hasCommits || hasRemote) {
    verdict = 'not-mine';
  } else {
    verdict = 'unknown';
  }
  if (signals.truncated && signals.mineCommits === 0 && verdict !== 'mine') {
    verdict = 'unknown';
  }
  const reasons: string[] = [];
  if (matchedOwner !== undefined) {
    reasons.push(`remote owner matches your GitHub login (${matchedOwner})`);
  } else if (hasRemote) {
    reasons.push(`remote owner is not you (${signals.remoteOwners.join(', ')})`);
  } else {
    reasons.push('no remote configured');
  }
  if (signals.mineCommits > 0) {
    reasons.push(`${signals.mineCommits} commit(s) by you`);
  }
  if (signals.otherCommits > 0) {
    reasons.push(`${signals.otherCommits} commit(s) by others`);
  }
  if (!hasCommits) {
    reasons.push('no commits found');
  }
  if (signals.truncated) {
    reasons.push(`history capped at ${OWNERSHIP_COMMIT_LIMIT} commits`);
  }
  return {
    verdict,
    mineCommits: signals.mineCommits,
    otherCommits: signals.otherCommits,
    remoteOwners: signals.remoteOwners,
    truncated: signals.truncated,
    reasons,
  };
}

function isOwnershipCacheRecord(value: unknown): value is OwnershipCacheRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('fingerprint' in value) || typeof value.fingerprint !== 'string') {
    return false;
  }
  if (!('ownership' in value)) {
    return false;
  }
  const ownership = value.ownership;
  if (typeof ownership !== 'object' || ownership === null) {
    return false;
  }
  if (!('verdict' in ownership)) {
    return false;
  }
  const verdict = ownership.verdict;
  if (
    verdict !== 'mine' &&
    verdict !== 'shared' &&
    verdict !== 'not-mine' &&
    verdict !== 'unknown'
  ) {
    return false;
  }
  if (!('mineCommits' in ownership) || typeof ownership.mineCommits !== 'number') {
    return false;
  }
  if (!('otherCommits' in ownership) || typeof ownership.otherCommits !== 'number') {
    return false;
  }
  if (!('truncated' in ownership) || typeof ownership.truncated !== 'boolean') {
    return false;
  }
  if (!('remoteOwners' in ownership) || !Array.isArray(ownership.remoteOwners)) {
    return false;
  }
  const remoteOwners: unknown[] = ownership.remoteOwners;
  if (!remoteOwners.every((item) => typeof item === 'string')) {
    return false;
  }
  if (!('reasons' in ownership) || !Array.isArray(ownership.reasons)) {
    return false;
  }
  const reasons: unknown[] = ownership.reasons;
  return reasons.every((item) => typeof item === 'string');
}

function fingerprintParts(repo: Repo): string[] {
  const parts = [
    join(repo.gitDir, 'HEAD'),
    join(repo.gitDir, 'packed-refs'),
    join(repo.gitDir, 'refs'),
  ];
  if (repo.jj !== null) {
    parts.push(
      join(repo.jj.repoDir, 'op_heads', 'heads'),
      join(repo.jj.workspacePath, '.jj', 'working_copy', 'checkout'),
    );
  }
  return parts;
}

function countEmails(identity: Identity, scan: CommitEmailScan): { mine: number; other: number } {
  let mine = 0;
  let other = 0;
  for (const pair of scan.pairs) {
    if (isMineEmail(identity, pair.author) || isMineEmail(identity, pair.committer)) {
      mine += 1;
    } else {
      other += 1;
    }
  }
  return { mine, other };
}

/**
 * Computes ownership for one repository, reusing a cached result when the
 * repository's refs and jj operation state are unchanged.
 */
export async function loadOwnership(
  repo: Repo,
  identity: Identity,
  cache: JsonCache | null,
): Promise<Ownership> {
  const fingerprint = await fingerprintPaths(fingerprintParts(repo));
  const cacheKey = `ownership/${repo.id}`;
  if (cache !== null) {
    const record = await cache.get(cacheKey, isOwnershipCacheRecord);
    if (record !== undefined && record.fingerprint === fingerprint) {
      return record.ownership;
    }
  }
  const scan =
    repo.jj === null
      ? await readGitCommitEmails(
          { gitDir: repo.gitDir, worktreePath: repo.worktreePath },
          OWNERSHIP_COMMIT_LIMIT,
        )
      : await readJjCommitEmails(repo.jj.workspacePath, OWNERSHIP_COMMIT_LIMIT);
  const { mine, other } = countEmails(identity, scan);
  const remoteOwners = repo.remotes
    .map((remote) => remote.owner)
    .filter((owner): owner is string => owner !== null);
  const ownership = classifyOwnership(identity, {
    remoteOwners,
    mineCommits: mine,
    otherCommits: other,
    truncated: scan.truncated,
  });
  if (cache !== null) {
    await cache.set(cacheKey, { fingerprint, ownership });
  }
  return ownership;
}
