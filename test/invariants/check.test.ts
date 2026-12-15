/** Self-test: the invariant checker must catch planted violations. */
import { describe, expect, test } from 'bun:test';
import { checkSources, type SourceFile } from './check.ts';

function rulesOf(files: readonly SourceFile[]): string[] {
  return checkSources(files).map((finding) => finding.rule);
}

describe('checkSources', () => {
  test('accepts a clean file', () => {
    expect(
      rulesOf([
        {
          path: 'src/domain/repo.ts',
          text: "import type { Ownership } from './ownership.ts';\nexport const x = 1;\n",
        },
      ]),
    ).toEqual([]);
  });

  test('catches spawning outside the exec gateway', () => {
    expect(rulesOf([{ path: 'src/web/bad.ts', text: 'Bun.spawn({});\n' }])).toContain('spawn');
  });

  test('catches child_process outside the exec gateway', () => {
    expect(
      rulesOf([
        { path: 'src/server/bad.ts', text: "import { spawn } from 'node:child_process';\n" },
      ]),
    ).toContain('spawn');
  });

  test('catches filesystem writes outside storage', () => {
    expect(
      rulesOf([
        {
          path: 'src/vcs/bad.ts',
          text: "import { writeFile } from 'node:fs/promises';\nwriteFile('a', 'b');\n",
        },
      ]),
    ).toContain('fs-write');
  });

  test('allows filesystem writes in storage', () => {
    expect(
      rulesOf([
        {
          path: 'src/storage/ok.ts',
          text: "import { writeFile } from 'node:fs/promises';\nwriteFile('a', 'b');\n",
        },
      ]),
    ).toEqual([]);
  });

  test('catches fetch outside github', () => {
    expect(rulesOf([{ path: 'src/vcs/bad.ts', text: "fetch('http://x');\n" }])).toContain('fetch');
  });

  test('catches process.env outside the exec gateway', () => {
    expect(rulesOf([{ path: 'src/domain/bad.ts', text: 'process.env.PATH;\n' }])).toContain(
      'process-env',
    );
  });

  test('catches a forbidden layer import', () => {
    expect(
      rulesOf([{ path: 'src/web/bad.ts', text: "import { runGitRead } from '../vcs/exec.ts';\n" }]),
    ).toContain('layer');
  });

  test('catches a layer cycle', () => {
    expect(
      rulesOf([
        { path: 'src/web/a.ts', text: "import { x } from '../server/x.ts';\n" },
        { path: 'src/server/x.ts', text: "import { y } from '../web/a.ts';\n" },
      ]),
    ).toContain('cycle');
  });
});

describe('checkSources monitoring and purity rules', () => {
  test('accepts monitoring importing the layers below it', () => {
    expect(
      rulesOf([
        {
          path: 'src/monitoring/ok.ts',
          text: "import { x } from '../vcs/git/read.ts';\nimport { y } from '../storage/cache.ts';\n",
        },
      ]),
    ).toEqual([]);
  });

  test('catches monitoring importing the server', () => {
    expect(
      rulesOf([
        { path: 'src/monitoring/bad.ts', text: "import { s } from '../server/state.ts';\n" },
      ]),
    ).toContain('layer');
  });

  test('catches node imports in the pure domain layer', () => {
    expect(
      rulesOf([
        { path: 'src/domain/bad.ts', text: "import { readFile } from 'node:fs/promises';\n" },
      ]),
    ).toContain('pure');
  });

  test('catches file writes from the monitoring layer', () => {
    expect(
      rulesOf([
        {
          path: 'src/monitoring/bad.ts',
          text: "import { writeFile } from 'node:fs/promises';\nwriteFile('a', 'b');\n",
        },
      ]),
    ).toContain('fs-write');
  });
});
