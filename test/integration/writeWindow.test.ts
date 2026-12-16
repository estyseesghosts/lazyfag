/**
 * The repository window's write surfaces, end to end over HTTP: the staging
 * layout and its hunk ids, the composer, the controls each kind of repository
 * is offered, and the monitor's figures after a write.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';
import { buildWriteFixture, longFileLines } from '../fixtures/writes.ts';

const PORT = 7781;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const HUNK_ID = /data-hunk-id="([0-9a-f]{64})"/g;

/** The distinct hunk ids a page offers. Each hunk has two controls, so ids repeat. */
function hunkIds(markup: string): string[] {
  return [...new Set([...markup.matchAll(HUNK_ID)].map((match) => match[1] ?? ''))];
}

function get(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { host: `127.0.0.1:${PORT}` } });
}

function post(path: string, body: unknown, token: string): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      host: `127.0.0.1:${PORT}`,
      origin: ORIGIN,
      'content-type': 'application/json',
      'x-csrf-token': token,
    },
    body: JSON.stringify(body),
  });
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

describe('writable git window', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-write-window-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-write-window-cache-'));
    const fixture = await buildWriteFixture(root);
    const lines = longFileLines();
    lines[1] = 'changed two';
    lines[29] = 'changed thirty';
    await writeFile(join(fixture.repo, 'long.txt'), `${lines.join('\n')}\n`);
    state = await createState(configFor(root, cacheDir));
    await refreshOwnership(state);
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('the status window offers the toolbar and a staging layout with a hunk per change', async () => {
    const markup = await (
      await handleRequest(get('/repos/write-repo/status?file=long.txt'), state)
    ).text();
    expect(markup).toContain('data-write="stage-all"');
    expect(markup).toContain('href="/repos/write-repo/commit"');
    expect(markup).toContain('class="pane is-narrow"');
    expect(markup).toContain('data-write="stage-paths"');
    const ids = hunkIds(markup);
    expect(ids.length).toBe(2);
  });

  test('a hunk id from the page is accepted by the gateway and stages only that hunk', async () => {
    const markup = await (
      await handleRequest(get('/repos/write-repo/status?file=long.txt'), state)
    ).text();
    const [first] = hunkIds(markup);
    expect(first).toBeDefined();
    const response = await handleRequest(
      post(
        '/api/repos/write-repo/operations',
        { operation: { kind: 'stage-hunks', path: 'long.txt', hunkIds: [first] } },
        state.csrfToken,
      ),
      state,
    );
    expect(response.status).toBe(200);
    const outcome = (await response.json()) as { status: string };
    expect(outcome.status).toBe('done');

    const staged = await (
      await handleRequest(get('/repos/write-repo/status?side=staged&file=long.txt'), state)
    ).text();
    expect(staged).toContain('data-write="unstage-hunks"');
    expect(hunkIds(staged).length).toBe(1);
    const unstaged = await (
      await handleRequest(get('/repos/write-repo/status?side=unstaged&file=long.txt'), state)
    ).text();
    expect(hunkIds(unstaged).length).toBe(1);
  });

  test('the commit view shows the composer with the staged file count', async () => {
    const markup = await (await handleRequest(get('/repos/write-repo/commit'), state)).text();
    expect(markup).toContain('id="composer"');
    expect(markup).toContain('data-mode="commit"');
    expect(markup).toContain('Staged: 1 file, 1 hunk');
    expect(markup).toContain('Commit staged changes');
  });

  test('amend and reword start from the message of HEAD', async () => {
    for (const mode of ['amend', 'reword']) {
      const markup = await (
        await handleRequest(get(`/repos/write-repo/commit?mode=${mode}`), state)
      ).text();
      expect(markup).toContain(`data-mode="${mode}"`);
      expect(markup).toContain('name="subject" value="third"');
    }
  });

  test('the monitor catches up with a write without waiting for a rescan', async () => {
    state.monitor.start();
    await state.monitor.idle();
    const repo = state.monitor.repoList().find((item) => item.id === 'write-repo');
    expect(repo).toBeDefined();
    if (repo === undefined) {
      return;
    }
    await writeFile(join(repo.worktreePath ?? '', 'fresh.txt'), 'fresh\n');
    await state.monitor.refreshRepo(repo.id);
    await state.monitor.idle();
    const before = state.monitor.figures(repo.id).activity?.changedEntries ?? -1;
    expect(before).toBeGreaterThan(0);

    const staged = await handleRequest(
      post(
        '/api/repos/write-repo/operations',
        { operation: { kind: 'stage-all' } },
        state.csrfToken,
      ),
      state,
    );
    expect(staged.status).toBe(200);
    await state.monitor.idle();

    const committed = await handleRequest(
      post(
        '/api/repos/write-repo/operations',
        { operation: { kind: 'commit', message: 'Add fresh and the hunk' } },
        state.csrfToken,
      ),
      state,
    );
    expect(committed.status).toBe(200);
    await state.monitor.idle();
    expect(state.monitor.figures(repo.id).activity?.changedEntries).toBe(0);
    state.monitor.dispose();
  });
});

describe('repositories that take no git writes', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-no-writes-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-no-writes-cache-'));
    await buildFixtures(root);
    state = await createState(configFor(root, cacheDir));
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('the log of a jj window offers the change actions and no path action, and an empty working copy offers no path action', async () => {
    for (const path of [
      '/repos/beta-jj/status',
      '/repos/beta-jj/log',
      '/repos/gamma-colocated/status',
      '/repos/gamma-colocated/log',
    ]) {
      const markup = await (await handleRequest(get(path), state)).text();
      expect(markup).not.toContain('class="toolbar" role="toolbar"');
      if (path.endsWith('/log')) {
        // The inspector of the first change carries the change actions; no path or git control appears there.
        expect(markup).toContain('data-write="jj-new-on"');
        expect(markup).not.toContain('data-write="stage-');
        expect(markup).not.toContain('data-write="reset"');
      } else {
        expect(markup).not.toContain('data-write="jj-');
      }
    }
  });

  test('the commit view of a jj repository is the jj composer: describe, new and commit, never a git mode', async () => {
    const markup = await (await handleRequest(get('/repos/beta-jj/commit'), state)).text();
    expect(markup).toContain('id="composer"');
    expect(markup).toContain('data-vcs="jj"');
    expect(markup).toContain('value="describe"');
    expect(markup).toContain('value="new"');
    expect(markup).toContain('value="commit"');
    expect(markup).not.toContain('Commit staged changes');
    expect(markup).toContain('use the jj operations');
  });
});
