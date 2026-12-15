/** Read-only jj queries used by discovery and ownership. */
import type { CommitEmailScan } from '../commitEmails.ts';
import { runJjRead } from '../exec.ts';
import type { RawRemote } from '../remote.ts';

const EMAIL_TEMPLATE = 'if(empty, "", author.email() ++ "\\t" ++ committer.email() ++ "\\n")';

/** Lists the git remotes known to a jj workspace. */
export async function readJjRemotes(workspacePath: string): Promise<RawRemote[]> {
  const result = await runJjRead(workspacePath, ['git', 'remote', 'list']);
  if (!result.ok) {
    return [];
  }
  const remotes: RawRemote[] = [];
  for (const line of result.stdout.split('\n')) {
    const trimmed = line.trim();
    const separator = trimmed.indexOf(' ');
    if (separator < 0) {
      continue;
    }
    const url = trimmed.slice(separator + 1).trim();
    if (url !== '') {
      remotes.push({ name: trimmed.slice(0, separator), url });
    }
  }
  return remotes;
}

/** Scans up to limit commits across all visible revsets, collecting emails. */
export async function readJjCommitEmails(
  workspacePath: string,
  limit: number,
): Promise<CommitEmailScan> {
  const result = await runJjRead(workspacePath, [
    'log',
    '--no-graph',
    '-r',
    'all()',
    '--limit',
    String(limit + 1),
    '-T',
    EMAIL_TEMPLATE,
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
