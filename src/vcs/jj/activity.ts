/** Read-only jj queries behind repository activity. */
import { type CommandOptions, requireSuccess, runJjRead } from '../exec.ts';
import type { GitAuthorCommit, GitAuthorScan } from '../git/activity.ts';

/** Commit count cap for activity counts; beyond it a count is a lower bound. */
const COUNT_LIMIT = 10_000;

/** Output template: author email, a tab, author time as epoch seconds. */
const AUTHOR_TEMPLATE = 'author.email() ++ "\\t" ++ author.timestamp().format("%s") ++ "\\n"';

/** Email addresses that may be embedded in a quoted revset pattern. */
const SAFE_PATTERN_TEXT = /^[^"\\\s]+$/;

/**
 * Builds the revset that selects commits by one of my author emails. Exact
 * matches for each configured address, plus any GitHub noreply address, which
 * the caller then filters by login. Returns null when there is nothing to match.
 */
export function buildAuthorRevset(
  emails: readonly string[],
  hasGithubLogins: boolean,
): string | null {
  const parts: string[] = [];
  for (const email of emails) {
    if (!SAFE_PATTERN_TEXT.test(email)) {
      throw new Error(`identity email cannot be used in a revset: ${email}`);
    }
    parts.push(`author_email(exact:"${email}")`);
  }
  if (hasGithubLogins) {
    parts.push('author_email(glob:"*@users.noreply.github.com")');
  }
  if (parts.length === 0) {
    return null;
  }
  return `all() & (${parts.join(' | ')})`;
}

/** Parses the author template output into commits. */
export function parseJjAuthorLog(text: string): GitAuthorCommit[] {
  const commits: GitAuthorCommit[] = [];
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) {
      continue;
    }
    const authorUnix = Number(line.slice(tab + 1));
    if (Number.isInteger(authorUnix)) {
      commits.push({ email: line.slice(0, tab), authorUnix });
    }
  }
  return commits;
}

/** Scans up to limit commits matching the author revset. */
export async function readJjAuthorCommits(
  workspacePath: string,
  revset: string | null,
  limit: number,
  options: CommandOptions = {},
): Promise<GitAuthorScan> {
  if (revset === null) {
    return { commits: [], truncated: false };
  }
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      ['log', '--no-graph', '-r', revset, '--limit', String(limit + 1), '-T', AUTHOR_TEMPLATE],
      options,
    ),
    `jj log in ${workspacePath}`,
  );
  const commits = parseJjAuthorLog(result.stdout);
  return { commits: commits.slice(0, limit), truncated: commits.length > limit };
}

/** Counts the lines of a jj command that prints one item per line. */
async function countLines(
  workspacePath: string,
  args: readonly string[],
  description: string,
  options: CommandOptions,
): Promise<number> {
  const result = requireSuccess(await runJjRead(workspacePath, args, options), description);
  return result.stdout.split('\n').filter((line) => line.trim() !== '').length;
}

/** Changed files in the working-copy commit, as of the last recorded snapshot. */
export function readJjChangedEntries(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<number> {
  return countLines(
    workspacePath,
    ['diff', '-r', '@', '--summary'],
    `jj diff in ${workspacePath}`,
    options,
  );
}

/** Commits that carry conflicts, anywhere in the visible history. */
export function readJjConflictCount(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<number> {
  return countLines(
    workspacePath,
    [
      'log',
      '--no-graph',
      '-r',
      'conflicts()',
      '--limit',
      String(COUNT_LIMIT),
      '-T',
      'commit_id ++ "\\n"',
    ],
    `jj conflicts in ${workspacePath}`,
    options,
  );
}

/**
 * Commits ahead of and behind trunk. Returns nulls unless trunk is a remote
 * bookmark: without one, trunk() falls back to the root commit and the
 * counts would be meaningless.
 */
export async function readJjTrunkDistance(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<{ ahead: number | null; behind: number | null }> {
  const remoteTrunk = await countLines(
    workspacePath,
    ['log', '--no-graph', '-r', 'trunk() & remote_bookmarks()', '--limit', '1', '-T', 'commit_id'],
    `jj trunk in ${workspacePath}`,
    options,
  );
  if (remoteTrunk === 0) {
    return { ahead: null, behind: null };
  }
  const ahead = await countLines(
    workspacePath,
    [
      'log',
      '--no-graph',
      '-r',
      '(trunk()..@) ~ empty()',
      '--limit',
      String(COUNT_LIMIT),
      '-T',
      'commit_id ++ "\\n"',
    ],
    `jj ahead count in ${workspacePath}`,
    options,
  );
  const behind = await countLines(
    workspacePath,
    [
      'log',
      '--no-graph',
      '-r',
      '@..trunk()',
      '--limit',
      String(COUNT_LIMIT),
      '-T',
      'commit_id ++ "\\n"',
    ],
    `jj behind count in ${workspacePath}`,
    options,
  );
  return { ahead, behind };
}
