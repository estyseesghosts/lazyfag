/** Workspaces of a jj repository, from `jj workspace list`. */
import { type CommandOptions, requireSuccess, runJjRead } from '../exec.ts';

/** One workspace: its name, and whether it is the one the command ran in. */
export interface JjWorkspace {
  readonly name: string;
  readonly current: boolean;
}

/**
 * Parses `jj workspace list` lines such as `name (current): path change commit description`. The
 * `(current)` marker is the workspace the command ran in. Paths are discovery's business, so they are dropped.
 */
export function parseJjWorkspaces(text: string): JjWorkspace[] {
  const workspaces: JjWorkspace[] = [];
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    const head = line.slice(0, colon).trim();
    const current = head.endsWith(' (current)');
    workspaces.push({ name: head.replace(/ \(current\)$/, '').trim(), current });
  }
  return workspaces;
}

/** The workspace names only, in the order `jj workspace list` prints them. */
export function parseJjWorkspaceNames(text: string): string[] {
  return parseJjWorkspaces(text).map((workspace) => workspace.name);
}

/** Lists the workspaces of the jj repository that workspacePath belongs to. */
export async function readJjWorkspaces(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<JjWorkspace[]> {
  const result = requireSuccess(
    await runJjRead(workspacePath, ['workspace', 'list'], options),
    `jj workspace list in ${workspacePath}`,
  );
  return parseJjWorkspaces(result.stdout);
}
