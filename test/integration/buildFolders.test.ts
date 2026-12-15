/** The build-folder walk and tree sizing on a fixture tree with known byte totals. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { findBuildFolders } from '../../src/monitoring/buildFolders.ts';
import { measureTree } from '../../src/monitoring/sizes.ts';
import { buildMonitoringTree, EXPECTED_BUILD_FOLDERS } from '../fixtures/monitoring.ts';

const NEVER_ABORTED = new AbortController().signal;

describe('findBuildFolders', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-build-'));
    await buildMonitoringTree(root);
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('reports each build folder once, with its kind', async () => {
    const search = await findBuildFolders(
      root,
      { maxDepth: 0, includeWeakInSourceDirectory: false },
      NEVER_ABORTED,
    );
    const found = search.candidates.map((candidate) => relative(root, candidate.path)).sort();
    expect(found).toEqual([...EXPECTED_BUILD_FOLDERS]);
    const kinds = Object.fromEntries(
      search.candidates.map((candidate) => [relative(root, candidate.path), candidate.kind]),
    );
    expect(kinds['tree-node/node_modules']).toBe('Node dependencies');
    expect(kinds['tree-node/dist']).toBe('Node / web');
    expect(kinds['tree-rust/target']).toBe('Cargo (Rust)');
    expect(kinds['tree-cmake/build']).toBe('CMake (C/C++)');
  });

  test('never reports a build folder nested inside another one', async () => {
    const search = await findBuildFolders(
      root,
      { maxDepth: 0, includeWeakInSourceDirectory: false },
      NEVER_ABORTED,
    );
    expect(search.candidates.some((candidate) => candidate.path.includes('/build/out.o'))).toBe(
      false,
    );
    expect(search.candidates.some((candidate) => candidate.path.endsWith('/release/build'))).toBe(
      false,
    );
  });

  test('a weak name under src is source, unless the include flag is set', async () => {
    const plain = await findBuildFolders(
      root,
      { maxDepth: 0, includeWeakInSourceDirectory: false },
      NEVER_ABORTED,
    );
    expect(plain.candidates.some((candidate) => candidate.path.endsWith('src/bin'))).toBe(false);
    const included = await findBuildFolders(
      root,
      { maxDepth: 0, includeWeakInSourceDirectory: true },
      NEVER_ABORTED,
    );
    expect(included.candidates.some((candidate) => candidate.path.endsWith('src/bin'))).toBe(true);
  });

  test('symbolic links are counted, never followed, and never reported', async () => {
    const search = await findBuildFolders(
      root,
      { maxDepth: 0, includeWeakInSourceDirectory: false },
      NEVER_ABORTED,
    );
    expect(search.skippedLinkCount).toBe(2);
    expect(search.candidates.some((candidate) => candidate.path.includes('tree-link'))).toBe(false);
    expect(search.errorCount).toBe(0);
  });

  test('a depth limit stops the search before deeper build folders', async () => {
    const shallow = await findBuildFolders(
      root,
      { maxDepth: 1, includeWeakInSourceDirectory: false },
      NEVER_ABORTED,
    );
    expect(shallow.candidates).toEqual([]);
  });

  test('an aborted search throws instead of returning a partial list', async () => {
    const controller = new AbortController();
    controller.abort();
    let caught: unknown;
    try {
      await findBuildFolders(
        root,
        { maxDepth: 0, includeWeakInSourceDirectory: false },
        controller.signal,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
  });
});

describe('measureTree', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-size-'));
    await buildMonitoringTree(root);
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('sums exact file lengths and counts files', async () => {
    const measure = await measureTree(join(root, 'tree-node', 'node_modules'), NEVER_ABORTED);
    expect(measure.bytes).toBe(1500);
    expect(measure.files).toBe(2);
    expect(measure.latestMtimeMs).not.toBeNull();
  });

  test('a build folder nested in a bigger one is part of its parent total', async () => {
    const measure = await measureTree(join(root, 'tree-rust', 'target'), NEVER_ABORTED);
    expect(measure.bytes).toBe(2400);
  });

  test('a symlinked tree is recorded as skipped, not counted', async () => {
    const measure = await measureTree(join(root, 'tree-link'), NEVER_ABORTED);
    expect(measure.bytes).toBe(0);
    expect(measure.skippedLinkCount).toBe(2);
  });

  test('top-level names in the skip set are ignored only at the root', async () => {
    const skipped = await measureTree(root, NEVER_ABORTED, new Set(['tree-node']));
    const full = await measureTree(root, NEVER_ABORTED);
    expect(full.bytes - skipped.bytes).toBe(1500 + 300 + 2 + 0);
  });

  test('an empty directory reports no latest mtime', async () => {
    const empty = join(root, 'empty');
    await Bun.write(join(empty, '.keep'), '');
    await rm(join(empty, '.keep'));
    const measure = await measureTree(empty, NEVER_ABORTED);
    expect(measure.files).toBe(0);
    expect(measure.latestMtimeMs).toBeNull();
  });
});
