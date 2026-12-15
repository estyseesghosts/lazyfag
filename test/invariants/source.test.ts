/** Runs the static invariants over the real source tree. */
import { describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkSources, type SourceFile } from './check.ts';

const PROJECT_ROOT = join(import.meta.dir, '..', '..');

async function sourceFiles(): Promise<SourceFile[]> {
  const entries = await readdir(join(PROJECT_ROOT, 'src'), { recursive: true });
  const files: SourceFile[] = [];
  for (const entry of entries) {
    if (!entry.endsWith('.ts')) {
      continue;
    }
    const path = `src/${entry.split('\\').join('/')}`;
    const text = await readFile(join(PROJECT_ROOT, 'src', entry), 'utf8');
    files.push({ path, text });
  }
  return files;
}

describe('source invariants', () => {
  test('layer boundaries and exclusive APIs hold', async () => {
    const findings = checkSources(await sourceFiles());
    expect(findings).toEqual([]);
  });
});
