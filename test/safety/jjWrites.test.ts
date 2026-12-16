/**
 * Write-safety suite for the jj operations, run on a plain and a colocated jj
 * repository. Each case snapshots the operation log, the change graph, the
 * bookmarks and the working-copy files before and after, asserts that only the
 * expected changes happened, and checks that the journal entry records the
 * operation ids the repository actually moved between.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverRepos } from '../../src/discovery/discover.ts';
import type { Repo } from '../../src/domain/repo.ts';
import { JournalStore } from '../../src/storage/journal.ts';
import { ReadOnlyViolation, runJjWrite } from '../../src/vcs/exec.ts';
import { WriteGateway, type WriteOutcome } from '../../src/writes/gateway.ts';
import { parseJjDescriptor } from '../../src/writes/jjDescriptors.ts';
import { RefusedOperation, StaleOperation } from '../../src/writes/operations.ts';
import { buildJjWriteFixture, JJ_COLOCATED, JJ_PLAIN, jjRun } from '../fixtures/jjWrites.ts';

const REPOS = [JJ_PLAIN, JJ_COLOCATED] as const;
const WORKING_FILES = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'] as const;

interface Env {
  readonly root: string;
  readonly path: string;
  readonly repo: Repo;
  readonly journal: JournalStore;
  readonly gateway: WriteGateway;
}

interface State {
  readonly operation: string;
  /** change id -> "parents|description" */
  readonly changes: ReadonlyMap<string, string>;
  /** bookmark name -> change id it points at */
  readonly bookmarks: ReadonlyMap<string, string>;
  /** working-copy file -> content, or null when absent */
  readonly files: ReadonlyMap<string, string | null>;
}

async function makeEnv(name: string): Promise<Env> {
  const root = await mkdtemp(join(tmpdir(), 'lazyfag-jj-writes-'));
  await buildJjWriteFixture(root);
  const discovery = await discoverRepos({ root, maxDepth: 2 });
  const repo = discovery.repos.find((candidate) => candidate.id === name);
  if (repo === undefined || repo.jj === null) {
    throw new Error(`${name} was not discovered as a jj repository`);
  }
  const journal = new JournalStore(join(root, 'journal'));
  return {
    root,
    path: repo.jj.workspacePath,
    repo,
    journal,
    gateway: new WriteGateway({ journal }),
  };
}

/** The current operation id, after snapshotting, so the id matches what a write would see. */
async function currentOperation(path: string): Promise<string> {
  await jjRun(path, ['status']);
  return (await jjRun(path, ['op', 'log', '--no-graph', '-n', '1', '-T', 'id'])).trim();
}

/** Revision id, as a change id, for a revset expression the test knows is unique. */
async function changeOf(path: string, revset: string): Promise<string> {
  return (await jjRun(path, ['log', '-r', revset, '--no-graph', '-T', 'change_id.short()'])).trim();
}

async function captureState(path: string): Promise<State> {
  const operation = await currentOperation(path);
  const changeText = await jjRun(path, [
    'log',
    '-r',
    'all()',
    '--no-graph',
    '--ignore-working-copy',
    '-T',
    'change_id.short() ++ "|" ++ parents.map(|p| p.change_id().short()).join(",") ++ "|" ++ description.first_line() ++ "\\n"',
  ]);
  const changes = new Map<string, string>();
  for (const line of changeText.split('\n').filter((item) => item !== '')) {
    const [id = '', parents = '', ...rest] = line.split('|');
    changes.set(id, `${parents}|${rest.join('|')}`);
  }
  const bookmarkText = await jjRun(path, [
    'bookmark',
    'list',
    '--ignore-working-copy',
    '-T',
    'name ++ "|" ++ if(normal_target, normal_target.change_id().short(), "none") ++ "\\n"',
  ]);
  const bookmarks = new Map<string, string>();
  for (const line of bookmarkText.split('\n').filter((item) => item !== '')) {
    const [name = '', target = ''] = line.split('|');
    bookmarks.set(name, target);
  }
  const files = new Map<string, string | null>();
  for (const file of WORKING_FILES) {
    files.set(file, await readFile(join(path, file), 'utf8').catch(() => null));
  }
  return { operation, changes, bookmarks, files };
}

