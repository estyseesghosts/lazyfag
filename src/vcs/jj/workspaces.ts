/** Workspace names of a jj repository, from `jj workspace list`. */
import { type CommandOptions, requireSuccess, runJjRead } from '../exec.ts';

/**
 * Parses `jj workspace list` lines such as `name (current): path change commit description`.
 * Only the names are kept; the paths are discovery's business.
 */
export function parseJjWorkspaceNames(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    names.push(
      line
        .slice(0, colon)
        .replace(/ \(current\)$/, '')
        .trim(),
    );
  }
  return names;
}

/** Lists the workspace names of the jj repository that workspacePath belongs to. */
export async function readJjWorkspaceNames(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<string[]> {
  const result = requireSuccess(
    await runJjRead(workspacePath, ['workspace', 'list'], options),
    `jj workspace list in ${workspacePath}`,
  );
  return parseJjWorkspaceNames(result.stdout);
}
