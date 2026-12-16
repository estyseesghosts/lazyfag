/**
 * Write-safety suite for the git write operations. Each case snapshots the
 * fixture before and after one operation and asserts that only the expected
 * aspects changed (HEAD, refs, index, reflog, stash, named worktree files),
 * that the journal recorded the same before and after state, and that undo
 * restores the starting state where the operation is reversible.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRawFilePatch } from '../../src/vcs/hunks.ts';
import type { OperationDescriptor } from '../../src/writes/descriptors.ts';
import { captureState, changedAspects, longFileLines, type RepoState } from '../fixtures/writes.ts';
import { makeHarness, runOperation, type WriteHarness } from './harness.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'lazyfag-safety-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Runs git in the fixture and returns trimmed stdout. Used only to read expectations. */
async function gitOut(repo: string, args: readonly string[]): Promise<string> {
  const proc = Bun.spawn({ cmd: ['git', ...args], cwd: repo, stdout: 'pipe', stderr: 'pipe' });
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  return text.trim();
}

/** Ids of the hunks of one file on one side, as the diff view would show them. */
async function hunkIds(repo: string, path: string, staged: boolean): Promise<string[]> {
  const args = ['diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/'];
  if (staged) {
    args.push('--cached');
  }
  args.push('--', path);
  const text = await gitOut(repo, args);
  return parseRawFilePatch(`${text}\n`).hunks.map((hunk) => hunk.id);
}

/** Edits lines 2 and 30 of long.txt, which makes two separate hunks. */
async function editLongFile(repo: string): Promise<void> {
  const lines = longFileLines();
  lines[1] = 'line 2 changed';
  lines[29] = 'line 30 changed';
  await writeFile(join(repo, 'long.txt'), `${lines.join('\n')}\n`);
}

interface Case {
  readonly name: string;
  readonly setup: (harness: WriteHarness) => Promise<unknown> | undefined;
  readonly descriptor: (
    harness: WriteHarness,
  ) => OperationDescriptor | Promise<OperationDescriptor>;
  readonly expected: readonly string[];
  readonly kind: string;
  /** Whether undo should return the repository to its starting state. */
  readonly undoable: boolean;
}

async function journalFor(harness: WriteHarness, kind: string) {
  const { entries } = await harness.journal.readAll();
  return entries.filter((entry) => entry.kind === kind && entry.status === 'succeeded');
}

