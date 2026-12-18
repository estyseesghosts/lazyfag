/**
 * Fixture for write-safety tests: a git repository with a file long enough to
 * produce two separate hunks, plus helpers that capture everything a write
 * could change (refs, index, reflog and worktree files) so tests can compare
 * a before and an after state exactly.
 */
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { configureGitIdentity, ME, OTHER } from './build.ts';

/** Absolute path of the write fixture and the file that holds two hunks. */
export interface WriteFixture {
  readonly repo: string;
}

/** Lines of the long file. Edits near lines 2 and 30 land in separate hunks. */
export function longFileLines(): string[] {
  return Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
}

async function git(
  repo: string,
  args: readonly string[],
  env: Record<string, string> = {},
): Promise<string> {
  const proc = Bun.spawn({
    cmd: ['git', ...args],
    cwd: repo,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${stderr}`);
  }
  return stdout;
}

/**
 * Creates a repository with three commits by the owner: a long file, a
 * second file, and a file changed by someone else. The worktree is clean.
 */
export async function buildWriteFixture(root: string): Promise<WriteFixture> {
  await rm(root, { recursive: true, force: true });
  const repo = join(root, 'write-repo');
  await mkdir(repo, { recursive: true });
  await git(repo, ['init', '--quiet', '--initial-branch=main']);
  await configureGitIdentity(repo);
  const identity = {
    GIT_AUTHOR_NAME: ME.name,
    GIT_AUTHOR_EMAIL: ME.email,
    GIT_COMMITTER_NAME: ME.name,
    GIT_COMMITTER_EMAIL: ME.email,
  };
  await Bun.write(join(repo, 'long.txt'), `${longFileLines().join('\n')}\n`);
  await Bun.write(join(repo, 'other.txt'), 'other\n');
  await git(repo, ['add', '-A']);
  await git(repo, ['commit', '--quiet', '-m', 'initial'], identity);
  await Bun.write(join(repo, 'more.txt'), 'more\n');
  await git(repo, ['add', '-A']);
  await git(repo, ['commit', '--quiet', '-m', 'second'], identity);
  await git(repo, ['commit', '--quiet', '--allow-empty', '-m', 'third'], {
    ...identity,
    GIT_AUTHOR_NAME: OTHER.name,
    GIT_AUTHOR_EMAIL: OTHER.email,
  });
  return { repo };
}

/** Everything a write can change, captured as comparable text. */
export interface RepoState {
  readonly head: string;
  readonly refs: string;
  readonly index: string;
  readonly reflog: string;
  readonly stash: string;
  readonly files: ReadonlyMap<string, string>;
}

async function walk(directory: string, base: string, out: Map<string, string>): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === '.git') {
      continue;
    }
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(full, base, out);
    } else {
      out.set(relative(base, full), await readFile(full, 'utf8'));
    }
  }
}

/** Captures refs, index, reflog, stash and every worktree file, excluding .git. */
export async function captureState(repo: string): Promise<RepoState> {
  const files = new Map<string, string>();
  await walk(repo, repo, files);
  const head = (
    await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')
  ).trim();
  return {
    head,
    refs: await git(repo, ['for-each-ref', '--format=%(refname) %(objectname)']),
    index: await git(repo, ['ls-files', '--stage']),
    reflog: await git(repo, ['reflog', 'show', '--format=%H %gs', 'HEAD']).catch(() => ''),
    stash: await git(repo, ['stash', 'list', '--format=%H']).catch(() => ''),
    files,
  };
}

/** Names what changed between two captures: refs, index, HEAD, reflog, stash and worktree paths. */
export function changedAspects(before: RepoState, after: RepoState): string[] {
  const aspects: string[] = [];
  if (before.head !== after.head) {
    aspects.push('head');
  }
  if (before.refs !== after.refs) {
    aspects.push('refs');
  }
  if (before.index !== after.index) {
    aspects.push('index');
  }
  if (before.reflog !== after.reflog) {
    aspects.push('reflog');
  }
  if (before.stash !== after.stash) {
    aspects.push('stash');
  }
  const paths = new Set([...before.files.keys(), ...after.files.keys()]);
  for (const path of [...paths].sort()) {
    if (before.files.get(path) !== after.files.get(path)) {
      aspects.push(`file:${path}`);
    }
  }
  return aspects;
}
