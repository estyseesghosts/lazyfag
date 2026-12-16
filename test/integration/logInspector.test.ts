/**
 * The log inspector: the selected commit's message, size and parent, for git
 * and jj repositories, over HTTP against the fixture repositories.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { parseGitNumstat } from '../../src/vcs/git/views.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7790;
const ORIGIN = `http://127.0.0.1:${PORT}`;

function get(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { host: `127.0.0.1:${PORT}` } });
}

describe('parseGitNumstat', () => {
  test('sums counts and counts binary files as files with no lines', () => {
    expect(parseGitNumstat('3\t1\ta.ts\n-\t-\timg.png\n\n')).toEqual({
      files: 2,
      additions: 3,
      deletions: 1,
    });
    expect(parseGitNumstat('')).toEqual({ files: 0, additions: 0, deletions: 0 });
  });
});

describe('log inspector over HTTP', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-inspector-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-inspector-cache-'));
    await buildFixtures(join(root, 'repos'));
    const config: AppConfig = {
      root: join(root, 'repos'),
      port: PORT,
      maxDepth: 6,
      cacheDir,
      journalDir: join(cacheDir, 'journal'),
      identity: { emails: ['jules@foxtails.me'], githubLogins: ['estyseesghosts'] },
    };
    state = await createState(config);
    await refreshOwnership(state);
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('a git log shows the first commit by default, with its size and parent', async () => {
    const markup = await (await handleRequest(get('/repos/alpha-git/log'), state)).text();
    expect(markup).toContain('class="inspector"');
    expect(markup).toContain('Commit ');
    expect(markup).toContain('1 file, +1 -0.');
    expect(markup).toContain('Parent ');
    expect(markup).toContain('aria-current="true"');
  });

  test('a requested commit is the one the inspector shows', async () => {
    const list = await (await handleRequest(get('/repos/alpha-git/log'), state)).text();
    const ids = [...list.matchAll(/commit=([0-9a-f]{40})"/g)].map((match) => match[1] ?? '');
    const oldest = ids[ids.length - 1];
    expect(oldest).toBeDefined();
    const markup = await (
      await handleRequest(get(`/repos/alpha-git/log?commit=${oldest}`), state)
    ).text();
    expect(markup).toContain(`Commit ${oldest?.slice(0, 7)}`);
    expect(markup).toContain('first');
    expect(markup).not.toContain('Parent ');
  });

  test('a jj log shows the change id and the change size', async () => {
    const markup = await (await handleRequest(get('/repos/beta-jj/log'), state)).text();
    expect(markup).toContain('Change ');
    expect(markup).toContain('class="inspector"');
  });
});