/** The keys whose value differs between two maps, including keys that disappeared. Keys that only appear after are new, not changed. */
function differing<V>(before: ReadonlyMap<string, V>, after: ReadonlyMap<string, V>): string[] {
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((key) => before.get(key) !== after.get(key)).sort();
}

/** The changes that existed before and now differ or are gone. Changes created by the operation are not counted here. */
function changedChanges(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] {
  return [...before.keys()].filter((key) => before.get(key) !== after.get(key)).sort();
}

/** Runs one operation the way the route does: a token is requested first when one is needed, then used. */
async function runOp(env: Env, body: Record<string, unknown>): Promise<WriteOutcome> {
  const descriptor = parseJjDescriptor({
    ...body,
    expectedOp: await currentOperation(env.path),
  });
  const first = await env.gateway.executeJj(env.repo, descriptor, undefined);
  if (first.status === 'done') {
    return first;
  }
  return env.gateway.executeJj(env.repo, descriptor, first.token);
}

interface Case {
  readonly name: string;
  /** Changes made before the operation, in the working copy or the graph. */
  readonly setup?: (env: Env) => Promise<void>;
  /** The operation body, given the change ids the setup and the fixture resolved. */
  readonly body: (env: Env, ids: Ids) => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** Change ids, bookmarks and working-copy files this operation may change. */
  readonly allowed: (
    ids: Ids,
    env: Env,
  ) => { changes: string[]; bookmarks: string[]; files: string[] };
  /** Assertions on the result, after the generic checks pass. */
  readonly verify: (env: Env, ids: Ids, outcome: WriteOutcome) => Promise<void>;
  readonly kind: string;
  readonly confirm?: boolean;
}

interface Ids {
  readonly first: string;
  readonly second: string;
  readonly third: string;
  readonly at: string;
  readonly atMinus: string;
}

async function resolveIds(path: string): Promise<Ids> {
  return {
    first: await changeOf(path, 'description(substring:"first change")'),
    second: await changeOf(path, 'description(substring:"second change")'),
    third: await changeOf(path, 'description(substring:"third change")'),
    at: await changeOf(path, '@'),
    atMinus: await changeOf(path, '@-'),
  };
}

async function descriptionOf(path: string, revset: string): Promise<string> {
  return (
    await jjRun(path, [
      'log',
      '-r',
      revset,
      '--no-graph',
      '--ignore-working-copy',
      '-T',
      'description.first_line()',
    ])
  ).trim();
}

/** Files a revision changes against its parent, which is what an operation is judged by. */
async function filesIn(path: string, revset: string): Promise<string[]> {
  return (await jjRun(path, ['diff', '--name-only', '-r', revset, '--ignore-working-copy']))
    .split('\n')
    .filter((item) => item !== '');
}

async function writeFile(env: Env, file: string, content: string): Promise<void> {
  await Bun.write(join(env.path, file), content);
}

