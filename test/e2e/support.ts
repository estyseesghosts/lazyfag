/**
 * Helpers shared by the headless browser flows: a free port, git run in a
 * repository to read the state on disk, and waits for the page's notices.
 * The flows read git directly, so they check the repository, not the page.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import type { AppConfig } from '../../src/config.ts';
import { startServer } from '../../src/server/server.ts';

/** The write client served from /assets/writes.js, as the flows call it. */
export interface WriteClient {
  operation(
    repoId: string,
    descriptor: Record<string, unknown>,
    confirmation?: string,
  ): Promise<{ status: string; token?: string }>;
  undo(repoId: string): Promise<unknown>;
  undoLast(repoId: string): Promise<unknown>;
  perform(repoId: string, descriptor: Record<string, unknown>): Promise<unknown>;
}

declare global {
  interface Window {
    lazyfagWrites?: WriteClient;
  }
}

/** A free localhost port. The server's host check needs the port before it binds. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => {
        resolve(port);
      });
    });
  });
}

/** Runs git in a repository and returns its stdout. Used to read the state on disk. */
export async function git(repo: string, args: readonly string[]): Promise<string> {
  const proc = Bun.spawn({
    cmd: ['git', ...args],
    cwd: repo,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, GIT_PAGER: 'cat', PAGER: 'cat' },
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${stderr}`);
  }
  return stdout;
}

/**
 * Runs jj in a repository and returns its stdout. Used to read the jj state on disk, so a flow checks what jj
 * holds and not what the page shows. jj runs with its own pager and editor switched off.
 */
export async function jj(repo: string, args: readonly string[]): Promise<string> {
  const proc = Bun.spawn({
    cmd: ['jj', '--no-pager', '--color=never', ...args],
    cwd: repo,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, JJ_EDITOR: 'false', JJ_PAGER: 'cat' },
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) {
    throw new Error(`jj ${args.join(' ')} failed: ${stderr}`);
  }
  return stdout;
}

/**
 * Records the repository's edits in jj, as the user's next jj command would. The window reads without
 * snapshotting, so an edit made outside jj shows only after a jj command has recorded it.
 */
export async function snapshot(repo: string): Promise<void> {
  await jj(repo, ['status']);
}

/** Waits until the window shows a notice whose title contains this text. */
export async function waitForNotice(page: Page, text: string): Promise<void> {
  await page.waitForFunction(
    (needle) =>
      [...document.querySelectorAll('#notices .notice-title')].some((node) =>
        node.textContent.includes(needle),
      ),
    text,
  );
}

/** A server over a fresh temporary root, with its own cache and journal, for one flow file. */
export interface FixtureServer {
  readonly base: string;
  readonly root: string;
  readonly reposRoot: string;
  readonly stop: () => Promise<void>;
}

/**
 * Builds the fixture under `<root>/repos`, then starts the daemon on a free
 * localhost port over that directory. The fixture must exist first, because
 * discovery runs at start.
 */
export async function startFixtureServer(
  prefix: string,
  buildFixture: (reposRoot: string) => Promise<unknown>,
): Promise<FixtureServer> {
  const root = await mkdtemp(join(tmpdir(), `${prefix}-`));
  const cacheDir = await mkdtemp(join(tmpdir(), `${prefix}-cache-`));
  const reposRoot = join(root, 'repos');
  await buildFixture(reposRoot);
  const port = await freePort();
  const config: AppConfig = {
    root: reposRoot,
    port,
    maxDepth: 6,
    cacheDir,
    journalDir: join(cacheDir, 'journal'),
    identity: { emails: ['jules@foxtails.me'], githubLogins: ['estyseesghosts'] },
  };
  const started = await startServer(config);
  return {
    base: `http://127.0.0.1:${port}`,
    root,
    reposRoot,
    stop: async () => {
      await started.server.stop(true);
      await rm(root, { recursive: true, force: true });
      await rm(cacheDir, { recursive: true, force: true });
    },
  };
}
