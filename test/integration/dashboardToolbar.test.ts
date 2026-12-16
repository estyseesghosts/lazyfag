/** The dashboard toolbar's monitor actions and the scan line, over HTTP. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7792;
const ORIGIN = `http://127.0.0.1:${PORT}`;

function get(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { host: `127.0.0.1:${PORT}` } });
}

function post(path: string, token: string | null): Request {
  const headers: Record<string, string> = {
    host: `127.0.0.1:${PORT}`,
    origin: ORIGIN,
    'content-type': 'application/json',
  };
  if (token !== null) {
    headers['x-csrf-token'] = token;
  }
  return new Request(`${ORIGIN}${path}`, { method: 'POST', headers, body: '{}' });
}

describe('dashboard toolbar', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-toolbar-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-toolbar-cache-'));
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

  test('the toolbar offers the three monitor actions', async () => {
    const markup = await (await handleRequest(get('/'), state)).text();
    expect(markup).toContain('data-monitor="rescan">Rescan</button>');
    expect(markup).toContain('data-monitor="measure">Measure sizes</button>');
    expect(markup).toContain('data-monitor="build-dirs">Build dirs</button>');
  });

  test('the status line says when the repositories were last scanned', async () => {
    expect(state.monitor.lastScanAt()).not.toBeNull();
    const markup = await (await handleRequest(get('/'), state)).text();
    expect(markup).toContain('data-scan-status>scanned just now</span>');
    expect(markup).toContain('data-repo-total="');
  });

  test('each monitor action is queued by a POST that carries the page token', async () => {
    const page = await (await handleRequest(get('/'), state)).text();
    const token = /name="csrf-token" content="([^"]+)"/.exec(page)?.[1] ?? '';
    expect(token.length).toBeGreaterThan(0);
    for (const action of ['rescan', 'measure', 'build-dirs']) {
      const response = await handleRequest(post(`/api/monitor/${action}`, token), state);
      expect(response.status).toBe(202);
    }
  });

  test('a monitor action without the token is refused', async () => {
    const response = await handleRequest(post('/api/monitor/measure', null), state);
    expect(response.status).toBe(403);
  });

  test('a monitor action is never accepted over GET', async () => {
    const response = await handleRequest(get('/api/monitor/measure'), state);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });
});
