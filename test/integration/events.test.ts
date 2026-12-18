/** Event stream, monitor API, dashboard figures and asset delivery on a fixture root. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { MAX_EVENT_CLIENTS } from '../../src/server/events.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState } from '../../src/server/state.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7778;

function request(
  path: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request(`http://127.0.0.1:${PORT}${path}`, {
    method: options.method ?? 'GET',
    headers: { host: `127.0.0.1:${PORT}`, ...options.headers },
  });
}

/** Reads from a stream until the text contains the needle, or fails after a timeout. */
async function readUntil(body: ReadableStream<Uint8Array>, needle: string): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const deadline = Date.now() + 5_000;
  while (!text.includes(needle)) {
    if (Date.now() > deadline) {
      throw new Error(`stream did not contain ${needle}; got: ${text}`);
    }
    const chunk = await reader.read();
    if (chunk.done) {
      break;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  reader.releaseLock();
  return text;
}

describe('dashboard figures and event stream', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-events-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-events-cache-'));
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
    await state.monitor.scheduleStale();
    await state.monitor.idle();
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('the dashboard renders size, build and activity cells per repository', async () => {
    const body = await (await handleRequest(request('/'), state)).text();
    expect(body).toContain('<tr data-repo="alpha-git" data-sort-repository="alpha-git"');
    expect(body).toContain('data-cell="size"');
    expect(body).toContain('data-cell="build"');
    expect(body).toContain('data-cell="activity"');
    expect(body).toContain('data-sort="size"');
    expect(body).toContain('data-sort-activity');
    expect(body).toContain('<script src="/assets/dashboard.js" defer></script>');
  });

  test('the page CSP allows the dashboard script from this origin only', async () => {
    const response = await handleRequest(request('/'), state);
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
  });

  test('serves the dashboard script as JavaScript', async () => {
    const response = await handleRequest(request('/assets/dashboard.js'), state);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('javascript');
  });

  test('serves the monitor view with figures, build folders and failures', async () => {
    const response = await handleRequest(request('/api/monitor'), state);
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(typeof body).toBe('object');
    expect(JSON.stringify(body)).toContain('"repoId":"alpha-git"');
    expect(JSON.stringify(body)).toContain('"failures":[]');
  });

  test('an event stream opens with a snapshot and no-store caching', async () => {
    const response = await handleRequest(request('/api/events'), state);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.body).not.toBeNull();
    if (response.body === null) {
      return;
    }
    const text = await readUntil(response.body, 'event: snapshot');
    expect(text).toContain('"repoId":"alpha-git"');
    await response.body.cancel();
  });

  test('a rescan reaches an open stream as a scan event', async () => {
    const response = await handleRequest(request('/api/events'), state);
    if (response.body === null) {
      throw new Error('event stream has no body');
    }
    state.monitor.requestScan();
    await state.monitor.idle();
    const text = await readUntil(response.body, 'event: scan');
    expect(text).toContain('"repoCount":8');
    await response.body.cancel();
  });

  test('HEAD on the event stream is refused with Allow: GET', async () => {
    const response = await handleRequest(request('/api/events', { method: 'HEAD' }), state);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
  });

  test('client slots are capped, and cancelling a stream frees its slot', async () => {
    const streams: Response[] = [];
    for (let index = 0; index < MAX_EVENT_CLIENTS; index += 1) {
      streams.push(await handleRequest(request('/api/events'), state));
    }
    const refused = await handleRequest(request('/api/events'), state);
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('5');

    const first = streams[0];
    if (first?.body === undefined || first.body === null) {
      throw new Error('stream has no body');
    }
    await first.body.cancel();
    const admitted = await handleRequest(request('/api/events'), state);
    expect(admitted.status).toBe(200);

    await admitted.body?.cancel();
    for (const stream of streams.slice(1)) {
      await stream.body?.cancel();
    }
  });

  test('an aborted client releases its slot', async () => {
    const controller = new AbortController();
    const response = await handleRequest(
      new Request(`http://127.0.0.1:${PORT}/api/events`, {
        headers: { host: `127.0.0.1:${PORT}` },
        signal: controller.signal,
      }),
      state,
    );
    expect(response.status).toBe(200);
    controller.abort();
    const followUp = await handleRequest(request('/api/events'), state);
    expect(followUp.status).toBe(200);
    await followUp.body?.cancel();
  });
});
