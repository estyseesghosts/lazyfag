/**
 * Read-only git reads for the staging and composer views: one file's raw patch
 * on one side of the index, and the message of HEAD for amend and reword.
 * Nothing here writes. The write path builds its patch arguments with the same
 * function, so a hunk id shown on screen is the id the gateway checks.
 */
import { type CommandOptions, type GitTarget, requireSuccess, runGitRead } from '../exec.ts';
import { parseRawFilePatch, type RawFilePatch } from '../hunks.ts';

/** Which side of the index a patch or a change list describes. */
export type IndexSide = 'unstaged' | 'staged';

/** Arguments of the git diff call that prints one file's raw patch on one side of the index. */
export function rawPatchArgs(side: IndexSide, path: string): string[] {
  const args = [
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--src-prefix=a/',
    '--dst-prefix=b/',
  ];
  if (side === 'staged') {
    args.push('--cached');
  }
  args.push('--', `:(literal)${path}`);
  return args;
}

/** Reads one file's raw patch on one side of the index, split into hunks with content ids. */
export async function readRawFilePatch(
  target: GitTarget,
  side: IndexSide,
  path: string,
  options: CommandOptions = {},
): Promise<RawFilePatch> {
  const result = requireSuccess(
    await runGitRead(target, rawPatchArgs(side, path), options),
    'git diff',
  );
  return parseRawFilePatch(result.stdout);
}

/**
 * Counts the hunks in a patch by their headers. Every hunk header starts with
 * "@@ -", so the count matches what git prints for the same diff.
 */
export function countPatchHunks(patch: string): number {
  return patch.split('\n').filter((line) => line.startsWith('@@ -')).length;
}

/**
 * The number of hunks staged across every file: the diff of the index against
 * HEAD. Counts headers only, so the patch text is not kept.
 */
export async function readStagedHunkCount(
  target: GitTarget,
  options: CommandOptions = {},
): Promise<number> {
  const result = requireSuccess(
    await runGitRead(
      target,
      ['diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=0'],
      options,
    ),
    'git diff --cached',
  );
  return countPatchHunks(result.stdout);
}

/** The full message of HEAD with trailing whitespace removed, or null when there is no commit. */
export async function readHeadMessage(
  target: GitTarget,
  options: CommandOptions = {},
): Promise<string | null> {
  const result = await runGitRead(target, ['log', '-1', '--format=%B', 'HEAD'], options);
  if (!result.ok) {
    return null;
  }
  return result.stdout.replace(/\s+$/, '');
}
