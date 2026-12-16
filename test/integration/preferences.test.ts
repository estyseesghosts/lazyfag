/**
 * The Appearance preference over HTTP: the root element carries the stored
 * choice on the first paint, the Preferences page shows it, and the choice is
 * saved by a CSRF-checked POST that sets a cookie.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7793;
const ORIGIN = `http://127.0.0.1:${PORT}`;

function get(path: string, cookie?: string): Request {
  const headers: Record<string, string> = { host: `127.0.0.1:${PORT}` };
  if (cookie !== undefined) {
    headers.cookie = cookie;
  }
  return new Request(`${ORIGIN}${path}`, { headers });
}

function post(path: string, body: string, token: string | null): Request {
  const headers: Record<string, string> = {
    host: `127.0.0.1:${PORT}`,
    origin: ORIGIN,
    'content-type': 'application/json',
  };
  if (token !== null) {
    headers['x-csrf-token'] = token;
  }
  return new Request(`${ORIGIN}${path}`, { method: 'POST', headers, body });
}

describe('appearance preference over HTTP', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-prefs-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-prefs-cache-'));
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

  test('the first paint carries the stored choice, and System with no cookie', async () => {
    const dark = await (await handleRequest(get('/', 'lazyfag-appearance=dark'), state)).text();
    expect(dark).toContain('<html lang="en" data-appearance="dark">');
    const none = await (await handleRequest(get('/'), state)).text();
    expect(none).toContain('<html lang="en" data-appearance="system">');
    const repo = await (
      await handleRequest(get('/repos/alpha-git/status', 'lazyfag-appearance=light'), state)
    ).text();
    expect(repo).toContain('data-appearance="light"');
  });

  test('the Preferences page offers System, Light and Dark, with the stored one chosen', async () => {
    const markup = await (
      await handleRequest(get('/preferences', 'lazyfag-appearance=light'), state)
    ).text();
    expect(markup).toContain('>Appearance</legend>');
    expect(markup).toContain('value="system"');
    expect(markup).toContain('value="light" checked');
    expect(markup).not.toContain('value="dark" checked');
    expect(markup).toContain('data-appearance="light"');
    expect(markup).toContain('/assets/preferences.js');
  });

  test('the dashboard links to Preferences from its toolbar', async () => {
    const markup = await (await handleRequest(get('/'), state)).text();
    expect(markup).toContain('<a class="tool" href="/preferences">Preferences</a>');
  });

  test('a CSRF-checked POST stores each value in a cookie', async () => {
    const page = await (await handleRequest(get('/preferences'), state)).text();
    const token = /name="csrf-token" content="([^"]+)"/.exec(page)?.[1] ?? '';
    for (const value of ['system', 'light', 'dark']) {
      const response = await handleRequest(
        post('/api/preferences/appearance', JSON.stringify({ appearance: value }), token),
        state,
      );
      expect(response.status).toBe(200);
      const cookie = response.headers.get('set-cookie') ?? '';
      expect(cookie.startsWith(`lazyfag-appearance=${value};`)).toBe(true);
      expect(cookie).toContain('HttpOnly');
    }
  });

  test('an unknown value is refused with 400 and no cookie', async () => {
    const page = await (await handleRequest(get('/preferences'), state)).text();
    const token = /name="csrf-token" content="([^"]+)"/.exec(page)?.[1] ?? '';
    const response = await handleRequest(
      post('/api/preferences/appearance', JSON.stringify({ appearance: 'purple' }), token),
      state,
    );
    expect(response.status).toBe(400);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  test('the write without the CSRF token is refused, and GET never sets the cookie', async () => {
    const refused = await handleRequest(
      post('/api/preferences/appearance', JSON.stringify({ appearance: 'dark' }), null),
      state,
    );
    expect(refused.status).toBe(403);
    expect(refused.headers.get('set-cookie')).toBeNull();
    const read = await handleRequest(get('/preferences?appearance=dark'), state);
    expect(read.headers.get('set-cookie')).toBeNull();
    const wrongMethod = await handleRequest(get('/api/preferences/appearance'), state);
    expect(wrongMethod.status).toBe(405);
  });
});
