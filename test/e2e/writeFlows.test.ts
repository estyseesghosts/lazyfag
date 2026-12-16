/**
 * Headless browser tests for the write surfaces of a git repository: stage a
 * hunk, commit, amend, discard behind a confirmation sheet, hard reset behind
 * a sheet, and undo. Each flow asserts the repository on disk, read with git
 * directly, not what the page shows. The Space key is checked here too: it
 * toggles a row only while a list row has focus, and scrolls everywhere else.
 * Runs with `bun run e2e`; the browser is headless and never shown.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import type { AppConfig } from '../../src/config.ts';
import { type StartedServer, startServer } from '../../src/server/server.ts';
import { buildWriteFixture, longFileLines } from '../fixtures/writes.ts';

const TEST_TIMEOUT = 60_000;
const REPO_ID = 'write-repo';

/** A free localhost port. The server's host check needs the port before it binds. */
function freePort(): Promise<number> {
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
async function git(repo: string, args: readonly string[]): Promise<string> {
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

/** Waits until the window shows a notice whose title contains this text. */
async function waitForNotice(page: Page, text: string): Promise<void> {
  await page.waitForFunction(
    (needle) =>
      [...document.querySelectorAll('#notices .notice-title')].some((node) =>
        node.textContent.includes(needle),
      ),
    text,
  );
}

/** Edits the long file in two places so it has two separate hunks. */
async function editTwoHunks(repo: string): Promise<void> {
  const lines = longFileLines();
  lines[1] = 'line 2 changed';
  lines[29] = 'line 30 changed';
  await Bun.write(join(repo, 'long.txt'), `${lines.join('\n')}\n`);
}

describe('write flows in a git repository', () => {
  let root: string;
  let cacheDir: string;
  let repo: string;
  let started: StartedServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-write-flows-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-write-flows-cache-'));
    const fixture = await buildWriteFixture(join(root, 'repos'));
    repo = fixture.repo;
    const port = await freePort();
    const config: AppConfig = {
      root: join(root, 'repos'),
      port,
      maxDepth: 6,
      cacheDir,
      journalDir: join(cacheDir, 'journal'),
      identity: { emails: ['jules@foxtails.me'], githubLogins: ['estyseesghosts'] },
    };
    started = await startServer(config);
    base = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({ headless: true });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await browser.close();
    await started.server.stop(true);
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  /** Rebuilds the fixture so every flow starts from the same repository. */
  async function freshRepository(): Promise<string> {
    const fixture = await buildWriteFixture(join(root, 'repos'));
    repo = fixture.repo;
    return repo;
  }

  async function openPage(path: string): Promise<{ page: Page; close: () => Promise<void> }> {
    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();
    await page.goto(`${base}${path}`);
    await page.waitForLoadState('load');
    return { page, close: () => context.close() };
  }

  test(
    'stage one hunk: only that hunk moves to the index',
    async () => {
      const dir = await freshRepository();
      await editTwoHunks(dir);
      const { page, close } = await openPage(`/repos/${REPO_ID}/status?file=long.txt`);
      try {
        await page.locator('button[data-write="stage-hunks"]').first().click();
        await waitForNotice(page, 'Stage');

        const staged = await git(dir, ['diff', '--cached', '-U0', '--', 'long.txt']);
        const unstaged = await git(dir, ['diff', '-U0', '--', 'long.txt']);
        expect(staged.match(/^@@/gm)?.length ?? 0).toBe(1);
        expect(staged).toContain('+line 2 changed');
        expect(staged).not.toContain('line 30 changed');
        expect(unstaged.match(/^@@/gm)?.length ?? 0).toBe(1);
        expect(unstaged).toContain('+line 30 changed');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'commit: the staged change becomes HEAD with the message written in the composer',
    async () => {
      const dir = await freshRepository();
      await editTwoHunks(dir);
      await git(dir, ['add', '--', 'long.txt']);
      const before = (await git(dir, ['rev-parse', 'HEAD'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/commit`);
      try {
        await page.fill('#composer-subject', 'e2e commit subject');
        await page.fill('#composer-body', 'written by the browser test');
        await page.locator('#composer button[type="submit"]').click();
        await page.waitForURL((url) => url.pathname.endsWith('/status'));

        const subject = (await git(dir, ['log', '-1', '--format=%s'])).trim();
        const body = (await git(dir, ['log', '-1', '--format=%b'])).trim();
        const parent = (await git(dir, ['rev-parse', 'HEAD~1'])).trim();
        expect(subject).toBe('e2e commit subject');
        expect(body).toBe('written by the browser test');
        expect(parent).toBe(before);
        expect((await git(dir, ['status', '--porcelain'])).trim()).toBe('');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'amend: HEAD keeps its place in history and takes the new subject',
    async () => {
      const dir = await freshRepository();
      const countBefore = (await git(dir, ['rev-list', '--count', 'HEAD'])).trim();
      const headBefore = (await git(dir, ['rev-parse', 'HEAD'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/commit?mode=amend`);
      try {
        await page.fill('#composer-subject', 'amended subject');
        await page.locator('#composer button[type="submit"]').click();
        await page.waitForURL((url) => url.pathname.endsWith('/status'));

        expect((await git(dir, ['log', '-1', '--format=%s'])).trim()).toBe('amended subject');
        expect((await git(dir, ['rev-list', '--count', 'HEAD'])).trim()).toBe(countBefore);
        expect((await git(dir, ['rev-parse', 'HEAD~1'])).trim()).not.toBe(headBefore);
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'discard: Cancel leaves the file alone, confirm restores it from the index',
    async () => {
      const dir = await freshRepository();
      await Bun.write(join(dir, 'other.txt'), 'changed by the browser test\n');
      const { page, close } = await openPage(`/repos/${REPO_ID}/status?file=other.txt`);
      try {
        await page.locator('button[data-write="discard-paths"]').first().click();
        await page.waitForSelector('dialog.sheet-dialog[open]');
        const sheet = page.locator('dialog.sheet-dialog[open]');
        expect(await sheet.textContent()).toContain('other.txt');
        expect(await sheet.textContent()).toContain('Command to run');
        await sheet.locator('button[value="cancel"]').click();
        await page.waitForSelector('dialog.sheet-dialog', { state: 'detached' });
        expect(await readFile(join(dir, 'other.txt'), 'utf8')).toBe(
          'changed by the browser test\n',
        );

        await page.locator('button[data-write="discard-paths"]').first().click();
        await page.waitForSelector('dialog.sheet-dialog[open]');
        await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
        await waitForNotice(page, 'Discard');

        expect(await readFile(join(dir, 'other.txt'), 'utf8')).toBe('other\n');
        expect((await git(dir, ['status', '--porcelain'])).trim()).toBe('');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'hard reset: the sheet names the command, Cancel changes nothing, confirm moves HEAD back',
    async () => {
      const dir = await freshRepository();
      const target = (await git(dir, ['rev-parse', 'HEAD~1'])).trim();
      const headBefore = (await git(dir, ['rev-parse', 'HEAD'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/log`);
      try {
        // No control in the window triggers a reset yet; the write client drives the same sheet.
        const runReset = (): Promise<unknown> =>
          page.evaluate(
            async (args) =>
              window.lazyfagWrites?.perform(args.repo, {
                kind: 'reset',
                mode: 'hard',
                target: args.target,
              }),
            { repo: REPO_ID, target },
          );

        const cancelled = runReset();
        await page.waitForSelector('dialog.sheet-dialog[open]');
        const sheet = page.locator('dialog.sheet-dialog[open]');
        expect(await sheet.textContent()).toContain('--hard');
        await sheet.locator('button[value="cancel"]').click();
        await cancelled;
        expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe(headBefore);

        const confirmed = runReset();
        await page.waitForSelector('dialog.sheet-dialog[open]');
        await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
        await confirmed;

        expect((await git(dir, ['rev-parse', 'HEAD'])).trim()).toBe(target);
        expect((await git(dir, ['status', '--porcelain'])).trim()).toBe('');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'undo: the notice after a stage-all is undone from the window and the index empties',
    async () => {
      const dir = await freshRepository();
      await editTwoHunks(dir);
      const { page, close } = await openPage(`/repos/${REPO_ID}/status`);
      try {
        await page.locator('[data-write="stage-all"]').first().click();
        await waitForNotice(page, 'Stage');
        expect((await git(dir, ['diff', '--cached', '--name-only'])).trim()).toBe('long.txt');

        await page.locator('#notices [data-write="undo"]').click();
        await page.waitForFunction(() => document.readyState === 'complete');
        await waitForNotice(page, 'Undid the last operation.');

        expect((await git(dir, ['diff', '--cached', '--name-only'])).trim()).toBe('');
        expect((await git(dir, ['diff', '--name-only'])).trim()).toBe('long.txt');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  describe('the Space key', () => {
    test(
      'Space on a focused file row toggles its checkbox, and only then',
      async () => {
        const dir = await freshRepository();
        await Bun.write(join(dir, 'other.txt'), 'space changed\n');
        const { page, close } = await openPage(`/repos/${REPO_ID}/status`);
        try {
          const row = page.locator('section[aria-label="Changes"] a[data-list-item]').first();
          await row.focus();
          await page.keyboard.press(' ');
          await waitForNotice(page, 'Stage');
          expect((await git(dir, ['diff', '--cached', '--name-only'])).trim()).toBe('other.txt');
        } finally {
          await close();
        }
      },
      TEST_TIMEOUT,
    );

    test(
      'Space scrolls the page when no list row has focus, and changes nothing',
      async () => {
        const dir = await freshRepository();
        await Bun.write(join(dir, 'other.txt'), 'space elsewhere\n');
        const { page, close } = await openPage(`/repos/${REPO_ID}/status`);
        try {
          await page.evaluate(() => {
            const spacer = document.createElement('div');
            spacer.style.height = '4000px';
            spacer.setAttribute('data-test-spacer', '');
            document.body.appendChild(spacer);
            (document.activeElement as HTMLElement | null)?.blur();
          });
          expect(await page.evaluate(() => document.activeElement?.tagName ?? '')).toBe('BODY');
          await page.keyboard.press(' ');
          await page.waitForFunction(() => window.scrollY > 0);
          expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
          expect((await git(dir, ['diff', '--cached', '--name-only'])).trim()).toBe('');
        } finally {
          await close();
        }
      },
      TEST_TIMEOUT,
    );
  });
});
