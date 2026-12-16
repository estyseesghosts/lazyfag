/**
 * Which writes a repository can take. Pure: the server, the gateways and the pages all ask it.
 *
 * Colocation policy: in a colocated repository jj is the only writer. Git writes are refused and
 * jj operations are offered. Reads never snapshot (they pass --ignore-working-copy); every jj write
 * snapshots the working copy first, so no edit is lost behind an operation.
 */
import type { Repo } from './repo.ts';

/** Why a repository cannot take jj writes. Null when it is a jj workspace. */
export function jjWriteRefusalReason(repo: Repo): string | null {
  if (repo.jj === null) {
    return 'This is not a jj repository, so jj operations do not apply.';
  }
  return null;
}

/**
 * Why a repository cannot take git writes. Null when git writes may run. In a
 * colocated repository jj is the only writer, so git writes are refused and
 * the jj operations are offered instead. A plain jj repository takes no git writes either.
 */
export function writeRefusalReason(repo: Repo): string | null {
  if (repo.jj !== null) {
    return repo.jj.colocated
      ? 'This is a colocated git and jj repository. jj is the only writer here, so use the jj operations.'
      : 'This is a jj repository. Git writes are not offered; use the jj operations.';
  }
  if (repo.isBare || repo.worktreePath === null) {
    return 'Bare repositories are read-only.';
  }
  return null;
}
