/**
 * A jj repository whose change is rewritten several times, so its evolog has
 * several versions for the Evolution list and the interdiff tests. Each step
 * changes the file and then describes the change, which writes a new version.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Directory name of the evolving repository under the fixture root. */
export const EVOLVING_REPO = 'evo-jj';

/** One rewrite: the file's content after it, or null for a description-only rewrite, and the description. */
interface Step {
  readonly content: string | null;
  readonly description: string;
}

/**
 * The rewrites in order. The third step only changes the description, so its
 * predecessor's interdiff to it changes no file, which the Evolution list hides.
 * The last step is the current version.
 */
const STEPS: readonly Step[] = [
  { content: 'a\n', description: 'evolving v1' },
  { content: 'a\nb\n', description: 'evolving v2' },
  { content: null, description: 'evolving v2, reworded' },
  { content: 'a\nb\nc\n', description: 'evolving v3' },
  { content: 'a\nb\nc\nd\n', description: 'evolving v4' },
];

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
  for (const step of STEPS) {
    if (step.content !== null) {
      await Bun.write(join(repo, 'f.txt'), step.content);
    }
    await jj(repo, ['describe', '-m', step.description]);
  }
  return repo;
}