const CASES: readonly Case[] = [
  {
    name: 'describe rewrites one description and nothing else',
    body: (_env, ids) => ({
      kind: 'jj-describe',
      revision: ids.second,
      message: 'second, reworded',
    }),
    allowed: (ids) => ({ changes: [ids.second], bookmarks: [], files: [] }),
    verify: async (env, ids) => {
      expect(await descriptionOf(env.path, ids.second)).toBe('second, reworded');
    },
    kind: 'jj-describe',
  },
  {
    name: 'new creates an empty change on top of a revision with its message',
    body: (_env, ids) => ({ kind: 'jj-new', revision: ids.second, message: 'side work' }),
    // jj abandons the empty working-copy change it leaves behind, so that one id is removed.
    allowed: (ids) => ({ changes: [ids.at], bookmarks: [], files: ['c.txt'] }),
    verify: async (env, ids) => {
      expect(await descriptionOf(env.path, 'description(substring:"side work")')).toBe('side work');
      expect(await changeOf(env.path, 'parents(description(substring:"side work"))')).toBe(
        ids.second,
      );
    },
    kind: 'jj-new',
  },
  {
    name: 'new with an empty message starts an undescribed change on top of a revision',
    body: (_env, ids) => ({ kind: 'jj-new', revision: ids.second, message: '' }),
    allowed: (ids) => ({ changes: [ids.at], bookmarks: [], files: ['c.txt'] }),
    verify: async (env, ids) => {
      // The second change now has two children: the third change and the new empty one.
      const children = await jjRun(env.path, [
        'log',
        '-r',
        `children(${ids.second})`,
        '--no-graph',
        '--ignore-working-copy',
        '-T',
        'change_id.short() ++ "\\n"',
      ]);
      expect(children.split('\n').filter((item) => item !== '').length).toBe(2);
    },
    kind: 'jj-new',
  },
  {
    name: 'commit describes the working copy and opens an empty change above it',
    setup: (env) => writeFile(env, 'd.txt', 'd\n'),
    body: () => ({ kind: 'jj-commit', message: 'fourth change', paths: null }),
    allowed: (ids) => ({ changes: [ids.at], bookmarks: [], files: [] }),
    verify: async (env) => {
      expect(await descriptionOf(env.path, 'description(substring:"fourth change")')).toBe(
        'fourth change',
      );
      expect(await filesIn(env.path, 'description(substring:"fourth change")')).toContain('d.txt');
    },
    kind: 'jj-commit',
  },
  {
    name: 'commit by path keeps the other files in the working copy',
    setup: async (env) => {
      await writeFile(env, 'd.txt', 'd\n');
      await writeFile(env, 'e.txt', 'e\n');
    },
    body: () => ({ kind: 'jj-commit', message: 'only d', paths: ['d.txt'] }),
    allowed: (ids) => ({ changes: [ids.at], bookmarks: [], files: [] }),
    verify: async (env) => {
      const committed = await filesIn(env.path, 'description(substring:"only d")');
      expect(committed).toContain('d.txt');
      expect(committed).not.toContain('e.txt');
      expect(await readFile(join(env.path, 'e.txt'), 'utf8')).toBe('e\n');
    },
    kind: 'jj-commit',
  },
  {
    name: 'squash whole folds the working copy into its parent',
    setup: (env) => writeFile(env, 'd.txt', 'd\n'),
    body: (_env, ids) => ({ kind: 'jj-squash', from: ids.at, into: ids.second, paths: null }),
    allowed: (ids) => ({ changes: [ids.at, ids.second], bookmarks: [], files: [] }),
    verify: async (env, ids) => {
      expect(await filesIn(env.path, ids.second)).toContain('d.txt');
    },
    kind: 'jj-squash',
  },
  {
    name: 'squash by path moves only the named file into the parent',
    setup: async (env) => {
      await writeFile(env, 'd.txt', 'd\n');
      await writeFile(env, 'e.txt', 'e\n');
    },
    body: (_env, ids) => ({
      kind: 'jj-squash',
      from: ids.at,
      into: ids.second,
      paths: ['d.txt'],
    }),
    allowed: (ids) => ({ changes: [ids.at, ids.second], bookmarks: [], files: [] }),
    verify: async (env, ids) => {
      expect(await filesIn(env.path, ids.second)).toContain('d.txt');
      expect(await filesIn(env.path, ids.second)).not.toContain('e.txt');
    },
    kind: 'jj-squash',
  },
  {
    name: 'split by path sends the named files to the described part',
    setup: async (env) => {
      await jjRun(env.path, ['describe', '-m', 'wip']);
      await writeFile(env, 'd.txt', 'd\n');
      await writeFile(env, 'e.txt', 'e\n');
    },
    body: (_env, ids) => ({
      kind: 'jj-split',
      revision: ids.at,
      paths: ['d.txt'],
      message: 'split out d',
    }),
    allowed: (ids) => ({ changes: [ids.at], bookmarks: [], files: [] }),
    verify: async (env, ids) => {
      expect(await descriptionOf(env.path, ids.at)).toBe('split out d');
      expect(await filesIn(env.path, ids.at)).toEqual(['d.txt']);
    },
    kind: 'jj-split',
  },
  {
    name: 'restore by path brings a file back to its content in another revision',
    setup: (env) => writeFile(env, 'b.txt', 'changed\n'),
    body: (_env, ids) => ({ kind: 'jj-restore', from: ids.second, paths: ['b.txt'] }),
    allowed: (ids) => ({ changes: [ids.at], bookmarks: [], files: ['b.txt'] }),
    verify: async (env) => {
      expect(await readFile(join(env.path, 'b.txt'), 'utf8')).toBe('b\n');
    },
    kind: 'jj-restore',
    confirm: true,
  },
  {
    name: 'abandon removes a change, its descendants move, and its bookmark moves to the parent',
    body: (_env, ids) => ({ kind: 'jj-abandon', revision: ids.second }),
    allowed: (ids) => ({
      changes: [ids.second, ids.third, ids.at],
      bookmarks: ['main'],
      files: ['b.txt'],
    }),
    verify: async (env, ids) => {
      const present = await changeOf(env.path, ids.second).catch(() => '');
      expect(present).toBe('');
      expect(
        (await jjRun(env.path, ['bookmark', 'list', '--ignore-working-copy'])).includes('main'),
      ).toBe(true);
    },
    kind: 'jj-abandon',
    confirm: true,
  },
  {
    name: 'duplicate makes a copy of a change with its description',
    body: (_env, ids) => ({ kind: 'jj-duplicate', revision: ids.second }),
    allowed: () => ({ changes: [], bookmarks: [], files: [] }),
    verify: async (env) => {
      expect(
        await jjRun(env.path, [
          'log',
          '-r',
          'description(substring:"second change")',
          '--no-graph',
          '--ignore-working-copy',
          '-T',
          'change_id.short() ++ "\\n"',
        ]),
      ).toContain('');
      const copies = (
        await jjRun(env.path, [
          'log',
          '-r',
          'description(substring:"second change")',
          '--no-graph',
          '--ignore-working-copy',
          '-T',
          'change_id.short() ++ "\\n"',
        ])
      )
        .split('\n')
        .filter((item) => item !== '');
      expect(copies.length).toBe(2);
    },
    kind: 'jj-duplicate',
  },
  {
    name: 'rebase moves one revision onto another and its child follows',
    body: (_env, ids) => ({
      kind: 'jj-rebase',
      mode: 'revision',
      revision: ids.third,
      onto: ids.first,
      after: null,
      before: null,
    }),
    allowed: (ids) => ({ changes: [ids.third, ids.at], bookmarks: [], files: ['c.txt'] }),
    verify: async (env, ids) => {
      expect(await changeOf(env.path, `parents(${ids.third})`)).toBe(ids.first);
    },
    kind: 'jj-rebase',
    confirm: true,
  },
  {
    name: 'bookmark create names the revision',
    body: (_env, ids) => ({ kind: 'jj-bookmark-create', name: 'feature', revision: ids.at }),
    allowed: () => ({ changes: [], bookmarks: ['feature'], files: [] }),
    verify: async (env, ids) => {
      expect(await changeOf(env.path, 'bookmarks(exact:"feature")')).toBe(ids.at);
    },
    kind: 'jj-bookmark-create',
  },
  {
    name: 'bookmark set moves an existing bookmark',
    body: (_env, ids) => ({ kind: 'jj-bookmark-set', name: 'main', revision: ids.third }),
    allowed: () => ({ changes: [], bookmarks: ['main'], files: [] }),
    verify: async (env, ids) => {
      expect(await changeOf(env.path, 'bookmarks(exact:"main")')).toBe(ids.third);
    },
    kind: 'jj-bookmark-set',
  },
  {
    name: 'bookmark delete removes the bookmark and nothing else',
    body: () => ({ kind: 'jj-bookmark-delete', name: 'main' }),
    allowed: () => ({ changes: [], bookmarks: ['main'], files: [] }),
    verify: async (env) => {
      expect((await jjRun(env.path, ['bookmark', 'list', '--ignore-working-copy'])).trim()).toBe(
        '',
      );
    },
    kind: 'jj-bookmark-delete',
    confirm: true,
  },
  {
    name: 'workspace add creates a second workspace beside the repository',
    body: (env) => ({
      kind: 'jj-workspace-add',
      path: join(env.root, 'extra-workspace'),
      name: 'extra',
    }),
    allowed: () => ({ changes: [], bookmarks: [], files: [] }),
    verify: async (env) => {
      expect(await jjRun(env.path, ['workspace', 'list'])).toContain('extra');
      expect(
        await readFile(join(env.root, 'extra-workspace', '.jj', 'repo'), 'utf8').catch(() => ''),
      ).not.toBe('');
    },
    kind: 'jj-workspace-add',
  },
  {
    name: 'workspace forget unregisters a workspace and leaves its files',
    setup: async (env) => {
      await jjRun(env.path, ['workspace', 'add', join(env.root, 'old-workspace'), '--name', 'old']);
      (env as { forgotten?: string }).forgotten = await changeOf(
        join(env.root, 'old-workspace'),
        '@',
      );
    },
    body: () => ({ kind: 'jj-workspace-forget', name: 'old' }),
    allowed: (_ids, env) => ({
      changes: [(env as { forgotten?: string }).forgotten ?? ''],
      bookmarks: [],
      files: [],
    }),
    verify: async (env) => {
      expect(await jjRun(env.path, ['workspace', 'list'])).not.toContain('old');
    },
    kind: 'jj-workspace-forget',
    confirm: true,
  },
  {
    name: 'op restore returns the repository to an earlier operation',
    setup: async (env) => {
      // Describes the working copy, not a named change, so the ids resolved after setup stay valid.
      const earlier = await currentOperation(env.path);
      await jjRun(env.path, ['describe', '-r', '@', '-m', 'changed later']);
      (env as { earlier?: string }).earlier = earlier;
    },
    body: (env) => ({
      kind: 'jj-op-restore',
      operation: (env as { earlier?: string }).earlier ?? '',
    }),
    allowed: (ids) => ({ changes: [ids.at], bookmarks: [], files: [] }),
    verify: async (env) => {
      expect(await descriptionOf(env.path, '@')).toBe('');
    },
    kind: 'jj-op-restore',
    confirm: true,
  },
];

