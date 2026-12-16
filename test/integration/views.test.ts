/** The repository read views on real git and jj fixture repositories. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readGitDiffList,
  readGitFilePatch,
  readGitLog,
  readGitRefs,
  readGitStatus,
} from '../../src/vcs/git/views.ts';
import {
  readJjDiffList,
  readJjEvolog,
  readJjFilePatch,
  readJjLog,
  readJjOperations,
  readJjRefs,
  readJjStatus,
} from '../../src/vcs/jj/views.ts';
import { buildFixtures, type FixtureLayout, ME, OTHER } from '../fixtures/build.ts';

const isMine = (email: string): boolean => email === ME.email;

async function run(argv: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn({
    cmd: argv,
    cwd,
    stdout: 'ignore',
    stderr: 'pipe',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    throw new Error(`${argv.join(' ')} failed with ${exitCode}`);
  }
}

describe('git views on a fixture repository', () => {
  let root: string;
  let layout: FixtureLayout;
  let original = '';
  const gitTarget = (): { gitDir: string; worktreePath: string } => ({
    gitDir: join(layout.alphaGit, '.git'),
    worktreePath: layout.alphaGit,
  });

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-views-git-'));
    layout = await buildFixtures(join(root, 'repos'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('the log pages newest first, with the author marked mine or not', async () => {
    const first = await readGitLog(
      gitTarget(),
      { offset: 0, limit: 2, isMine },
      { signal: new AbortController().signal },
    );
    expect(first.entries.map((entry) => entry.subject)).toEqual(['third', 'second']);
    expect(first.entries.map((entry) => entry.mine)).toEqual([false, true]);
    // Git keeps no conflicts in commits, so the flag is always false there.
    expect(first.entries.every((entry) => !entry.conflict)).toBe(true);
    expect(first.hasMore).toBe(true);
    const second = await readGitLog(
      gitTarget(),
      { offset: 2, limit: 2, isMine },
      { signal: new AbortController().signal },
    );
    expect(second.entries.map((entry) => entry.subject)).toEqual(['first']);
    expect(second.hasMore).toBe(false);
  });

  test('the graph of a straight history is one lane, and nothing is marked unpushed without remotes', async () => {
    const page = await readGitLog(
      gitTarget(),
      { offset: 0, limit: 10, isMine },
      { signal: new AbortController().signal },
    );
    expect(page.entries.every((entry) => entry.graph.column === 0 && entry.graph.width === 1)).toBe(
      true,
    );
    expect(page.entries.some((entry) => entry.unpushed)).toBe(false);
  });

  test('a commit that no remote-tracking ref contains is marked unpushed', async () => {
    const page = await readGitLog(
      gitTarget(),
      { offset: 0, limit: 10, isMine },
      { signal: new AbortController().signal },
    );
    const oldest = page.entries[page.entries.length - 1];
    const sha = oldest?.id ?? '';
    await run(
      [
        'git',
        '--git-dir',
        join(layout.alphaGit, '.git'),
        'update-ref',
        'refs/remotes/origin/main',
        sha,
      ],
      root,
    );
    const after = await readGitLog(
      gitTarget(),
      { offset: 0, limit: 10, isMine },
      { signal: new AbortController().signal },
    );
    expect(after.entries.map((entry) => entry.unpushed)).toEqual([true, true, false]);
    await run(
      [
        'git',
        '--git-dir',
        join(layout.alphaGit, '.git'),
        'update-ref',
        '-d',
        'refs/remotes/origin/main',
      ],
      root,
    );
  });

  test('status lists modified and untracked paths, and refs list the branch as current', async () => {
    original = await readFile(join(layout.alphaGit, 'one.txt'), 'utf8');
    await writeFile(join(layout.alphaGit, 'one.txt'), 'changed\n');
    await writeFile(join(layout.alphaGit, 'loose.txt'), 'untracked\n');
    const status = await readGitStatus(gitTarget(), { signal: new AbortController().signal });
    expect(status.head).toBe('main');
    // Tracked changes come before untracked files in porcelain v2 output.
    expect(status.changes).toEqual([
      { path: 'one.txt', oldPath: null, state: 'modified', staged: false },
      { path: 'loose.txt', oldPath: null, state: 'untracked', staged: false },
    ]);
    const refs = await readGitRefs(gitTarget(), { signal: new AbortController().signal });
    expect(refs.find((ref) => ref.name === 'main')?.current).toBe(true);
  });

  test('the working copy diff lists changed files and gives one file its patch on demand', async () => {
    const signal = new AbortController().signal;
    const list = await readGitDiffList(gitTarget(), { kind: 'workdir' }, { signal });
    expect(list.map((entry) => entry.path)).toEqual(['one.txt']);
    const entry = list[0];
    if (entry === undefined) {
      throw new Error('expected one changed file');
    }
    const file = await readGitFilePatch(gitTarget(), { kind: 'workdir' }, entry, { signal });
    expect(file?.additions).toBeGreaterThan(0);
    expect(file?.hunks.length).toBeGreaterThan(0);
    await writeFile(join(layout.alphaGit, 'one.txt'), original);
    await rm(join(layout.alphaGit, 'loose.txt'));
  });

  test('a commit diff names the files it added', async () => {
    const signal = new AbortController().signal;
    const page = await readGitLog(gitTarget(), { offset: 0, limit: 1, isMine }, { signal });
    const head = page.entries[0];
    const list = await readGitDiffList(
      gitTarget(),
      { kind: 'commit', id: head?.id ?? '' },
      { signal },
    );
    expect(list).toEqual([{ path: 'three.txt', oldPath: null, state: 'added' }]);
  });
});

describe('jj views on a fixture repository', () => {
  let root: string;
  let layout: FixtureLayout;
  const jjTarget = (): string => layout.betaJj;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-views-jj-'));
    layout = await buildFixtures(join(root, 'repos'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('the log pages the working copy ancestry with change ids and graph', async () => {
    const signal = new AbortController().signal;
    const page = await readJjLog(jjTarget(), { offset: 0, limit: 5, isMine }, { signal });
    expect(page.entries.length).toBeGreaterThanOrEqual(2);
    expect(
      page.entries.every((entry) => entry.changeId !== null && entry.changeId.length > 0),
    ).toBe(true);
    expect(page.entries.every((entry) => entry.graph.column === 0)).toBe(true);
    const mine = page.entries.filter((entry) => entry.authorEmail === ME.email);
    expect(mine.every((entry) => entry.mine)).toBe(true);
    expect(page.entries.some((entry) => entry.authorEmail === OTHER.email)).toBe(false);
  });

  test('a change left conflicted by a rebase is flagged in the log, and so is the working copy above it', async () => {
    const repo = join(root, 'conflicted-jj');
    const env = { ...process.env, JJ_USER: ME.name, JJ_EMAIL: ME.email, JJ_EDITOR: 'false' };
    const jj = async (args: string[], cwd: string): Promise<void> => {
      const proc = Bun.spawn({
        cmd: ['jj', '--no-pager', '--color=never', ...args],
        cwd,
        env,
        stdout: 'ignore',
        stderr: 'pipe',
      });
      const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
      if (code !== 0) {
        throw new Error(`jj ${args.join(' ')} failed: ${stderr}`);
      }
    };
    const change = async (file: string, content: string, message: string): Promise<void> => {
      await writeFile(join(repo, file), content);
      await jj(['commit', '-m', message], repo);
    };
    await run(['jj', '--config', 'git.colocate=false', 'git', 'init', repo], root);
    await change('a.txt', 'base\n', 'base');
    await change('a.txt', 'left\n', 'left');
    await jj(['new', 'description(substring:"base")', '-m', 'right'], repo);
    await writeFile(join(repo, 'a.txt'), 'right\n');
    await jj(
      ['rebase', '-r', 'description(substring:"left")', '-o', 'description(substring:"right")'],
      repo,
    );
    await jj(['new', 'description(substring:"left")'], repo);
    const page = await readJjLog(
      repo,
      { offset: 0, limit: 10, isMine },
      { signal: new AbortController().signal },
    );
    const flagged = page.entries.filter((entry) => entry.conflict).map((entry) => entry.subject);
    // The working copy sits on the conflicted change, so its tree inherits the conflict and is flagged too.
    expect(flagged).toEqual(['', 'left']);
  });

  test('status names the working copy change and an empty working copy has no changes', async () => {
    const status = await readJjStatus(jjTarget(), { signal: new AbortController().signal });
    expect(status.vcs).toBe('jj');
    expect(status.head.length).toBeGreaterThan(0);
    expect(status.changes).toEqual([]);
  });

  test('the operation log lists operations newest first with the head marked current', async () => {
    const ops = await readJjOperations(jjTarget(), 5, { signal: new AbortController().signal });
    expect(ops.length).toBeGreaterThanOrEqual(2);
    expect(ops[0]?.current).toBe(true);
    expect(ops.slice(1).every((entry) => !entry.current)).toBe(true);
    expect(ops.every((entry) => entry.description.length > 0)).toBe(true);
  });

  test('the evolog of the working copy change lists at least its current version', async () => {
    const signal = new AbortController().signal;
    const status = await readJjStatus(jjTarget(), { signal });
    expect(status.head.length).toBeGreaterThan(0);
    const log = await readJjLog(jjTarget(), { offset: 0, limit: 1, isMine }, { signal });
    const changeId = log.entries[0]?.changeId ?? '';
    const versions = await readJjEvolog(jjTarget(), changeId, 5, { signal });
    expect(versions.length).toBeGreaterThanOrEqual(1);
    expect(versions[0]?.commitId.length).toBeGreaterThan(0);
  });

  test('refs read without error and report no tags on a fixture with none', async () => {
    const refs = await readJjRefs(jjTarget(), { signal: new AbortController().signal });
    expect(refs.some((ref) => ref.kind === 'tag')).toBe(false);
  });

  test('a jj diff lists and patches the change at @', async () => {
    const signal = new AbortController().signal;
    await writeFile(join(layout.betaJj, 'one.txt'), 'edited in the working copy\n');
    // The read gateway never snapshots, so the test takes the snapshot the way a
    // jj user would: by running a jj command that does not ignore the working copy.
    await run(['jj', '--no-pager', 'status'], layout.betaJj);
    const list = await readJjDiffList(jjTarget(), '@', { signal });
    expect(list.map((entry) => entry.path)).toContain('one.txt');
    const entry = list.find((item) => item.path === 'one.txt');
    if (entry === undefined) {
      throw new Error('expected one.txt in the jj diff');
    }
    const file = await readJjFilePatch(jjTarget(), '@', entry, { signal });
    expect(file?.additions).toBeGreaterThan(0);
  });
});
