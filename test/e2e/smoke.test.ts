/**
 * Headless browser smoke tests: dashboard, repository window and help panel in
 * both appearances. Runs with `bun run e2e`. Chromium is the cached build used
 * by Playwright; the browser is never shown (headless only).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AppConfig } from '../../src/config.ts';
import { type StartedServer, startServer } from '../../src/server/server.ts';
import { buildFixtures } from '../fixtures/build.ts';

const SHORT_TIMEOUT = 30_000;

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

/** Waits until the current source-list entry shows this label. Web-first matchers come from @playwright/test, which is not installed, so this polls the DOM. */
async function waitForCurrentView(page: Page, label: string): Promise<void> {
  await page.waitForFunction(
    (text) => document.querySelector('nav.source a[aria-current="page"]')?.textContent === text,
    label,
  );
}

describe('browser smoke', () => {
  let root: string;
  let cacheDir: string;
  let started: StartedServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-e2e-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-e2e-cache-'));
    await buildFixtures(join(root, 'repos'));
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
  }, SHORT_TIMEOUT);

  afterAll(async () => {
    await browser.close();
    await started.server.stop(true);

    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  async function open(
    scheme: 'dark' | 'light',
    path: string,
  ): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
    const context = await browser.newContext({ colorScheme: scheme });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    await page.goto(`${base}${path}`);
    await page.waitForLoadState('load');
    return { context, page, errors };
  }

  for (const scheme of ['dark', 'light'] as const) {
    describe(`${scheme} appearance`, () => {
      test(
        'the dashboard lists repositories with cells, uses the tokens and loads Geist',
        async () => {
          const { context, page, errors } = await open(scheme, '/');
          try {
            await page.waitForSelector('table.table tr[data-repo]', { state: 'visible' });
            const fontLoaded = await page.evaluate(() => document.fonts.check('14px Geist'));
            expect(fontLoaded).toBe(true);
            const background = await page.evaluate(
              () => getComputedStyle(document.body).backgroundColor,
            );
            expect(background).toBe(scheme === 'dark' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
            const inlineStyles = await page.evaluate(
              () => document.querySelectorAll('[style]').length,
            );
            expect(inlineStyles).toBe(0);
            expect(errors).toEqual([]);
          } finally {
            await context.close();
          }
        },
        SHORT_TIMEOUT,
      );

      test(
        'the repository window shows its log with graph markup',
        async () => {
          const { context, page, errors } = await open(scheme, '/repos/alpha-git/log');
          try {
            await page.waitForSelector('table.log-table svg.graph', { state: 'visible' });
            await waitForCurrentView(page, 'Log');
            expect(errors).toEqual([]);
          } finally {
            await context.close();
          }
        },
        SHORT_TIMEOUT,
      );

      test(
        'the help panel opens with ?, traps focus, and closes with Escape',
        async () => {
          const { context, page, errors } = await open(scheme, '/repos/alpha-git/status');
          try {
            await page.locator('nav.source a').first().focus();
            await page.keyboard.press('?');

            await page.waitForFunction(
              () => document.getElementById('help')?.hasAttribute('open') === true,
            );
            for (let index = 0; index < 12; index += 1) {
              await page.keyboard.press('Tab');
              const inside = await page.evaluate(() => {
                return document.getElementById('help')?.contains(document.activeElement) === true;
              });
              expect(inside).toBe(true);
            }
            await page.keyboard.press('Escape');
            await page.waitForFunction(
              () => document.getElementById('help')?.hasAttribute('open') === false,
            );
            expect(errors).toEqual([]);
          } finally {
            await context.close();
          }
        },
        SHORT_TIMEOUT,
      );
    });
  }

  test(
    'list and view keys move focus and switch views',
    async () => {
      const { context, page, errors } = await open('dark', '/repos/alpha-git/log');
      try {
        await page.keyboard.press('j');
        const focusedTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
        expect(focusedTag).toBe('TR');
        await page.keyboard.press(']');
        await waitForCurrentView(page, 'Diff');
        await page.keyboard.press('[');
        await waitForCurrentView(page, 'Log');
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    },
    SHORT_TIMEOUT,
  );

  test(
    'the dashboard filter takes / and Escape clears it',
    async () => {
      const { context, page } = await open('light', '/?q=alpha');
      try {
        await page.keyboard.press('/');
        const focusedId = await page.evaluate(() => document.activeElement?.id ?? '');
        expect(focusedId).toBe('filter');
        await page.keyboard.press('Escape');
        await page.waitForURL(
          (url) => !url.searchParams.has('q') || url.searchParams.get('q') === '',
        );
        const value = await page.locator('#filter').inputValue();
        expect(value).toBe('');
      } finally {
        await context.close();
      }
    },
    SHORT_TIMEOUT,
  );
});
