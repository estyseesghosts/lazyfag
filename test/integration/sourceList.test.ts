/**
 * The repository window's source list: branches and remotes are listed on
 * every view, read-only, with no links that could change the view.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7791;

function get(path: string): Request {
  return new Request(`http://127.0.0.1:${PORT}${path}`, {
    headers: { host: `127.0.0.1:${PORT}` },
  });
}

describe('source list branches and remotes', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-source-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-source-cache-'));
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

  test('a git window lists its branch as read-only and its remote with the owner', async () => {
    const markup = await (await handleRequest(get('/repos/alpha-git/status'), state)).text();
    const nav = markup.slice(markup.indexOf('aria-label="Repository views"'));
    const sourceNav = nav.slice(0, nav.indexOf('</nav>'));
    expect(sourceNav).toContain('>Branches</p>');
    expect(sourceNav).toContain('>Remotes</p>');
    expect(sourceNav).toContain('class="source-item is-current"><span>main</span>');
    expect(sourceNav).toContain('<span>origin</span><span class="trail">estyseesghosts</span>');
    // Branch and remote rows are not links, so they never change the view.
    expect(sourceNav).not.toContain('href="/repos/alpha-git/status?branch');
    expect(sourceNav.includes('<a class="source-link" href="/repos/alpha-git/refs"')).toBe(true);
  });

  test('the sections appear on every view, not only status', async () => {
    const markup = await (await handleRequest(get('/repos/alpha-git/log'), state)).text();
    expect(markup).toContain('>Branches</p>');
    expect(markup).toContain('<span>main</span>');
  });

  test('a jj window labels its bookmarks as bookmarks', async () => {
    const markup = await (await handleRequest(get('/repos/beta-jj/refs'), state)).text();
    expect(markup).toContain('>Bookmarks</p>');
    expect(markup).not.toContain('>Branches</p>');
  });
});
