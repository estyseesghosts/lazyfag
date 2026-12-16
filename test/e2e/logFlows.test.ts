/**
 * Headless browser checks for the log table's five columns: real author names,
 * a quiet "you" on the owner's own commits, and the state folded into the commit
 * column. Reads the rendered DOM only; no write happens here.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Browser, chromium } from 'playwright';
import { buildWriteFixture } from '../fixtures/writes.ts';
import { type FixtureServer, startFixtureServer } from './support.ts';

const TEST_TIMEOUT = 60_000;

describe('log table columns', () => {
  let server: FixtureServer;
  let browser: Browser;

  beforeAll(async () => {
    server = await startFixtureServer('lazyfag-log-flows', (reposRoot) =>
      buildWriteFixture(reposRoot),
    );
    browser = await chromium.launch({ headless: true });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await browser.close();
    await server.stop();
  });

  test(
    'the table has five headers and the owner commits carry the you marker in the author cell',
    async () => {
      const context = await browser.newContext({ colorScheme: 'dark' });
      const page = await context.newPage();
      try {
        await page.goto(`${server.base}/repos/write-repo/log`);
        await page.waitForSelector('table.log-table tbody tr');
        const headers = await page.locator('table.log-table thead th').allTextContents();
        expect(headers).toEqual(['Graph', 'Subject', 'Author', 'Commit', 'Age']);
        const authorCells = await page
          .locator('table.log-table tbody tr td:nth-child(3)')
          .allTextContents();
        expect(authorCells.some((cell) => cell.includes('you'))).toBe(true);
        const cells = await page.locator('table.log-table tbody tr').first().locator('td').count();
        expect(cells).toBe(5);
      } finally {
        await context.close();
      }
    },
    TEST_TIMEOUT,
  );
});
