/**
 * Headless browser flows for reset from the log inspector: every mode asks
 * first, soft and mixed on the standard sheet, hard behind the destructive
 * sheet, and one refusal.
 * Each flow reads HEAD, the index and the working tree with git afterwards.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Browser, chromium, type Page } from 'playwright';
import { buildWriteFixture } from '../fixtures/writes.ts';
import { type FixtureServer, git, startFixtureServer, waitForNotice } from './support.ts';

const TEST_TIMEOUT = 60_000;
const REPO_ID = 'write-repo';

describe('reset flows from the log inspector', () => {
  let server: FixtureServer;
  let browser: Browser;

  beforeAll(async () => {
    server = await startFixtureServer('lazyfag-reset-flows', (reposRoot) =>
      buildWriteFixture(reposRoot),
    );
    browser = await chromium.launch({ headless: true });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await browser.close();
    await server.stop();
  });

  async function freshRepository(): Promise<string> {
    return (await buildWriteFixture(server.reposRoot)).repo;
  }

  /** Waits for the reset sheet, checks it names the exact command and is not red, then confirms. */
  async function confirmReset(page: Page, mode: string, target: string): Promise<void> {
    await page.waitForSelector('dialog.sheet-dialog[open]');
    const sheet = page.locator('dialog.sheet-dialog[open]');
    expect(await sheet.textContent()).toContain(`git reset --${mode} ${target}`);
    expect(await sheet.getAttribute('class')).not.toContain('is-destructive');
    await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
  }

  async function openPage(path: string): Promise<{ page: Page; close: () => Promise<void> }> {
    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();
    await page.goto(`${server.base}${path}`);
    await page.waitForLoadState('load');
    return { page, close: () => context.close() };
  }

  test(
    'soft: g focuses the reset buttons, Enter opens the sheet, confirm moves HEAD back and keeps the changes staged; Undo restores HEAD',
    async () => {
      const repo = await freshRepository();
      const target = (await git(repo, ['rev-parse', 'HEAD~2'])).trim();
      const headBefore = (await git(repo, ['rev-parse', 'HEAD'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/log?commit=${target}`);
      try {
        await page.locator('body').click();
        await page.keyboard.press('g');
        expect(await page.evaluate(() => document.activeElement?.getAttribute('data-mode'))).toBe(
          'soft',
        );
        await page.keyboard.press('Enter');
        await confirmReset(page, 'soft', target);
        await waitForNotice(page, 'Reset soft to');

        expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(target);
        expect((await git(repo, ['diff', '--cached', '--name-only'])).trim()).not.toBe('');

        await page.locator('#notices [data-write="undo"]').click();
        await waitForNotice(page, 'Undid the last operation.');
        expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(headBefore);
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'mixed: HEAD and the index move back, and the changes stay in the working tree',
    async () => {
      const repo = await freshRepository();
      const target = (await git(repo, ['rev-parse', 'HEAD~2'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/log?commit=${target}`);
      try {
        await page.locator('button[data-write="reset"][data-mode="mixed"]').click();
        await confirmReset(page, 'mixed', target);
        await waitForNotice(page, 'Reset mixed to');

        expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(target);
        expect((await git(repo, ['diff', '--cached', '--name-only'])).trim()).toBe('');
        // more.txt left the index with the reset, so it now shows as untracked: the file itself is kept.
        expect((await git(repo, ['status', '--porcelain'])).trim()).toBe('?? more.txt');
        expect(await Bun.file(`${repo}/more.txt`).text()).toBe('more\n');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'hard: the sheet names --hard; Cancel changes nothing, confirm moves HEAD and cleans the tree',
    async () => {
      const repo = await freshRepository();
      const target = (await git(repo, ['rev-parse', 'HEAD~2'])).trim();
      const headBefore = (await git(repo, ['rev-parse', 'HEAD'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/log?commit=${target}`);
      try {
        await page.locator('button[data-write="reset"][data-mode="hard"]').click();
        await page.waitForSelector('dialog.sheet-dialog[open]');
        const sheet = page.locator('dialog.sheet-dialog[open]');
        expect(await sheet.textContent()).toContain(`git reset --hard ${target}`);
        expect(await sheet.getAttribute('class')).toContain('is-destructive');
        await sheet.locator('button[value="cancel"]').click();
        await page.waitForSelector('dialog.sheet-dialog', { state: 'detached' });
        expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(headBefore);

        await page.locator('button[data-write="reset"][data-mode="hard"]').click();
        await page.waitForSelector('dialog.sheet-dialog[open]');
        await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
        await waitForNotice(page, 'Reset hard to');

        expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(target);
        expect((await git(repo, ['status', '--porcelain'])).trim()).toBe('');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'refusal: a reset to an id that is not a commit here is refused and HEAD stays put',
    async () => {
      const repo = await freshRepository();
      const headBefore = (await git(repo, ['rev-parse', 'HEAD'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/log`);
      try {
        const message = await page.evaluate(async (repoId) => {
          try {
            await window.lazyfagWrites?.operation(repoId, {
              kind: 'reset',
              mode: 'soft',
              target: 'f'.repeat(40),
            });
            return 'accepted';
          } catch (error) {
            return error instanceof Error ? error.message : String(error);
          }
        }, REPO_ID);
        expect(message).toContain('is not a commit in this repository');
        expect((await git(repo, ['rev-parse', 'HEAD'])).trim()).toBe(headBefore);
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );
});
