/**
 * Headless browser tests for the jj working copy: describe, new and commit from the composer, squash and split
 * out a path, and restore a path behind its red sheet, with undo. Every flow runs twice, once on a plain
 * (non-colocated) jj repository and once on a colocated one, and asserts the repository on disk through jj
 * itself, not what the page shows. Runs with `bun run e2e`; the browser is headless and never shown.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { buildJjWriteFixture, JJ_COLOCATED, JJ_PLAIN } from '../fixtures/jjWrites.ts';
import { type FixtureServer, jj, snapshot, startFixtureServer, waitForNotice } from './support.ts';

const TEST_TIMEOUT = 60_000;

/** The two jj fixtures a flow runs on: the directory name is the repository id the window serves. */
const FIXTURES = [
  { label: 'plain (non-colocated)', dir: JJ_PLAIN },
  { label: 'colocated with git', dir: JJ_COLOCATED },
] as const;

/** A jj fixture served by its own daemon over a fresh root, so each flow starts from the same repository. */
async function serveFixture(prefix: string): Promise<FixtureServer> {
  return startFixtureServer(prefix, buildJjWriteFixture);
}

describe.each(FIXTURES)('jj write flows in a $label repository', ({ dir }) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await browser.close();
  });

  /** Opens a page in a fresh context, so a flow's cookies and storage never reach another flow. */
  async function openPage(
    base: string,
    path: string,
  ): Promise<{ page: Page; close: () => Promise<void> }> {
    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();
    await page.goto(`${base}${path}`);
    await page.waitForLoadState('load');
    return { page, close: () => context.close() };
  }

  test(
    'describe: the d key opens the composer, and the working copy takes the message',
    async () => {
      const server = await serveFixture('lazyfag-jj-describe');
      try {
        const repo = join(server.reposRoot, dir);
        const { page, close } = await openPage(server.base, `/repos/${dir}/status`);
        try {
          await page.keyboard.press('d');
          await page.waitForURL(/\/commit\?mode=describe/);
          await page.fill('#composer-subject', 'e2e describe subject');
          await page.locator('#composer button[value="describe"]').click();
          await waitForNotice(page, 'Described the working copy.');

          const described = await jj(repo, ['log', '-r', '@', '--no-graph', '-T', 'description']);
          expect(described).toContain('e2e describe subject');
        } finally {
          await close();
        }
      } finally {
        await server.stop();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'new: the n key opens the composer, and an empty change above the working copy takes the message',
    async () => {
      const server = await serveFixture('lazyfag-jj-new');
      try {
        const repo = join(server.reposRoot, dir);
        const before = (await jj(repo, ['log', '-r', '@', '--no-graph', '-T', 'change_id'])).trim();
        const { page, close } = await openPage(server.base, `/repos/${dir}/status`);
        try {
          await page.keyboard.press('n');
          await page.waitForURL(/\/commit\?mode=new/);
          await page.fill('#composer-subject', 'e2e new subject');
          await page.locator('#composer button[value="new"]').click();
          await waitForNotice(page, 'Started a new change.');

          const after = (
            await jj(repo, ['log', '-r', '@', '--no-graph', '-T', 'change_id'])
          ).trim();
          expect(after).not.toBe(before);
          const described = await jj(repo, ['log', '-r', '@', '--no-graph', '-T', 'description']);
          expect(described).toContain('e2e new subject');
          const parent = await jj(repo, ['log', '-r', '@-', '--no-graph', '-T', 'change_id']);
          expect(parent.trim()).toBe(before);
        } finally {
          await close();
        }
      } finally {
        await server.stop();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'commit: the c key opens the composer, and the working copy becomes a described change with an empty one above',
    async () => {
      const server = await serveFixture('lazyfag-jj-commit');
      try {
        const repo = join(server.reposRoot, dir);
        await Bun.write(join(repo, 'commit.txt'), 'committed by the browser test\n');
        await snapshot(repo);
        const { page, close } = await openPage(server.base, `/repos/${dir}/status`);
        try {
          await page.keyboard.press('c');
          await page.waitForURL(/\/commit\?mode=commit/);
          await page.fill('#composer-subject', 'e2e commit subject');
          await page.locator('#composer button[value="commit"]').click();
          await waitForNotice(page, 'Committed the working copy.');

          const committed = await jj(repo, ['log', '-r', '@-', '--no-graph', '-T', 'description']);
          expect(committed).toContain('e2e commit subject');
          const files = await jj(repo, ['diff', '--summary', '-r', '@-']);
          expect(files).toContain('commit.txt');
          expect((await jj(repo, ['diff', '--summary', '-r', '@'])).trim()).toBe('');
        } finally {
          await close();
        }
      } finally {
        await server.stop();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'squash path: the path moves into the parent with no sheet, and undo from the notice brings it back',
    async () => {
      const server = await serveFixture('lazyfag-jj-squash');
      try {
        const repo = join(server.reposRoot, dir);
        await Bun.write(join(repo, 'sq.txt'), 'squashed by the browser test\n');
        await snapshot(repo);
        const { page, close } = await openPage(server.base, `/repos/${dir}/status`);
        try {
          await page.locator('button[data-write="jj-squash"][data-path="sq.txt"]').click();
          await waitForNotice(page, 'Squashed 1 path(s) into the parent.');
          expect(await page.locator('dialog.sheet-dialog[open]').count()).toBe(0);

          const parentFiles = await jj(repo, ['diff', '--summary', '-r', '@-']);
          expect(parentFiles).toContain('sq.txt');
          expect((await jj(repo, ['diff', '--summary', '-r', '@'])).trim()).toBe('');

          await page.locator('#notices [data-write="undo"]').click();
          await waitForNotice(page, 'Undid the last operation.');
          const restoredFiles = await jj(repo, ['diff', '--summary', '-r', '@']);
          expect(restoredFiles).toContain('sq.txt');
        } finally {
          await close();
        }
      } finally {
        await server.stop();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'split path: the path leaves the working copy as a change with the message above the list',
    async () => {
      const server = await serveFixture('lazyfag-jj-split');
      try {
        const repo = join(server.reposRoot, dir);
        await Bun.write(join(repo, 'sp.txt'), 'split out by the browser test\n');
        await snapshot(repo);
        const { page, close } = await openPage(server.base, `/repos/${dir}/status`);
        try {
          await page.fill('#split-message', 'e2e split out message');
          await page.locator('button[data-write="jj-split"][data-path="sp.txt"]').click();
          await waitForNotice(page, 'Split 1 path(s) out.');
          expect(await page.locator('dialog.sheet-dialog[open]').count()).toBe(0);

          const splitOut = await jj(repo, ['log', '-r', '@-', '--no-graph', '-T', 'description']);
          expect(splitOut).toContain('e2e split out message');
          expect(await jj(repo, ['diff', '--summary', '-r', '@-'])).toContain('sp.txt');
          expect(await jj(repo, ['diff', '--summary', '-r', '@'])).not.toContain('sp.txt');
        } finally {
          await close();
        }
      } finally {
        await server.stop();
      }
    },
    TEST_TIMEOUT,
  );

  test(
    'restore path: Cancel keeps the edit, and confirm restores the path from the parent behind the red sheet',
    async () => {
      const server = await serveFixture('lazyfag-jj-restore');
      try {
        const repo = join(server.reposRoot, dir);
        await Bun.write(join(repo, 'a.txt'), 'changed by the browser test\n');
        await snapshot(repo);
        const { page, close } = await openPage(server.base, `/repos/${dir}/status`);
        try {
          await page.locator('button[data-write="jj-restore"][data-path="a.txt"]').click();
          await page.waitForSelector('dialog.sheet-dialog[open]');
          const sheet = page.locator('dialog.sheet-dialog[open]');
          expect(await sheet.getAttribute('class')).toContain('is-destructive');
          expect(await sheet.textContent()).toContain('a.txt');
          const confirm = sheet.locator('button[value="confirm"]');
          // Computed, not declared: the confirm button fills with the Failed signal colour.
          expect(
            await confirm.evaluate((element) => getComputedStyle(element).backgroundColor),
          ).toBe('rgb(255, 74, 61)');
          await sheet.locator('button[value="cancel"]').click();
          await page.waitForSelector('dialog.sheet-dialog', { state: 'detached' });
          expect(await readFile(join(repo, 'a.txt'), 'utf8')).toBe('changed by the browser test\n');

          await page.locator('button[data-write="jj-restore"][data-path="a.txt"]').click();
          await page.waitForSelector('dialog.sheet-dialog[open]');
          await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
          await waitForNotice(page, 'Restored 1 path(s) from the parent.');

          expect(await readFile(join(repo, 'a.txt'), 'utf8')).toBe('a\n');
          expect((await jj(repo, ['diff', '--summary', '-r', '@'])).trim()).toBe('');
        } finally {
          await close();
        }
      } finally {
        await server.stop();
      }
    },
    TEST_TIMEOUT,
  );
});
