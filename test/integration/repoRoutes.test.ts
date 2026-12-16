/** Repository window routes and the evolog endpoint, against fixture repositories. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { readJjLog } from '../../src/vcs/jj/views.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7778;

function request(path: string, method = 'GET'): Request {
  return new Request(`http://127.0.0.1:${PORT}${path}`, {
    method,
    headers: { host: `127.0.0.1:${PORT}` },
  });
}

describe('repository window routes', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-repo-routes-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-repo-routes-cache-'));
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
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('the git window opens on status with the window markup and only the git write controls', async () => {
    const response = await handleRequest(request('/repos/alpha-git/status'), state);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('class="win is-key"');
    expect(body).toContain('aria-current="page"');
    expect(body).toContain('Writes go through lazyfag');
    expect(body).not.toMatch(/<form[^>]*method="post"/i);
    expect(body).not.toMatch(/>\s*(Push|Pull|Fetch)\s*</);
  });

  test('the log view lists commits newest first with graph markup and a you marker', async () => {
    const body = await (await handleRequest(request('/repos/alpha-git/log'), state)).text();
    expect(body).toContain('<svg class="graph"');
    const table = body.slice(body.indexOf('<table class="table log-table"'));
    expect(table.indexOf('third')).toBeLessThan(table.indexOf('first'));
    expect(table).toContain('<span class="muted">you</span>');
  });

  test('the jj window reads through jj and lists its change ids', async () => {
    const body = await (await handleRequest(request('/repos/beta-jj/log'), state)).text();
    expect(body).toContain('jj</span>');
    expect(body).toContain('>Change<');
    expect(body).toContain('second');
  });

  test('the operation log is a jj feature and says so for git', async () => {
    const body = await (await handleRequest(request('/repos/alpha-git/operations'), state)).text();
    expect(body).toContain('The operation log is a jj feature');
  });

  test('the jj operation log lists operations with the head marked current', async () => {
    const body = await (await handleRequest(request('/repos/beta-jj/operations'), state)).text();
    expect(body).toContain('is-current');
    expect(body).toContain('>current<');
  });

  test('the diff view lists files and returns a patch only for a file that is in the list', async () => {
    const listing = await (await handleRequest(request('/repos/alpha-git/diff'), state)).text();
    expect(listing).toContain('Choose a file to see its patch');
    const unknown = await (
      await handleRequest(request('/repos/alpha-git/diff?file=../../etc/passwd'), state)
    ).text();
    expect(unknown).toContain('Choose a file to see its patch');
  });

  test('a revision that is not an id is ignored, and the default source is used', async () => {
    const body = await (
      await handleRequest(request('/repos/alpha-git/diff?rev=--all'), state)
    ).text();
    expect(body).toContain('Choose a file');
    expect(body).not.toContain('--all');
  });

  test('refs and worktrees render their views', async () => {
    const refs = await (await handleRequest(request('/repos/alpha-git/refs'), state)).text();
    expect(refs).toContain('main (current)');
    const worktrees = await (
      await handleRequest(request('/repos/alpha-git/worktrees'), state)
    ).text();
    expect(worktrees).toContain('No other worktrees or workspaces');
  });

  test('an unknown repository, an unknown view and a traversal attempt are all 404', async () => {
    expect((await handleRequest(request('/repos/nope/status'), state)).status).toBe(404);
    expect((await handleRequest(request('/repos/alpha-git/secrets'), state)).status).toBe(404);
    expect((await handleRequest(request('/repos/..%2F..%2Fetc/status'), state)).status).toBe(404);
  });

  test('HEAD on a window is allowed and POST is refused', async () => {
    expect((await handleRequest(request('/repos/alpha-git/status', 'HEAD'), state)).status).toBe(
      200,
    );
    expect((await handleRequest(request('/repos/alpha-git/status', 'POST'), state)).status).toBe(
      405,
    );
  });

  test('the evolog endpoint returns JSON for a jj change and refuses a bad change id', async () => {
    const log = await readJjLog(
      join(root, 'beta-jj'),
      { offset: 0, limit: 1, isMine: () => true },
      {
        signal: new AbortController().signal,
      },
    );
    const change = log.entries[0]?.changeId ?? '';
    const response = await handleRequest(
      request(`/api/repos/beta-jj/evolog?change=${change}`),
      state,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(Array.isArray(await response.json())).toBe(true);
    expect(
      (await handleRequest(request('/api/repos/beta-jj/evolog?change=-n'), state)).status,
    ).toBe(404);
    expect(
      (await handleRequest(request('/api/repos/alpha-git/evolog?change=kkkkllll'), state)).status,
    ).toBe(404);
  });
});
