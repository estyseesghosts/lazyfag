/** Whether a repository can take git writes in this milestone. Pure: the server, the gateway and the pages all ask it. */
import type { Repo } from './repo.ts';

/** Why a repository cannot take git writes at all. Null when it can. */
export function writeRefusalReason(repo: Repo): string | null {
  if (repo.jj !== null) {
    return repo.jj.colocated
      ? 'This is a colocated git and jj repository. jj is the only writer here, and jj writes arrive in M5.'
      : 'This is a jj repository. Writes to jj repositories arrive in M5.';
  }
  if (repo.isBare || repo.worktreePath === null) {
    return 'Bare repositories are read-only.';
  }
  return null;
}
