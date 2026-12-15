/** Configuration precedence and validation. */
import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../../src/config.ts';

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'lazyfag-config-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('parseConfig', () => {
  test('--help returns null', async () => {
    expect(await parseConfig(['--help'])).toBeNull();
  });

  test('cli flags win over the config file', async () => {
    await withTempDir(async (dir) => {
      const configPath = join(dir, 'config.json');
      await writeFile(
        configPath,
        JSON.stringify({
          root: '/from-file',
          port: 7000,
          maxDepth: 3,
          cacheDir: join(dir, 'cache'),
          me: ['file@example.com'],
          githubOwner: ['file-owner'],
        }),
      );
      const config = await parseConfig([
        '--config',
        configPath,
        '--root',
        '/from-cli',
        '--port',
        '8080',
        '--me',
        'cli@example.com',
        '--github-owner',
        'cli-owner',
      ]);
      expect(config?.root).toBe('/from-cli');
      expect(config?.port).toBe(8080);
      expect(config?.maxDepth).toBe(3);
      expect(config?.identity.emails).toEqual(['cli@example.com']);
      expect(config?.identity.githubLogins).toEqual(['cli-owner']);
    });
  });

  test('defaults apply without cli or file', async () => {
    await withTempDir(async (dir) => {
      const config = await parseConfig(['--config', join(dir, 'missing.json')]);
      expect(config?.port).toBe(7777);
      expect(config?.maxDepth).toBe(6);
      expect(config?.identity.emails).toContain('jules@foxtails.me');
      expect(config?.identity.githubLogins).toContain('estyseesghosts');
    });
  });

  test('rejects a non-numeric port', async () => {
    await withTempDir(async (dir) => {
      let caught: unknown;
      try {
        await parseConfig(['--config', join(dir, 'missing.json'), '--port', 'eighty']);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
    });
  });

  test('rejects malformed config json', async () => {
    await withTempDir(async (dir) => {
      const configPath = join(dir, 'config.json');
      await writeFile(configPath, '{ not json');
      let caught: unknown;
      try {
        await parseConfig(['--config', configPath]);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
    });
  });
});
