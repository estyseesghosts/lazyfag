/**
 * A jj repository whose change is rewritten several times, so its evolog has
 * several versions for the Evolution list and the interdiff tests. Each step
 * changes the file and then describes the change, which writes a new version.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Directory name of the evolving repository under the fixture root. */
export const EVOLVING_REPO = 'evo-jj';

/** The file's content at each rewrite, in order. The last step is the current version. */
const STEPS: readonly string[] = ['a\n', 'a\nb\n', 'a\nb\nc\n', 'a\nb\nc\nd\n'];

async function jj(cwd: string, args: readonly string[]): Promise<void> {
  const proc = Bun.spawn({
    cmd: ['jj', ...args],
    cwd,
    env: { ...process.env, JJ_USER: 'terezi', JJ_EMAIL: 'jules@foxtails.me' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
  if (exitCode !== 0) {
    throw new Error(`jj ${args.join(' ')} failed: ${stderr}`);
  }
}

/** Builds the evolving repository under root and returns its path. */
export async function buildEvolvingRepo(root: string): Promise<string> {
  const repo = join(root, EVOLVING_REPO);
  await mkdir(repo, { recursive: true });
  await jj(repo, ['git', 'init']);
  for (const [index, content] of STEPS.entries()) {
    await Bun.write(join(repo, 'f.txt'), content);
    await jj(repo, ['describe', '-m', `evolving v${index + 1}`]);
  }
  return repo;
}
