/**
 * Refusal tests for the write gateway: repositories that must stay read-only,
 * stale hunks, and every way a confirmation token can fail. Each refused case
 * also checks that nothing on disk changed.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverRepos } from '../../src/discovery/discover.ts';
import { JournalStore } from '../../src/storage/journal.ts';
import { parseRawFilePatch } from '../../src/vcs/hunks.ts';
import { parseDescriptor } from '../../src/writes/descriptors.ts';
import { WriteGateway } from '../../src/writes/gateway.ts';
import { ConfirmationTokens } from '../../src/writes/guards.ts';
import { RefusedOperation, StaleOperation } from '../../src/writes/operations.ts';
import { buildFixtures } from '../fixtures/build.ts';
import { captureState, changedAspects, longFileLines } from '../fixtures/writes.ts';
import { expectRefusal, makeHarness, runOperation } from './harness.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'lazyfag-refusal-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('repositories that take no git writes', () => {
  test('colocated git and jj repositories are refused and unchanged', async () => {
    const layout = await buildFixtures(join(root, 'layout'));
    const discovery = await discoverRepos({ root: layout.root, maxDepth: 2 });
    const colocated = discovery.repos.find((repo) => repo.id === 'gamma-colocated');
    expect(colocated?.jj?.colocated).toBe(true);
    if (colocated === undefined) {
      throw new Error('fixture not discovered');
    }
    const gateway = new WriteGateway({ journal: new JournalStore(join(root, 'journal')) });
    const before = await captureState(colocated.worktreePath ?? '');
    await expectRefusal(
      gateway.execute(colocated, { kind: 'stage-all' }, undefined),
      RefusedOperation,
    );
    expect(changedAspects(before, await captureState(colocated.worktreePath ?? ''))).toEqual([]);
    expect(await gateway.history(colocated)).toEqual([]);
  });

  test('plain jj repositories are refused', async () => {
    const layout = await buildFixtures(join(root, 'layout'));
    const discovery = await discoverRepos({ root: layout.root, maxDepth: 2 });
    const jj = discovery.repos.find((repo) => repo.id === 'beta-jj');
    if (jj === undefined) {
      throw new Error('fixture not discovered');
    }
    const gateway = new WriteGateway({ journal: new JournalStore(join(root, 'journal')) });
    await expectRefusal(
      gateway.execute(jj, { kind: 'stage-all' }, undefined),
      RefusedOperation,
      'Git writes are not offered; use the jj operations',
    );
  });

  test('bare repositories are refused', async () => {
    const layout = await buildFixtures(join(root, 'layout'));
    const discovery = await discoverRepos({ root: layout.root, maxDepth: 2 });
    const bare = discovery.repos.find((repo) => repo.id === 'zeta-bare.git');
    if (bare === undefined) {
      throw new Error('fixture not discovered');
    }
    const gateway = new WriteGateway({ journal: new JournalStore(join(root, 'journal')) });
    await expectRefusal(
      gateway.execute(bare, { kind: 'stage-all' }, undefined),
      RefusedOperation,
      'Bare repositories are read-only',
    );
  });
});

describe('stale hunks', () => {
  test('a hunk that changed since it was shown is refused and the worktree is untouched', async () => {
    const harness = await makeHarness(join(root, 'fixture'));
    const lines = longFileLines();
    lines[1] = 'line 2 changed';
    await writeFile(join(harness.repoPath, 'long.txt'), `${lines.join('\n')}\n`);
    const idsBefore = await hunkIdsOf(harness.repoPath);
    lines[1] = 'line 2 changed again';
    await writeFile(join(harness.repoPath, 'long.txt'), `${lines.join('\n')}\n`);
    const before = await captureState(harness.repoPath);
    await expectRefusal(
      harness.gateway.execute(
        harness.repo,
        { kind: 'stage-hunks', path: 'long.txt', hunkIds: [idsBefore[0] ?? ''] },
        undefined,
      ),
      StaleOperation,
    );
    expect(changedAspects(before, await captureState(harness.repoPath))).toEqual([]);
  });
});

describe('confirmation tokens', () => {
  async function destructiveSetup() {
    const harness = await makeHarness(join(root, 'fixture'));
    const lines = longFileLines();
    lines[1] = 'line 2 changed';
    await writeFile(join(harness.repoPath, 'long.txt'), `${lines.join('\n')}\n`);
    return harness;
  }

  test('a destructive operation without a token only returns a preview', async () => {
    const harness = await destructiveSetup();
    const before = await captureState(harness.repoPath);
    const outcome = await harness.gateway.execute(
      harness.repo,
      { kind: 'discard-paths', paths: ['long.txt'] },
      undefined,
    );
    expect(outcome.status).toBe('confirm');
    expect(changedAspects(before, await captureState(harness.repoPath))).toEqual([]);
  });

  test('soft and mixed resets return a preview first and move nothing', async () => {
    for (const mode of ['soft', 'mixed'] as const) {
      const harness = await makeHarness(join(root, `fixture-${mode}`));
      const target = await harness.gateway.execute(
        harness.repo,
        { kind: 'reset', mode, target: 'HEAD~1' },
        undefined,
      );
      expect(target.status).toBe('confirm');
      if (target.status !== 'confirm') {
        throw new Error('expected a confirm outcome');
      }
      expect(target.preview.destructive).toBe(false);
      expect(target.preview.commands.join(' ')).toContain(`git reset --${mode}`);
    }
  });

  test('a reset to an id that is not a commit is refused at preview, before any sheet', async () => {
    const harness = await makeHarness(join(root, 'fixture-missing'));
    const before = await captureState(harness.repoPath);
    await expectRefusal(
      harness.gateway.execute(
        harness.repo,
        { kind: 'reset', mode: 'soft', target: 'f'.repeat(40) },
        undefined,
      ),
      RefusedOperation,
      'is not a commit in this repository',
    );
    expect(changedAspects(before, await captureState(harness.repoPath))).toEqual([]);
  });

  test('a token works once', async () => {
    const harness = await destructiveSetup();
    const descriptor = { kind: 'discard-paths', paths: ['long.txt'] } as const;
    const first = await harness.gateway.execute(harness.repo, descriptor, undefined);
    if (first.status !== 'confirm') {
      throw new Error('expected a confirmation');
    }
    expect((await harness.gateway.execute(harness.repo, descriptor, first.token)).status).toBe(
      'done',
    );
    await writeFile(join(harness.repoPath, 'long.txt'), 'again\n');
    await expectRefusal(
      harness.gateway.execute(harness.repo, descriptor, first.token),
      RefusedOperation,
    );
  });

  test('a token for one operation does not confirm another', async () => {
    const harness = await destructiveSetup();
    const first = await harness.gateway.execute(
      harness.repo,
      { kind: 'discard-paths', paths: ['long.txt'] },
      undefined,
    );
    if (first.status !== 'confirm') {
      throw new Error('expected a confirmation');
    }
    await expectRefusal(
      harness.gateway.execute(
        harness.repo,
        { kind: 'discard-paths', paths: ['other.txt'] },
        first.token,
      ),
      RefusedOperation,
    );
    expect(await Bun.file(join(harness.repoPath, 'long.txt')).text()).toContain('line 2 changed');
  });

  test('an expired token is refused', async () => {
    let clock = 1_000;
    const tokens = new ConfirmationTokens(() => clock, 500);
    const harness = await makeHarness(join(root, 'fixture'));
    const gateway = new WriteGateway({ journal: harness.journal, tokens });
    await writeFile(join(harness.repoPath, 'long.txt'), 'changed\n');
    const descriptor = { kind: 'discard-paths', paths: ['long.txt'] } as const;
    const first = await gateway.execute(harness.repo, descriptor, undefined);
    if (first.status !== 'confirm') {
      throw new Error('expected a confirmation');
    }
    clock += 501;
    await expectRefusal(gateway.execute(harness.repo, descriptor, first.token), RefusedOperation);
  });

  test('a token is refused when the repository changed after it was issued', async () => {
    const harness = await destructiveSetup();
    const descriptor = { kind: 'discard-paths', paths: ['long.txt'] } as const;
    const first = await harness.gateway.execute(harness.repo, descriptor, undefined);
    if (first.status !== 'confirm') {
      throw new Error('expected a confirmation');
    }
    await writeFile(join(harness.repoPath, 'more.txt'), 'moved on\n');
    await runOperation(harness, { kind: 'stage-paths', paths: ['more.txt'] });
    await expectRefusal(
      harness.gateway.execute(harness.repo, descriptor, first.token),
      RefusedOperation,
    );
  });

  test('an unknown token is refused', async () => {
    const harness = await destructiveSetup();
    await expectRefusal(
      harness.gateway.execute(
        harness.repo,
        { kind: 'discard-paths', paths: ['long.txt'] },
        'not-a-token',
      ),
      RefusedOperation,
    );
  });
});

describe('descriptor validation', () => {
  test('paths that escape the worktree or name options are rejected', () => {
    for (const path of ['../x', '/etc/passwd', 'a//b', '', 'C:/x']) {
      expect(() => parseDescriptor({ kind: 'stage-paths', paths: [path] })).toThrow();
    }
  });

  test('branch names that read as options or break refs are rejected', () => {
    for (const name of ['-rf', 'a..b', 'x.lock', 'a@{1}', 'trailing/']) {
      expect(() => parseDescriptor({ kind: 'branch-create', name })).toThrow();
    }
  });

  test('reset rejects an unknown mode and a non-hex target', () => {
    expect(() => parseDescriptor({ kind: 'reset', mode: 'keep', target: 'abcdef12' })).toThrow();
    expect(() => parseDescriptor({ kind: 'reset', mode: 'hard', target: 'HEAD' })).toThrow();
  });

  test('an unknown kind is rejected', () => {
    expect(() => parseDescriptor({ kind: 'push-force' })).toThrow('not a known operation');
  });
});

/** Ids of the unstaged hunks of long.txt. */
async function hunkIdsOf(repo: string): Promise<string[]> {
  const proc = Bun.spawn({
    cmd: ['git', 'diff', '--no-color', '--', 'long.txt'],
    cwd: repo,
    stdout: 'pipe',
  });
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  return parseRawFilePatch(text).hunks.map((hunk) => hunk.id);
}
