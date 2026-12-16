/** A refused git command reaches the notice with its reason; a crash stays a generic 500. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.ts';
import { handleRequest } from '../../src/server/routes.ts';
import { type AppState, createState } from '../../src/server/state.ts';
import { failureResponse } from '../../src/server/writeRoutes.ts';
import { CommandFailure } from '../../src/vcs/exec.ts';
import { buildFixtures } from '../fixtures/build.ts';

const PORT = 7781;
const ORIGIN = `http://127.0.0.1:${PORT}`;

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

describe('refusal reasons', () => {
  let root: string;
  let cacheDir: string;
  let state: AppState;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-refusal-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-refusal-cache-'));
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
  });

  afterAll(async () => {
    state.monitor.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  test('git refusing a branch name it already has is a 409 with git reason', async () => {
    const response = await handleRequest(
      post(
        '/api/repos/alpha-git/operations',
        { operation: { kind: 'branch-create', name: 'main' } },
        state.csrfToken,
      ),
      state,
    );
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain('already exists');
    expect(body.error).not.toBe('The write failed. See the journal for details.');
  });

  test('the journal records the same sanitized reason', async () => {
    const { entries } = await state.journal.readAll();
    const failed = entries.find(
      (entry) => entry.kind === 'branch-create' && entry.status === 'failed',
    );
    expect(failed?.error ?? '').toContain('already exists');
  });

  test('a refused command reason never carries credentials from a URL', () => {
    const failure = new CommandFailure(
      'git push failed: fatal: unable to access https://user:hunter2@example.com/x.git/',
      'fatal: unable to access https://user:hunter2@example.com/x.git/',
      128,
    );
    const response = failureResponse(failure, state);
    expect(response.status).toBe(409);
    return response.json().then((body) => {
      const text = JSON.stringify(body);
      expect(text).not.toContain('hunter2');
      expect(text).toContain('example.com');
    });
  });

  test('an unexpected crash is a generic 500 and the detail stays in the warnings', async () => {
    const before = state.warnings.length;
    const response = failureResponse(new TypeError('boom internal detail'), state);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'The write failed. See the journal for details.',
    });
    expect(state.warnings.slice(before).join('\n')).toContain('boom internal detail');
  });
});