const CASES: readonly Case[] = [
  {
    name: 'stage-paths stages a new file and nothing else',
    setup: (harness) => writeFile(join(harness.repoPath, 'new.txt'), 'new\n'),
    descriptor: () => ({ kind: 'stage-paths', paths: ['new.txt'] }),
    expected: ['index'],
    kind: 'stage-paths',
    undoable: true,
  },
  {
    name: 'unstage-paths removes a path from the index only',
    setup: async (harness) => {
      await writeFile(join(harness.repoPath, 'new.txt'), 'new\n');
      await gitOut(harness.repoPath, ['add', 'new.txt']);
    },
    descriptor: () => ({ kind: 'unstage-paths', paths: ['new.txt'] }),
    expected: ['index'],
    kind: 'unstage-paths',
    undoable: true,
  },
  {
    name: 'stage-all stages new and modified files',
    setup: async (harness) => {
      await writeFile(join(harness.repoPath, 'new.txt'), 'new\n');
      await editLongFile(harness.repoPath);
    },
    descriptor: () => ({ kind: 'stage-all' }),
    expected: ['index'],
    kind: 'stage-all',
    undoable: true,
  },
  {
    name: 'unstage-all clears the index back to HEAD',
    setup: async (harness) => {
      await editLongFile(harness.repoPath);
      await gitOut(harness.repoPath, ['add', '-A']);
    },
    descriptor: () => ({ kind: 'unstage-all' }),
    expected: ['index', 'reflog'],
    kind: 'unstage-all',
    undoable: true,
  },
  {
    name: 'stage-hunks stages only the chosen hunk',
    setup: (harness) => editLongFile(harness.repoPath),
    descriptor: async (harness) => ({
      kind: 'stage-hunks',
      path: 'long.txt',
      hunkIds: [(await hunkIds(harness.repoPath, 'long.txt', false))[0] ?? ''],
    }),
    expected: ['index'],
    kind: 'stage-hunks',
    undoable: true,
  },
  {
    name: 'unstage-hunks unstages only the chosen hunk',
    setup: async (harness) => {
      await editLongFile(harness.repoPath);
      await gitOut(harness.repoPath, ['add', '-A']);
    },
    descriptor: async (harness) => ({
      kind: 'unstage-hunks',
      path: 'long.txt',
      hunkIds: [(await hunkIds(harness.repoPath, 'long.txt', true))[1] ?? ''],
    }),
    expected: ['index'],
    kind: 'unstage-hunks',
    undoable: true,
  },
  {
    name: 'discard-hunks reverts only the chosen hunk in the worktree',
    setup: (harness) => editLongFile(harness.repoPath),
    descriptor: async (harness) => ({
      kind: 'discard-hunks',
      path: 'long.txt',
      hunkIds: [(await hunkIds(harness.repoPath, 'long.txt', false))[0] ?? ''],
    }),
    expected: ['file:long.txt'],
    kind: 'discard-hunks',
    undoable: true,
  },
  {
    name: 'discard-paths restores a tracked file from the index',
    setup: (harness) => editLongFile(harness.repoPath),
    descriptor: () => ({ kind: 'discard-paths', paths: ['long.txt'] }),
    expected: ['file:long.txt'],
    kind: 'discard-paths',
    undoable: true,
  },
  {
    name: 'commit records the staged file as a new commit',
    setup: async (harness) => {
      await writeFile(join(harness.repoPath, 'new.txt'), 'new\n');
      await gitOut(harness.repoPath, ['add', 'new.txt']);
    },
    descriptor: () => ({ kind: 'commit', message: 'add new' }),
    expected: ['head', 'refs', 'reflog'],
    kind: 'commit',
    undoable: true,
  },
  {
    name: 'amend replaces the tip without moving other refs',
    setup: async (harness) => {
      await writeFile(join(harness.repoPath, 'new.txt'), 'new\n');
      await gitOut(harness.repoPath, ['add', 'new.txt']);
    },
    descriptor: () => ({ kind: 'amend', message: null }),
    expected: ['head', 'refs', 'reflog'],
    kind: 'amend',
    undoable: true,
  },
  {
    name: 'reword changes the message and keeps the staged state',
    setup: async (harness) => {
      await writeFile(join(harness.repoPath, 'new.txt'), 'new\n');
      await gitOut(harness.repoPath, ['add', 'new.txt']);
    },
    descriptor: () => ({ kind: 'reword', message: 'reworded tip' }),
    expected: ['head', 'refs', 'reflog'],
    kind: 'reword',
    undoable: true,
  },
  {
    name: 'branch-create adds one ref',
    setup: () => undefined,
    descriptor: () => ({ kind: 'branch-create', name: 'feature' }),
    expected: ['refs'],
    kind: 'branch-create',
    undoable: true,
  },
  {
    name: 'branch-switch moves HEAD and writes the reflog only',
    setup: async (harness) => {
      await runOperation(harness, { kind: 'branch-create', name: 'feature' });
    },
    descriptor: () => ({ kind: 'branch-switch', name: 'feature' }),
    expected: ['reflog'],
    kind: 'branch-switch',
    undoable: true,
  },
  {
    name: 'branch-delete removes one ref',
    setup: async (harness) => {
      await runOperation(harness, { kind: 'branch-create', name: 'feature' });
    },
    descriptor: () => ({ kind: 'branch-delete', name: 'feature' }),
    expected: ['refs'],
    kind: 'branch-delete',
    undoable: true,
  },
  {
    name: 'stash-push saves tracked changes and reverts the worktree',
    setup: (harness) => editLongFile(harness.repoPath),
    descriptor: () => ({ kind: 'stash-push', message: 'wip' }),
    expected: ['file:long.txt', 'refs', 'reflog', 'stash'],
    kind: 'stash-push',
    undoable: true,
  },
  {
    name: 'stash-pop restores the saved changes and drops the entry',
    setup: async (harness) => {
      await editLongFile(harness.repoPath);
      await runOperation(harness, { kind: 'stash-push', message: 'wip' });
    },
    descriptor: () => ({ kind: 'stash-pop', index: 0 }),
    expected: ['file:long.txt', 'refs', 'stash'],
    kind: 'stash-pop',
    undoable: false,
  },
  {
    name: 'stash-drop removes the entry for good',
    setup: async (harness) => {
      await editLongFile(harness.repoPath);
      await runOperation(harness, { kind: 'stash-push', message: 'wip' });
    },
    descriptor: () => ({ kind: 'stash-drop', index: 0 }),
    expected: ['refs', 'stash'],
    kind: 'stash-drop',
    undoable: false,
  },
  {
    name: 'reset mixed moves HEAD and the index, not the worktree',
    setup: () => undefined,
    descriptor: async (harness) => ({
      kind: 'reset',
      mode: 'mixed',
      target: await gitOut(harness.repoPath, ['rev-parse', 'HEAD~2']),
    }),
    expected: ['head', 'refs', 'reflog', 'index'],
    kind: 'reset',
    undoable: true,
  },
  {
    name: 'reset soft moves HEAD and keeps the index',
    setup: () => undefined,
    descriptor: async (harness) => ({
      kind: 'reset',
      mode: 'soft',
      target: await gitOut(harness.repoPath, ['rev-parse', 'HEAD~2']),
    }),
    expected: ['head', 'refs', 'reflog'],
    kind: 'reset',
    undoable: true,
  },
  {
    name: 'reset hard rewrites HEAD, index and worktree, and saves the dirty tree first',
    setup: (harness) => editLongFile(harness.repoPath),
    descriptor: async (harness) => ({
      kind: 'reset',
      mode: 'hard',
      target: await gitOut(harness.repoPath, ['rev-parse', 'HEAD~2']),
    }),
    expected: ['head', 'refs', 'reflog', 'index', 'file:long.txt', 'file:more.txt'],
    kind: 'reset',
    undoable: true,
  },
];

