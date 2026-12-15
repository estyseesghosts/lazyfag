/** Worktrees (git) and workspaces (jj) of one repository, as monitoring figures. */
import type { WorktreeInfo } from '../domain/monitoring.ts';
import type { Repo } from '../domain/repo.ts';
import { readGitWorktrees } from '../vcs/git/worktrees.ts';
import { readJjWorkspaceNames } from '../vcs/jj/workspaces.ts';

/** Lists the worktrees or workspaces that belong to the repository's VCS store. */
export async function readRepoWorktrees(repo: Repo, signal: AbortSignal): Promise<WorktreeInfo[]> {
  if (repo.jj === null) {
    const entries = await readGitWorktrees(
      { gitDir: repo.gitDir, worktreePath: repo.worktreePath },
      { signal },
    );
    return entries.map((entry) => ({
      label: entry.branch ?? '(detached)',
      path: entry.path,
      locked: entry.locked,
      prunable: entry.prunable,
    }));
  }
  const names = await readJjWorkspaceNames(repo.jj.workspacePath, { signal });
  return names.map((name) => ({ label: name, path: null, locked: false, prunable: false }));
}
