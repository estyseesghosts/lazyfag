/**
 * Headless browser flows for branches in the Refs view: create, switch by
 * keyboard, delete behind a destructive sheet, and two refusals. Each flow
 * reads the repository with git afterwards. The browser is headless.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Browser, chromium, type Page } from 'playwright';
import { buildWriteFixture } from '../fixtures/writes.ts';
import { type FixtureServer, git, startFixtureServer, waitForNotice } from './support.ts';

const TEST_TIMEOUT = 60_000;
const REPO_ID = 'write-repo';

describe('branch flows in the Refs view', () => {
  let server: FixtureServer;
  let browser: Browser;
  let dir: string;

  beforeAll(async () => {
    server = await startFixtureServer('lazyfag-branch-flows', (reposRoot) =>
      buildWriteFixture(reposRoot),
    );
    browser = await chromium.launch({ headless: true });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await browser.close();
    await server.stop();
  });

  /** Rebuilds the fixture so every flow starts from the same repository. */
  async function freshRepository(): Promise<string> {
    dir = (await buildWriteFixture(server.reposRoot)).repo;
    return dir;
  }

  async function openPage(path: string): Promise<{ page: Page; close: () => Promise<void> }> {
    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();
    await page.goto(`${server.base}${path}`);
    await page.waitForLoadState('load');
    return { page, close: () => context.close() };
  }

  /** The Refs row of one branch. */
  function rowFor(page: Page, name: string) {
    return page.locator('tr[data-ref-row]').filter({ hasText: name }).first();
  }

  test(
    'create: the form names a branch at HEAD, and undo removes it',
    async () => {
      const repo = await freshRepository();
      const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        await page.fill('#branch-name', 'e2e-feature');
        await page.locator('#branch-form button[type="submit"]').click();
        await waitForNotice(page, 'Created branch e2e-feature.');

        expect((await git(repo, ['rev-parse', 'refs/heads/e2e-feature'])).trim()).toBe(head);

        await page.locator('#notices [data-write="undo"]').click();
        await waitForNotice(page, 'Undid the last operation.');
        expect((await git(repo, ['branch', '--list', 'e2e-feature'])).trim()).toBe('');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'switch: Return and Space on a focused row check that branch out',
    async () => {
      const repo = await freshRepository();
      await git(repo, ['branch', 'side']);
      await git(repo, ['branch', 'other']);
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        await rowFor(page, 'side').focus();
        await page.keyboard.press('Enter');
        await waitForNotice(page, 'Switched to side.');
        expect((await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('side');

        await rowFor(page, 'main').focus();
        await page.keyboard.press(' ');
        await waitForNotice(page, 'Switched to main.');
        expect((await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'delete: the d key opens a destructive sheet; Cancel keeps the branch, confirm deletes it',
    async () => {
      const repo = await freshRepository();
      await git(repo, ['branch', 'old']);
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        await rowFor(page, 'old').focus();
        await page.keyboard.press('d');
        await page.waitForSelector('dialog.sheet-dialog[open]');
        const sheet = page.locator('dialog.sheet-dialog[open]');
        expect(await sheet.textContent()).toContain('git branch -D old');
        expect(await sheet.getAttribute('class')).toContain('is-destructive');
        const confirm = sheet.locator('button[value="confirm"]');
        // Computed, not declared: the confirm button fills with the Failed signal colour.
        expect(await confirm.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
          'rgb(255, 74, 61)',
        );
        expect(
          await sheet
            .locator('button[value="cancel"]')
            .evaluate((element) => element === document.activeElement),
        ).toBe(true);
        await sheet.locator('button[value="cancel"]').click();
        await page.waitForSelector('dialog.sheet-dialog', { state: 'detached' });
        expect((await git(repo, ['branch', '--list', 'old'])).trim()).toContain('old');

        await rowFor(page, 'old').focus();
        await page.keyboard.press('d');
        await page.waitForSelector('dialog.sheet-dialog[open]');
        await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
        await waitForNotice(page, 'Deleted branch old.');
        expect((await git(repo, ['branch', '--list', 'old'])).trim()).toBe('');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'refusal: a checked-out branch is not deleted, even when the server is asked directly',
    async () => {
      const repo = await freshRepository();
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        const outcome = await page.evaluate(
          async (args) => {
            const descriptor = { kind: 'branch-delete', name: args.name };
            const first = await window.lazyfagWrites?.operation(args.repo, descriptor);
            try {
              await window.lazyfagWrites?.operation(args.repo, descriptor, first?.token);
              return 'deleted';
            } catch (error) {
              return error instanceof Error ? error.message : String(error);
            }
          },
          { repo: REPO_ID, name: 'main' },
        );
        expect(outcome).toContain('is checked out');
        expect((await git(repo, ['rev-parse', '--verify', 'refs/heads/main'])).trim()).not.toBe('');
        expect((await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'refusal: git refuses a switch that would overwrite local edits, and nothing moves',
    async () => {
      const repo = await freshRepository();
      const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
      await git(repo, ['switch', '-c', 'side-conflict']);
      await Bun.write(`${repo}/other.txt`, 'committed on the side branch\n');
      await git(repo, [...identity, 'commit', '-q', '-am', 'side change']);
      await git(repo, ['switch', 'main']);
      await Bun.write(`${repo}/other.txt`, 'local edit that git must keep\n');

      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        await rowFor(page, 'side-conflict').locator('button[data-write="branch-switch"]').click();
        await page.waitForSelector('#notices .notice.is-failed');
        expect((await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
        expect(await Bun.file(`${repo}/other.txt`).text()).toBe('local edit that git must keep\n');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );
});
