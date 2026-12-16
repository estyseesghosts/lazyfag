/**
 * Headless browser flows for stashes: push from the Status toolbar and the s
 * key, pop, apply and drop from the Refs view, and two refusals. Each flow
 * reads the stash list and the working tree with git afterwards.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { buildWriteFixture } from '../fixtures/writes.ts';
import { type FixtureServer, git, startFixtureServer, waitForNotice } from './support.ts';

const TEST_TIMEOUT = 60_000;
const REPO_ID = 'write-repo';

/** Changes a tracked file, so there is something for a stash to take. */
async function changeTracked(repo: string, text: string): Promise<void> {
  await Bun.write(join(repo, 'other.txt'), text);
}

describe('stash flows', () => {
  let server: FixtureServer;
  let browser: Browser;
  let dir: string;

  beforeAll(async () => {
    server = await startFixtureServer('lazyfag-stash-flows', (reposRoot) =>
      buildWriteFixture(reposRoot),
    );
    browser = await chromium.launch({ headless: true });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await browser.close();
    await server.stop();
  });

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

  function stashRowFor(page: Page, index: number) {
    return page
      .locator('tr[data-ref-row]')
      .filter({ hasText: `stash@{${index}}` })
      .first();
  }

  async function stashList(repo: string): Promise<string[]> {
    const text = (await git(repo, ['stash', 'list'])).trim();
    return text === '' ? [] : text.split('\n');
  }

  test(
    's on the status view stashes the tracked change; Undo brings it back',
    async () => {
      const repo = await freshRepository();
      await changeTracked(repo, 'stashed by the key\n');
      const { page, close } = await openPage(`/repos/${REPO_ID}/status`);
      try {
        await page.keyboard.press('s');
        await waitForNotice(page, 'Stashed the tracked changes.');
        expect(await stashList(repo)).toHaveLength(1);
        expect((await git(repo, ['status', '--porcelain', '--untracked-files=no'])).trim()).toBe(
          '',
        );

        await page.locator('#notices [data-write="undo"]').click();
        await waitForNotice(page, 'Undid the last operation.');
        expect(await stashList(repo)).toHaveLength(0);
        expect(await readFile(join(repo, 'other.txt'), 'utf8')).toBe('stashed by the key\n');
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'g on a focused stash row pops it: the change returns and the entry is gone',
    async () => {
      const repo = await freshRepository();
      await changeTracked(repo, 'popped change\n');
      await git(repo, ['stash', 'push', '--message', 'to pop']);
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        await stashRowFor(page, 0).focus();
        await page.keyboard.press('g');
        await waitForNotice(page, 'Popped stash@{0}.');
        expect(await readFile(join(repo, 'other.txt'), 'utf8')).toBe('popped change\n');
        expect(await stashList(repo)).toHaveLength(0);
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'Space applies a stash and keeps it; d drops it behind a sheet that Cancel leaves alone',
    async () => {
      const repo = await freshRepository();
      await changeTracked(repo, 'applied change\n');
      await git(repo, ['stash', 'push', '--message', 'to apply']);
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        await stashRowFor(page, 0).focus();
        await page.keyboard.press(' ');
        await waitForNotice(page, 'Applied stash@{0}.');
        expect(await readFile(join(repo, 'other.txt'), 'utf8')).toBe('applied change\n');
        expect(await stashList(repo)).toHaveLength(1);

        // The change is back in the tree, so the stash is still on the list to drop.
        await git(repo, ['checkout', '--', 'other.txt']);
        await page.reload();
        await stashRowFor(page, 0).focus();
        await page.keyboard.press('d');
        await page.waitForSelector('dialog.sheet-dialog[open]');
        const sheet = page.locator('dialog.sheet-dialog[open]');
        expect(await sheet.textContent()).toContain('git stash drop stash@{0}');
        await sheet.locator('button[value="cancel"]').click();
        await page.waitForSelector('dialog.sheet-dialog', { state: 'detached' });
        expect(await stashList(repo)).toHaveLength(1);

        await stashRowFor(page, 0).focus();
        await page.keyboard.press('d');
        await page.waitForSelector('dialog.sheet-dialog[open]');
        await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
        await waitForNotice(page, 'Dropped stash@{0}.');
        expect(await stashList(repo)).toHaveLength(0);
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'Enter on a focused Drop button opens the drop sheet and applies nothing',
    async () => {
      const repo = await freshRepository();
      await changeTracked(repo, 'must stay stashed\n');
      await git(repo, ['stash', 'push', '--message', 'keep me']);
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        await stashRowFor(page, 0).locator('button[data-write="stash-drop"]').focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('dialog.sheet-dialog[open]');
        await page.locator('dialog.sheet-dialog[open] button[value="cancel"]').click();
        await page.waitForSelector('dialog.sheet-dialog', { state: 'detached' });
        expect(await stashList(repo)).toHaveLength(1);
        expect((await git(repo, ['status', '--porcelain', '--untracked-files=no'])).trim()).toBe(
          '',
        );
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'refusal: stashing a clean tree is refused and no entry is written',
    async () => {
      const repo = await freshRepository();
      const { page, close } = await openPage(`/repos/${REPO_ID}/status`);
      try {
        await page.locator('button[data-write="stash-push"]').click();
        await waitForNotice(page, 'There are no tracked changes to stash.');
        expect(await stashList(repo)).toHaveLength(0);
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'refusal: popping an index that is not on the list is refused',
    async () => {
      const repo = await freshRepository();
      const { page, close } = await openPage(`/repos/${REPO_ID}/refs`);
      try {
        const message = await page.evaluate(async (repoId) => {
          const descriptor = { kind: 'stash-pop', index: 4 };
          try {
            await window.lazyfagWrites?.operation(repoId, descriptor);
            return 'accepted';
          } catch (error) {
            return error instanceof Error ? error.message : String(error);
          }
        }, REPO_ID);
        expect(message).toContain('There is no stash at index 4.');
        expect(await stashList(repo)).toHaveLength(0);
      } finally {
        await close();
      }
    },
    TEST_TIMEOUT,
  );
});
