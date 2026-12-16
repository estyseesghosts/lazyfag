/**
 * Two jj repositories for the jj write-safety suite: one plain (non-colocated)
 * and one colocated with git. Each has three described changes, a `main`
 * bookmark on the middle one, and an empty working copy on top.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Directory of the plain jj repository under the fixture root. */
export const JJ_PLAIN = 'jj-plain';
/** Directory of the colocated jj repository under the fixture root. */
export const JJ_COLOCATED = 'jj-colo';

/** Runs one jj command in cwd and returns its stdout, failing loudly on a non-zero exit. */
export async function jjRun(cwd: string, args: readonly string[]): Promise<string> {
  const proc = Bun.spawn({
    cmd: ['jj', '--no-pager', '--color=never', ...args],
    cwd,
    env: { ...process.env, JJ_EDITOR: 'false', JJ_PAGER: 'cat' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(`jj ${args.join(' ')} failed: ${stderr}`);
  }
  return stdout;
}

async function buildOne(root: string, name: string, colocated: boolean): Promise<void> {
  const repo = join(root, name);
  await mkdir(repo, { recursive: true });
  await jjRun(repo, colocated ? ['git', 'init', '--colocate'] : ['git', 'init']);
  await Bun.write(join(repo, 'a.txt'), 'a\n');
  await jjRun(repo, ['commit', '-m', 'first change']);
  await Bun.write(join(repo, 'b.txt'), 'b\n');
  await jjRun(repo, ['commit', '-m', 'second change']);
  await jjRun(repo, ['bookmark', 'create', 'main', '-r', '@-']);
  await Bun.write(join(repo, 'c.txt'), 'c\n');
  await jjRun(repo, ['commit', '-m', 'third change']);
}

/** Builds both fixture repositories under root. */
export async function buildJjWriteFixture(root: string): Promise<void> {
  await buildOne(root, JJ_PLAIN, false);
  await buildOne(root, JJ_COLOCATED, true);
}