describe('git write operations: only the expected state changes', () => {
  for (const testCase of CASES) {
    test(testCase.name, async () => {
      const harness = await makeHarness(join(root, 'fixture'));
      await testCase.setup(harness);
      const descriptor = await testCase.descriptor(harness);
      const before: RepoState = await captureState(harness.repoPath);
      const headBefore = await gitOut(harness.repoPath, [
        'rev-parse',
        '--verify',
        '--quiet',
        'HEAD',
      ]);

      const outcome = await runOperation(harness, descriptor);
      expect(outcome.status).toBe('done');

      const after = await captureState(harness.repoPath);
      expect(changedAspects(before, after).sort()).toEqual([...testCase.expected].sort());

      const entries = await journalFor(harness, testCase.kind);
      expect(entries.length).toBeGreaterThan(0);
      const entry = entries[entries.length - 1];
      expect(entry?.before?.head ?? null).toEqual(headBefore === '' ? null : headBefore);
      expect(entry?.after?.head ?? null).toEqual(after.head === '' ? null : after.head);
      expect(entry?.commands.length ?? 0).toBeGreaterThan(0);
      expect(entry?.repoId).toBe('write-repo');
    });
  }
});

describe('git write operations: undo returns to the starting state', () => {
  for (const testCase of CASES.filter((item) => item.undoable)) {
    test(`undo of ${testCase.kind}: ${testCase.name}`, async () => {
      const harness = await makeHarness(join(root, 'fixture'));
      await testCase.setup(harness);
      const descriptor = await testCase.descriptor(harness);
      const before = await captureState(harness.repoPath);
      await runOperation(harness, descriptor);
      const undone = await harness.gateway.undo(harness.repo);
      expect(undone.status).toBe('done');
      const after = await captureState(harness.repoPath);
      // The reflog is an append-only record: undo adds entries, it does not erase the operation.
      expect(changedAspects(before, after).filter((aspect) => aspect !== 'reflog')).toEqual([]);
    });
  }
});
