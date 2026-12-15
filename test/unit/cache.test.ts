/** The JSON cache: misses instead of errors, and keys that never collide on disk. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonCache } from '../../src/storage/cache.ts';

function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}

describe('JsonCache', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'lazyfag-cache-unit-'));
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('round-trips a value through a fresh instance', async () => {
    const cache = new JsonCache(join(directory, 'roundtrip'));
    await cache.set('size/alpha', 42);
    const reopened = new JsonCache(join(directory, 'roundtrip'));
    expect(await reopened.get('size/alpha', isNumber)).toBe(42);
  });

  test('keys that differ only in punctuation do not share an entry', async () => {
    const cache = new JsonCache(join(directory, 'collide'));
    await cache.set('ownership/a/b', 1);
    await cache.set('ownership/a_b', 2);
    expect(await cache.get('ownership/a/b', isNumber)).toBe(1);
    expect(await cache.get('ownership/a_b', isNumber)).toBe(2);
  });

  test('a missing entry is a miss', async () => {
    const cache = new JsonCache(join(directory, 'missing'));
    expect(await cache.get('nothing', isNumber)).toBeUndefined();
  });

  test('corrupt JSON is a miss', async () => {
    const cache = new JsonCache(join(directory, 'corrupt'));
    await cache.set('k', 1);
    const [file] = await readdir(join(directory, 'corrupt'));
    expect(file).toBeDefined();
    await writeFile(join(directory, 'corrupt', file ?? ''), '{not json');
    expect(await cache.get('k', isNumber)).toBeUndefined();
  });

  test('a value failing validation is a miss', async () => {
    const cache = new JsonCache(join(directory, 'invalid'));
    await cache.set('k', 'text');
    expect(await cache.get('k', isNumber)).toBeUndefined();
  });

  test('an entry filed under another key is a miss', async () => {
    const cache = new JsonCache(join(directory, 'wrong-key'));
    await cache.set('original', 7);
    const [file] = await readdir(join(directory, 'wrong-key'));
    await writeFile(
      join(directory, 'wrong-key', file ?? ''),
      JSON.stringify({ key: 'someone-else', value: 7 }),
    );
    expect(await cache.get('original', isNumber)).toBeUndefined();
  });
});
