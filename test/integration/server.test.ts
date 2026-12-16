/** Request handling against a fixture root. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7777;

interface ApiRepo {
  readonly id: string;
  readonly ownership: { readonly verdict: string };
}

function isApiRepo(value: unknown): value is ApiRepo {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('id' in value) || typeof value.id !== 'string') {
    return false;
  }
  if (!('ownership' in value) || typeof value.ownership !== 'object' || value.ownership === null) {
    return false;
  }
  return 'verdict' in value.ownership && typeof value.ownership.verdict === 'string';
}

function request(
  path: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request(`http://127.0.0.1:${PORT}${path}`, {
    method: options.method ?? 'GET',
    headers: { host: `127.0.0.1:${PORT}`, ...options.headers },
  });
}

describe('handleRequest', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-server-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-server-cache-'));
    await buildFixtures(root);
    const config: AppConfig = {
      root,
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

  test('serves the dashboard with repositories and ownership', async () => {
    const response = await handleRequest(request('/'), state);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const body = await response.text();
    expect(body).toContain('alpha-git');
    expect(body).toContain('mine');
    expect(body).toContain('zeta-bare.git');
  });

  test('serves the JSON repository list', async () => {
    const response = await handleRequest(request('/api/repos'), state);
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(Array.isArray(body)).toBe(true);
    const repos: unknown[] = Array.isArray(body) ? body : [];
    expect(repos.length).toBe(8);
    const alpha = repos.filter(isApiRepo).find((repo) => repo.id === 'alpha-git');
    expect(alpha?.ownership.verdict).toBe('mine');
  });

  test('serves the stylesheet', async () => {
    const response = await handleRequest(request('/assets/app.css'), state);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/css');
  });

  test('serves the write client as a script from this origin', async () => {
    const response = await handleRequest(request('/assets/writes.js'), state);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/javascript');
    expect(await response.text()).toContain('X-CSRF-Token');
  });

  test('every page carries the CSRF token that the write routes check', async () => {
    for (const path of ['/', '/repos/alpha-git/status']) {
      const response = await handleRequest(request(path), state);
      const markup = await response.text();
      const match = /<meta name="csrf-token" content="([^"]+)">/.exec(markup);
      expect(match?.[1]).toBe(state.csrfToken);
    }
  });

  test('serves the design tokens and the vendored Geist fonts from this origin', async () => {
    const tokens = await handleRequest(request('/assets/tokens.css'), state);
    expect(tokens.status).toBe(200);
    expect(tokens.headers.get('content-type')).toContain('text/css');
    for (const path of [
      '/assets/fonts/Geist-VariableFont_wght.ttf',
      '/assets/fonts/GeistMono-VariableFont_wght.ttf',
    ]) {
      const font = await handleRequest(request(path), state);
      expect(font.status).toBe(200);
      expect(font.headers.get('content-type')).toBe('font/ttf');
      expect((await font.arrayBuffer()).byteLength).toBeGreaterThan(100_000);
    }
  });

  test('does not serve files that are not in the asset list', async () => {
    const response = await handleRequest(request('/assets/fonts/OFL.txt'), state);
    expect(response.status).toBe(404);
    const traversal = await handleRequest(request('/assets/../config.ts'), state);
    expect(traversal.status).toBe(404);
  });

  test('serves a health check', async () => {
    const response = await handleRequest(request('/healthz'), state);
    expect(await response.text()).toBe('ok');
  });

  test('returns 404 for unknown paths', async () => {
    expect((await handleRequest(request('/nope'), state)).status).toBe(404);
  });

  test('rejects a foreign Host header', async () => {
    const response = await handleRequest(
      request('/', { headers: { host: 'evil.example' } }),
      state,
    );
    expect(response.status).toBe(421);
  });

  test('rejects cross-site requests', async () => {
    const response = await handleRequest(
      request('/', { headers: { 'sec-fetch-site': 'cross-site' } }),
      state,
    );
    expect(response.status).toBe(403);
  });

  test('rejects non-read methods', async () => {
    const response = await handleRequest(request('/', { method: 'POST' }), state);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });

  test('HEAD responses carry no body', async () => {
    const response = await handleRequest(request('/', { method: 'HEAD' }), state);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
  });
});
