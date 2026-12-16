/**
 * The Evolution list and the interdiff view, against a jj change rewritten
 * several times. The list is in the log inspector; each earlier version links
 * to the interdiff from that version to the next newer one.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState, refreshOwnership } from '../../src/server/state.ts';
import { readJjEvolog, readJjLog } from '../../src/vcs/jj/views.ts';
import { buildEvolvingRepo, EVOLVING_REPO } from '../fixtures/evolution.ts';

const PORT = 7794;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const signal = (): AbortSignal => new AbortController().signal;

/** The code of each added line in a rendered patch, in order. */
function addedLines(markup: string): string[] {
  return [...markup.matchAll(/diff-line is-add">[\s\S]*?class="code">([^<]*)<\/td>/g)].map(
    (match) => match[1] ?? '',
  );
}

function get(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { host: `127.0.0.1:${PORT}` } });
}

describe('evolution of a rewritten jj change', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;
  let repo: string;
  let changeId: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-evolution-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-evolution-cache-'));
    repo = await buildEvolvingRepo(join(root, 'repos'));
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
    const log = await readJjLog(
      repo,
      { offset: 0, limit: 1, isMine: () => true },
      { signal: signal() },
    );
    changeId = log.entries[0]?.changeId ?? '';
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('the evolog holds every rewrite, newest first, with the operation that wrote each', async () => {
    const versions = await readJjEvolog(repo, changeId, 100, { signal: signal() });
    // Four rewrites, each with a snapshot and a describe, plus the change's creation.
    expect(versions.length).toBeGreaterThanOrEqual(5);
    expect(versions[0]?.operationDescription).toBe('describe commit');
    expect(
      versions.some((version) => version.operationDescription === 'snapshot working copy'),
    ).toBe(true);
    expect(versions.every((version) => version.operationId.length > 0)).toBe(true);
    expect(versions.every((version) => version.timeUnix > 0)).toBe(true);
    const times = versions.map((version) => version.timeUnix);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  test('the log inspector lists each earlier version, with an interdiff link to its successor', async () => {
    const versions = await readJjEvolog(repo, changeId, 100, { signal: signal() });
    const markup = await (await handleRequest(get(`/repos/${EVOLVING_REPO}/log`), state)).text();
    expect(markup).toContain('aria-label="Evolution"');
    const items = markup.match(/data-evolution-item/g) ?? [];
    expect(items.length).toBe(versions.length - 1);
    const older = versions[1]?.commitId ?? '';
    const newer = versions[0]?.commitId ?? '';
    expect(markup).toContain(`href="/repos/${EVOLVING_REPO}/diff?rev=${newer}&amp;from=${older}"`);
    expect(markup).toContain('describe commit');
  });

  test('an interdiff view compares an earlier version with its successor', async () => {
    const versions = await readJjEvolog(repo, changeId, 100, { signal: signal() });
    // versions[2] holds the content before the last edit; its successor, versions[1], adds the last line.
    const older = versions[2]?.commitId ?? '';
    const newer = versions[1]?.commitId ?? '';
    const response = await handleRequest(
      get(`/repos/${EVOLVING_REPO}/diff?rev=${newer}&from=${older}&file=f.txt`),
      state,
    );
    expect(response.status).toBe(200);
    const markup = await response.text();
    expect(markup).toContain('Interdiff: how the change from');
    expect(markup).toContain('f.txt');
    expect(addedLines(markup)).toEqual(['d']);
  });

  test('an interdiff spans several rewrites and shows every line added since', async () => {
    const versions = await readJjEvolog(repo, changeId, 100, { signal: signal() });
    // The oldest version described "evolving v1" holds content "a"; the current one holds "a" to "d".
    const first = versions.filter((version) => version.subject === 'evolving v1').at(-1);
    const newest = versions[0]?.commitId ?? '';
    const markup = await (
      await handleRequest(
        get(`/repos/${EVOLVING_REPO}/diff?rev=${newest}&from=${first?.commitId ?? ''}&file=f.txt`),
        state,
      )
    ).text();
    expect(addedLines(markup)).toEqual(['b', 'c', 'd']);
  });

  test('an interdiff without the later version is refused, and a bad from is ignored', async () => {
    const versions = await readJjEvolog(repo, changeId, 100, { signal: signal() });
    const older = versions[1]?.commitId ?? '';
    const missing = await (
      await handleRequest(get(`/repos/${EVOLVING_REPO}/diff?from=${older}`), state)
    ).text();
    expect(missing).toContain('An interdiff needs the later version');
    const ignored = await handleRequest(get(`/repos/${EVOLVING_REPO}/diff?from=-n`), state);
    expect(ignored.status).toBe(200);
    expect(await ignored.text()).not.toContain('Interdiff:');
  });
});
