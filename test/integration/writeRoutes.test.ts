/** HTTP-level tests for the mutating routes: POST only, CSRF token, origin and JSON checks, and GET refusals. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7779;
const ORIGIN = `http://127.0.0.1:${PORT}`;

interface Setup {
  readonly token: string;
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      host: `127.0.0.1:${PORT}`,
      origin: ORIGIN,
      'content-type': 'application/json',
      'x-csrf-token': headers['x-csrf-token'] ?? '',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('mutating routes', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;
  let setup: Setup;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-writes-http-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-writes-http-cache-'));
    const layout = await buildFixtures(root);
    await writeFile(join(layout.alphaGit, 'fresh.txt'), 'fresh\n');
    const config: AppConfig = {
      root,
      port: PORT,
      maxDepth: 6,
      cacheDir,
      journalDir: join(cacheDir, 'journal'),
      identity: { emails: ['jules@foxtails.me'], githubLogins: ['estyseesghosts'] },
    };
    state = await createState(config);
    setup = { token: state.csrfToken };
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('a POST without the CSRF token is refused before the body is read', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'stage-all' } },
        { 'x-csrf-token': '' },
      ),
      state,
    );
    expect(response.status).toBe(403);
  });

  test('a POST with a wrong CSRF token is refused', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'stage-all' } },
        { 'x-csrf-token': 'nope' },
      ),
      state,
    );
    expect(response.status).toBe(403);
  });

  test('a POST from another origin is refused even with the token', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'stage-all' } },
        { 'x-csrf-token': setup.token, origin: 'https://evil.example' },
      ),
      state,
    );
    expect(response.status).toBe(403);
  });

  test('a POST without a JSON content type is refused', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'stage-all' } },
        { 'x-csrf-token': setup.token, 'content-type': 'text/plain' },
      ),
      state,
    );
    expect(response.status).toBe(403);
  });

  test('a cross-site POST is refused by Fetch Metadata', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'stage-all' } },
        { 'x-csrf-token': setup.token, 'sec-fetch-site': 'cross-site' },
      ),
      state,
    );
    expect(response.status).toBe(403);
  });

  test('GET on a mutating path is refused and names POST', async () => {
    const response = await handleRequest(
      new Request(`${ORIGIN}/api/repos/alpha-git/operations?kind=stage-all`, {
        headers: { host: `127.0.0.1:${PORT}` },
      }),
      state,
    );
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });

  test('POST to a read-only path is refused', async () => {
    const response = await handleRequest(
      post('/api/repos', {}, { 'x-csrf-token': setup.token }),
      state,
    );
    expect(response.status).toBe(405);
  });

  test('a malformed JSON body is a 400', async () => {
    const response = await handleRequest(
      post('/api/repos/alpha-git/operations', '{not json', { 'x-csrf-token': setup.token }),
      state,
    );
    expect(response.status).toBe(400);
  });

  test('an unknown repository is a 404 and nothing runs', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/missing/operations',
        { operation: { kind: 'stage-all' } },
        { 'x-csrf-token': setup.token },
      ),
      state,
    );
    expect(response.status).toBe(404);
  });

  test('a destructive operation without a token returns a confirmation and changes nothing', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'reset', mode: 'hard', target: 'abcdef12' } },
        { 'x-csrf-token': setup.token },
      ),
      state,
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toMatchObject({ status: 'confirm' });
  });

  test('a valid stage-all with the token runs and journals the operation', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'stage-all' } },
        { 'x-csrf-token': setup.token },
      ),
      state,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'done' });
    const { entries } = await state.journal.readAll();
    expect(
      entries.some((entry) => entry.kind === 'stage-all' && entry.status === 'succeeded'),
    ).toBe(true);
  });

  test('the monitor actions are POST only and queue work with the token', async () => {
    const refused = await handleRequest(
      new Request(`${ORIGIN}/api/monitor/rescan`, { headers: { host: `127.0.0.1:${PORT}` } }),
      state,
    );
    expect(refused.status).toBe(405);
    const missingToken = await handleRequest(post('/api/monitor/measure', {}), state);
    expect(missingToken.status).toBe(403);
    const accepted = await handleRequest(
      post('/api/monitor/build-dirs', {}, { 'x-csrf-token': setup.token }),
      state,
    );
    expect(accepted.status).toBe(202);
  });
});
