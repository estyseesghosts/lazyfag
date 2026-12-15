/** Linked worktrees of a git repository, from `git worktree list --porcelain`. */
import { type CommandOptions, type GitTarget, requireSuccess, runGitRead } from '../exec.ts';

/** One worktree as git lists it. */
export interface GitWorktreeEntry {
  /** Absolute path of the worktree. */
  readonly path: string;
  /** Short branch name, or null when detached or bare. */
  readonly branch: string | null;
  readonly locked: boolean;
  /** True when git would prune this worktree because its directory is gone. */
  readonly prunable: boolean;
}

/** Parses `git worktree list --porcelain` blocks separated by blank lines. */
export function parseGitWorktreeList(text: string): GitWorktreeEntry[] {
  const entries: GitWorktreeEntry[] = [];
  for (const block of text.split('\n\n')) {
    const lines = block.split('\n').filter((line) => line !== '');
    const pathLine = lines.find((line) => line.startsWith('worktree '));
    if (pathLine === undefined) {
      continue;
    }
    const branchLine = lines.find((line) => line.startsWith('branch '));
    const branchRef = branchLine?.slice('branch '.length) ?? '';
    entries.push({
      path: pathLine.slice('worktree '.length),
      branch: branchRef.startsWith('refs/heads/') ? branchRef.slice('refs/heads/'.length) : null,
      locked: lines.some((line) => line === 'locked' || line.startsWith('locked ')),
      prunable: lines.some((line) => line === 'prunable' || line.startsWith('prunable ')),
    });
  }
  return entries;
}

/** Lists the worktrees of the repository that owns target. */
export async function readGitWorktrees(
  target: GitTarget,
  options: CommandOptions = {},
): Promise<GitWorktreeEntry[]> {
  const result = requireSuccess(
    await runGitRead(target, ['worktree', 'list', '--porcelain'], options),
    `git worktree list in ${target.gitDir}`,
  );
  return parseGitWorktreeList(result.stdout);
}