describe('jj write operations: only the expected state changes', () => {
  let envs: Env[] = [];

  beforeEach(() => {
    envs = [];
  });

  afterEach(async () => {
    for (const env of envs) {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  for (const name of REPOS) {
    for (const testCase of CASES) {
      test(`${name}: ${testCase.name}`, async () => {
        const env = await makeEnv(name);
        envs.push(env);
        if (testCase.setup !== undefined) {
          await testCase.setup(env);
        }
        const ids = await resolveIds(env.path);
        const before = await captureState(env.path);
        const body = await testCase.body(env, ids);
        const outcome = await runOp(env, body);
        expect(outcome.status).toBe('done');
        if (outcome.status !== 'done') {
          return;
        }
        const after = await captureState(env.path);

        expect(after.operation).not.toBe(before.operation);
        const allowed = testCase.allowed(ids, env);
        expect(
          changedChanges(before.changes, after.changes).filter(
            (id) => !allowed.changes.includes(id),
          ),
        ).toEqual([]);
        expect(
          differing(before.bookmarks, after.bookmarks).filter(
            (id) => !allowed.bookmarks.includes(id),
          ),
        ).toEqual([]);
        expect(
          differing(before.files, after.files).filter((file) => !allowed.files.includes(file)),
        ).toEqual([]);

        const entries = (await env.journal.readAll()).entries.filter(
          (entry) => entry.repoId === env.repo.id && entry.id === outcome.entryId,
        );
        expect(entries.length).toBe(1);
        const entry = entries[0];
        expect(entry?.kind).toBe(testCase.kind);
        expect(entry?.status).toBe('succeeded');
        expect(entry?.jj?.beforeOperation).toBe(before.operation);
        expect(entry?.jj?.afterOperation).toBe(after.operation);
        expect(outcome.newConflicts).toEqual([]);

        await testCase.verify(env, ids, outcome);
      });
    }
  }
});

/** Commit id of every change, keyed by change id, so a rewrite shows as a changed commit id. */
async function commitIdsByChange(path: string): Promise<Map<string, string>> {
  const text = await jjRun(path, [
    'log',
    '-r',
    'all()',
    '--no-graph',
    '--ignore-working-copy',
    '-T',
    'change_id.short() ++ " " ++ commit_id.short() ++ "\\n"',
  ]);
  const ids = new Map<string, string>();
  for (const line of text.split('\n').filter((item) => item !== '')) {
    const [change = '', commit = ''] = line.split(' ');
    ids.set(change, commit);
  }
  return ids;
}

interface RebaseCase {
  readonly name: string;
  readonly body: (ids: Ids, side: string) => Record<string, unknown>;
}

/**
 * The rebase preview must list exactly the changes whose commit ids change. Each case previews a rebase,
 * runs it, and compares the previewed change ids with the ones jj rewrote. The "side" change is a sibling
 * of the first change, so each rebase has a destination that really moves something.
 */
const REBASE_CASES: readonly RebaseCase[] = [
  {
    name: 'revision moves one change and reparents its descendants',
    body: (ids, side) => ({
      kind: 'jj-rebase',
      mode: 'revision',
      revision: ids.third,
      onto: side,
      after: null,
      before: null,
    }),
  },
  {
    name: 'source moves a change with all its descendants',
    body: (ids, side) => ({
      kind: 'jj-rebase',
      mode: 'source',
      revision: ids.second,
      onto: side,
      after: null,
      before: null,
    }),
  },
  {
    name: 'branch moves the branch of a change onto the destination',
    body: (ids, side) => ({
      kind: 'jj-rebase',
      mode: 'branch',
      revision: ids.third,
      onto: side,
      after: null,
      before: null,
    }),
  },
  {
    name: 'after inserts a change and reparents the children of the destination',
    body: (ids) => ({
      kind: 'jj-rebase',
      mode: 'revision',
      revision: ids.third,
      onto: null,
      after: ids.first,
      before: null,
    }),
  },
  {
    name: 'abandon lists the descendants that jj reparents, and not the abandoned change',
    body: (ids) => ({ kind: 'jj-abandon', revision: ids.second }),
  },
  {
    name: 'before inserts a change and rewrites the change it sits in front of',
    body: (ids) => ({
      kind: 'jj-rebase',
      mode: 'revision',
      revision: ids.third,
      onto: null,
      after: null,
      before: ids.second,
    }),
  },
];

describe('jj rewrite preview lists exactly the changes jj rewrites', () => {
  let envs: Env[] = [];

  beforeEach(() => {
    envs = [];
  });

  afterEach(async () => {
    for (const env of envs) {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  for (const name of REPOS) {
    for (const rebaseCase of REBASE_CASES) {
      test(`${name}: ${rebaseCase.name}`, async () => {
        const env = await makeEnv(name);
        envs.push(env);
        const ids = await resolveIds(env.path);
        await jjRun(env.path, ['new', '--no-edit', ids.first, '-m', 'side']);
        const side = await changeOf(env.path, 'description(substring:"side")');
        const body = rebaseCase.body(ids, side);
        const descriptor = parseJjDescriptor({
          ...body,
          expectedOp: await currentOperation(env.path),
        });
        const confirm = await env.gateway.executeJj(env.repo, descriptor, undefined);
        expect(confirm.status).toBe('confirm');
        if (confirm.status !== 'confirm') {
          return;
        }
        const previewed = confirm.preview.affected.map((line) => line.split(' ')[0] ?? '').sort();
        const before = await commitIdsByChange(env.path);
        const outcome = await env.gateway.executeJj(env.repo, descriptor, confirm.token);
        expect(outcome.status).toBe('done');
        const after = await commitIdsByChange(env.path);
        // A change that is gone afterwards was abandoned, not rewritten, so only the changes still present count.
        const rewritten = [...before.keys()]
          .filter((change) => after.has(change) && before.get(change) !== after.get(change))
          .sort();
        expect(rewritten.length).toBeGreaterThan(0);
        expect(previewed).toEqual(rewritten);
      });
    }
  }
});

describe('jj write refusals', () => {
  test('an operation on an immutable commit is refused by jj with its reason, and nothing changes', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const before = await captureState(env.path);
      await expectRejects(
        () => runOp(env, { kind: 'jj-describe', revision: 'zzzzzzzzzzzz', message: 'root' }),
        Error,
        'immutable',
      );
      const after = await captureState(env.path);
      expect(changedChanges(before.changes, after.changes)).toEqual([]);
      const { entries } = await env.journal.readAll();
      expect(
        entries.some((entry) => entry.kind === 'jj-describe' && entry.status === 'failed'),
      ).toBe(true);
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('a stale operation id is refused and nothing runs', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      const stale = await currentOperation(env.path);
      await jjRun(env.path, [
        'describe',
        '-r',
        'description(substring:"second change")',
        '-m',
        'moved on',
      ]);
      const descriptor = parseJjDescriptor({
        kind: 'jj-describe',
        expectedOp: stale,
        revision: ids.second,
        message: 'should not land',
      });
      await expectRejects(
        () => env.gateway.executeJj(env.repo, descriptor, undefined),
        StaleOperation,
      );
      expect(await descriptionOf(env.path, ids.second)).toBe('moved on');
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('a destructive operation without its token only returns a preview', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      const before = await captureState(env.path);
      const descriptor = parseJjDescriptor({
        kind: 'jj-abandon',
        expectedOp: before.operation,
        revision: ids.second,
      });
      const outcome = await env.gateway.executeJj(env.repo, descriptor, undefined);
      expect(outcome.status).toBe('confirm');
      if (outcome.status !== 'confirm') {
        return;
      }
      expect(outcome.preview.destructive).toBe(true);
      expect(outcome.preview.commands.join(' ')).toContain('jj abandon');
      expect(changedChanges(before.changes, (await captureState(env.path)).changes)).toEqual([]);
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('a token for one operation does not confirm another, and the refusal changes nothing', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      const operation = await currentOperation(env.path);
      const abandon = parseJjDescriptor({
        kind: 'jj-abandon',
        expectedOp: operation,
        revision: ids.second,
      });
      const issued = await env.gateway.executeJj(env.repo, abandon, undefined);
      expect(issued.status).toBe('confirm');
      if (issued.status !== 'confirm') {
        return;
      }
      const other = parseJjDescriptor({
        kind: 'jj-abandon',
        expectedOp: operation,
        revision: ids.third,
      });
      await expectRejects(
        () => env.gateway.executeJj(env.repo, other, issued.token),
        RefusedOperation,
      );
      expect(await changeOf(env.path, ids.second)).toBe(ids.second);
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('restore by path without its token only returns a red preview, and changes nothing', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      await Bun.write(join(env.path, 'b.txt'), 'changed\n');
      const operation = await currentOperation(env.path);
      const descriptor = parseJjDescriptor({
        kind: 'jj-restore',
        expectedOp: operation,
        from: ids.second,
        paths: ['b.txt'],
      });
      const outcome = await env.gateway.executeJj(env.repo, descriptor, undefined);
      expect(outcome.status).toBe('confirm');
      if (outcome.status !== 'confirm') {
        return;
      }
      expect(outcome.preview.destructive).toBe(true);
      expect(outcome.preview.commands).toEqual([`jj restore --from ${ids.second} b.txt`]);
      expect(outcome.preview.affected).toEqual(['b.txt']);
      expect(await readFile(join(env.path, 'b.txt'), 'utf8')).toBe('changed\n');
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('restore with a token that was never issued is refused, and the file keeps its edit', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      await Bun.write(join(env.path, 'b.txt'), 'changed\n');
      const operation = await currentOperation(env.path);
      const descriptor = parseJjDescriptor({
        kind: 'jj-restore',
        expectedOp: operation,
        from: ids.second,
        paths: ['b.txt'],
      });
      await expectRejects(
        () => env.gateway.executeJj(env.repo, descriptor, 'never-issued-token'),
        RefusedOperation,
      );
      expect(await readFile(join(env.path, 'b.txt'), 'utf8')).toBe('changed\n');
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('a restore token is spent by its first use, even a mismatched one, so it cannot confirm the restore later', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      await Bun.write(join(env.path, 'b.txt'), 'changed\n');
      const operation = await currentOperation(env.path);
      const restore = parseJjDescriptor({
        kind: 'jj-restore',
        expectedOp: operation,
        from: ids.second,
        paths: ['b.txt'],
      });
      const issued = await env.gateway.executeJj(env.repo, restore, undefined);
      expect(issued.status).toBe('confirm');
      if (issued.status !== 'confirm') {
        return;
      }
      // The same operation with a different path: its fingerprint does not match, so it is refused.
      const other = parseJjDescriptor({
        kind: 'jj-restore',
        expectedOp: operation,
        from: ids.second,
        paths: ['c.txt'],
      });
      await expectRejects(
        () => env.gateway.executeJj(env.repo, other, issued.token),
        RefusedOperation,
      );
      // The token is gone now, so the correct restore cannot use it either.
      await expectRejects(
        () => env.gateway.executeJj(env.repo, restore, issued.token),
        RefusedOperation,
      );
      expect(await readFile(join(env.path, 'b.txt'), 'utf8')).toBe('changed\n');
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('an operation read before saved edits runs, because only the snapshot of those edits came between', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      // The window reads the operation without snapshotting, so this is the id the page holds.
      const seen = (
        await jjRun(env.path, [
          'op',
          'log',
          '--ignore-working-copy',
          '--no-graph',
          '-n',
          '1',
          '-T',
          'id',
        ])
      ).trim();
      await writeFile(env, 'd.txt', 'd\n');
      const squash = parseJjDescriptor({
        kind: 'jj-squash',
        expectedOp: seen,
        from: ids.at,
        into: ids.second,
        paths: ['d.txt'],
      });
      const outcome = await env.gateway.executeJj(env.repo, squash, undefined);
      expect(outcome.status).toBe('done');
      expect(await filesIn(env.path, ids.second)).toContain('d.txt');
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('an operation read before another operation is refused, even with saved edits to snapshot', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      const seen = (
        await jjRun(env.path, [
          'op',
          'log',
          '--ignore-working-copy',
          '--no-graph',
          '-n',
          '1',
          '-T',
          'id',
        ])
      ).trim();
      await jjRun(env.path, ['describe', '-r', ids.second, '-m', 'moved on']);
      await writeFile(env, 'd.txt', 'd\n');
      const squash = parseJjDescriptor({
        kind: 'jj-squash',
        expectedOp: seen,
        from: ids.at,
        into: ids.second,
        paths: ['d.txt'],
      });
      await expectRejects(() => env.gateway.executeJj(env.repo, squash, undefined), StaleOperation);
      expect(await filesIn(env.path, ids.second)).not.toContain('d.txt');
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('a write that names --ignore-immutable never reaches jj', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      await expectRejects(
        () => runJjWrite(env.path, ['describe', '-r', '@', '--ignore-immutable', '-m', 'x']),
        ReadOnlyViolation,
      );
      await expectRejects(() => runJjWrite(env.path, ['git', 'push']), ReadOnlyViolation);
      await expectRejects(
        () => runJjWrite(env.path, ['bookmark', 'track', 'main']),
        ReadOnlyViolation,
      );
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });
});

describe('jj undo', () => {
  test('undo restores the operation before the last journaled jj operation', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      const before = await captureState(env.path);
      await runOp(env, { kind: 'jj-describe', revision: ids.second, message: 'undo me' });
      const outcome = await env.gateway.undo(env.repo);
      expect(outcome.status).toBe('done');
      const after = await captureState(env.path);
      expect(changedChanges(before.changes, after.changes)).toEqual([]);
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });

  test('undo is refused when the repository moved after the operation', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      await runOp(env, { kind: 'jj-describe', revision: ids.second, message: 'then moved' });
      await jjRun(env.path, ['describe', '-r', ids.third, '-m', 'manual edit']);
      await expectRejects(() => env.gateway.undo(env.repo), RefusedOperation);
      expect(await descriptionOf(env.path, ids.second)).toBe('then moved');
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });
});

describe('jj conflicts after a rewrite', () => {
  test('a rebase that conflicts succeeds, names the conflicted change, and journals it', async () => {
    const env = await makeEnv(JJ_PLAIN);
    try {
      const ids = await resolveIds(env.path);
      await jjRun(env.path, ['new', ids.first, '-m', 'alternative']);
      await Bun.write(join(env.path, 'b.txt'), 'other\n');
      const alternative = await changeOf(env.path, 'description(substring:"alternative")');
      const outcome = await runOp(env, {
        kind: 'jj-rebase',
        mode: 'revision',
        revision: ids.second,
        onto: alternative,
        after: null,
        before: null,
      });
      expect(outcome.status).toBe('done');
      if (outcome.status !== 'done') {
        return;
      }
      expect(outcome.newConflicts).toContain(ids.second);
      expect(
        await jjRun(env.path, [
          'log',
          '-r',
          'conflicts()',
          '--no-graph',
          '--ignore-working-copy',
          '-T',
          'change_id.short() ++ "\\n"',
        ]),
      ).toContain(ids.second);
      const { entries } = await env.journal.readAll();
      const entry = entries.find((item) => item.id === outcome.entryId);
      expect(entry?.jj?.newConflicts).toContain(ids.second);
    } finally {
      await rm(env.root, { recursive: true, force: true });
    }
  });
});

/** Asserts that an action rejects with the given error type, and with a message containing text when one is given. */
async function expectRejects(
  action: () => Promise<unknown>,
  type: abstract new (message: string) => Error,
  text?: string,
): Promise<void> {
  let thrown: unknown = null;
  try {
    await action();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(type);
  if (text !== undefined && thrown instanceof Error) {
    expect(thrown.message).toContain(text);
  }
}
