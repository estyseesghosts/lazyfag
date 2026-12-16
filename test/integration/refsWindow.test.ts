/**
 * The repository window's Refs and Stashes surfaces, over HTTP: the Stashes
 * source section, the branch and stash rows, and the controls each one offers.
 * Each describe block builds its own fixture so the flows stay independent.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';
import { buildWriteFixture } from '../fixtures/writes.ts';

const PORT = 7782;
const ORIGIN = `http://127.0.0.1:${PORT}`;

function get(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { host: `127.0.0.1:${PORT}` } });
}

function configFor(root: string, cacheDir: string): AppConfig {
  return {
    root,
    port: PORT,
    maxDepth: 6,
    cacheDir,
    journalDir: join(cacheDir, 'journal'),
    identity: { emails: ['jules@foxtails.me'], githubLogins: ['estyseesghosts'] },
  };
}

async function git(repo: string, args: readonly string[]): Promise<string> {
  const proc = Bun.spawn({ cmd: ['git', ...args], cwd: repo, stdout: 'pipe', stderr: 'pipe' });
  const [code, stdout] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
  if (code !== 0) {
    throw new Error(`git ${args.join(' ')} failed`);
  }
  return stdout;
}

describe('the Stashes source section', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;
  let repo: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-refs-window-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-refs-window-cache-'));
    const fixture = await buildWriteFixture(root);
    repo = fixture.repo;
    state = await createState(configFor(root, cacheDir));
    await refreshOwnership(state);
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('the Refs view offers the branch form, and switch and delete on each local branch', async () => {
    const markup = await (await handleRequest(get('/repos/write-repo/refs'), state)).text();
    expect(markup).toContain('data-view="refs"');
    expect(markup).toContain('id="branch-form"');
    expect(markup).toContain('id="branch-name"');
    expect(markup).toContain('data-ref-row');
    expect(markup).toContain('data-write="branch-switch" data-name="main" disabled');
    expect(markup).toContain('data-write="branch-delete" data-name="main" disabled');
  });

  test('the log inspector offers soft, mixed and hard reset to the selected commit', async () => {
    const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
    const markup = await (
      await handleRequest(get(`/repos/write-repo/log?commit=${head}`), state)
    ).text();
    for (const mode of ['soft', 'mixed', 'hard']) {
      expect(markup).toContain(`data-write="reset" data-mode="${mode}" data-target="${head}"`);
    }
  });

  test('lists "None" when the repository has no stash, and each entry once one exists', async () => {
    const empty = await (await handleRequest(get('/repos/write-repo/status'), state)).text();
    expect(empty).toContain('>Stashes</p>');
    expect(empty).toContain('<span class="muted">None</span>');

    await Bun.write(`${repo}/other.txt`, 'changed for the stash\n');
    await git(repo, ['stash', 'push', '--message', 'listed in the source list']);
    const markup = await (await handleRequest(get('/repos/write-repo/refs'), state)).text();
    expect(markup).toContain('stash@{0}');
    expect(markup).toContain('listed in the source list');
    expect(markup).toContain('data-write="stash-apply" data-index="0"');
    expect(markup).toContain('data-write="stash-pop" data-index="0"');
    expect(markup).toContain('data-write="stash-drop" data-index="0"');
    const status = await (await handleRequest(get('/repos/write-repo/status'), state)).text();
    expect(status).toContain('data-write="stash-push"');
  });
});

describe('the Stashes section of a jj repository', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-refs-jj-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-refs-jj-cache-'));
    await buildFixtures(root);
    state = await createState(configFor(root, cacheDir));
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('a jj log has no reset actions', async () => {
    const response = await handleRequest(get('/repos/beta-jj/log'), state);
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain('data-write="reset"');
  });

  test('a jj window has no branch form and no branch actions', async () => {
    const response = await handleRequest(get('/repos/beta-jj/refs'), state);
    expect(response.status).toBe(200);
    const markup = await response.text();
    expect(markup).not.toContain('id="branch-form"');
    expect(markup).not.toContain('data-write=');
  });

  test('a jj window is served and has no Stashes section', async () => {
    const response = await handleRequest(get('/repos/beta-jj/status'), state);
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain('>Stashes</p>');
  });
});
