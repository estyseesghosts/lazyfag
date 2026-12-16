/**
 * Headless browser tests: every page in both appearances, the repository
 * window's views, the help panel and the keyboard flows. Runs with
 * `bun run e2e`. Chromium is the cached build used by Playwright; the browser
 * is never shown (headless only).
 *
 * Markup checks alone let a page with no stylesheet pass, so every page is
 * also checked for what the browser computed: the document type, the loaded
 * stylesheets, the body and frame colours from the design tokens, and the
 * Geist font face actually loaded.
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
import { buildEvolvingRepo, EVOLVING_REPO } from '../fixtures/evolution.ts';

declare global {
  interface Window {
    /** The write client served from /assets/writes.js. */
    lazyfagWrites?: {
      undo(repoId: string): Promise<unknown>;
      undoLast(repoId: string): Promise<unknown>;
      perform(repoId: string, descriptor: Record<string, unknown>): Promise<unknown>;
    };
  }
}

const SHORT_TIMEOUT = 30_000;

/** Pages every appearance must render with the design tokens applied. */
const STYLED_PAGES: readonly string[] = [
  '/',
  '/repos/alpha-git/status',
  '/repos/alpha-git/log',
  '/repos/alpha-git/diff',
  '/repos/alpha-git/refs',
  '/repos/alpha-git/worktrees',
  '/repos/alpha-git/operations',
];

/** Computed colours the design tokens resolve to, per appearance (tokens.css). */
const EXPECTED: Readonly<
  Record<'dark' | 'light', { content: string; ink: string; frame: string }>
> = {
  dark: { content: 'rgb(0, 0, 0)', ink: 'rgb(255, 255, 255)', frame: 'rgb(12, 12, 16)' },
  light: { content: 'rgb(255, 255, 255)', ink: 'rgb(10, 10, 14)', frame: 'rgb(241, 241, 244)' },
};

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

interface ComputedFacts {
  readonly doctype: string;
  readonly stylesheets: number;
  readonly background: string;
  readonly ink: string;
  readonly frameBackground: string | null;
  readonly fontFamily: string;
  readonly geistLoaded: boolean;
  readonly csrfToken: string | null;
}

/** Reads what the browser actually computed for the page, not what the markup asks for. */
async function computedFacts(page: Page): Promise<ComputedFacts> {
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const frame = document.querySelector('.frame');
    const geist = [...document.fonts].some(
      (face) => face.family.replaceAll('"', '') === 'Geist' && face.status === 'loaded',
    );
    return {
      doctype: document.doctype?.name ?? '',
      stylesheets: [...document.styleSheets].filter((sheet) => sheet.cssRules.length > 0).length,
      background: body.backgroundColor,
      ink: body.color,
      frameBackground: frame === null ? null : getComputedStyle(frame).backgroundColor,
      fontFamily: body.fontFamily,
      geistLoaded: geist,
      csrfToken: document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? null,
    };
  });
}

/** Asserts that a page is a complete document whose computed look matches the tokens of one appearance. */
function expectTokenStyling(facts: ComputedFacts, scheme: 'dark' | 'light'): void {
  const expected = EXPECTED[scheme];
  expect(facts.doctype).toBe('html');
  expect(facts.stylesheets).toBeGreaterThanOrEqual(2);
  expect(facts.background).toBe(expected.content);
  expect(facts.ink).toBe(expected.ink);
  expect(facts.frameBackground).toBe(expected.frame);
  expect(facts.fontFamily).toContain('Geist');
  expect(facts.geistLoaded).toBe(true);
  expect(facts.csrfToken).not.toBeNull();
  expect(facts.csrfToken?.length ?? 0).toBeGreaterThanOrEqual(32);
}

describe('browser', () => {
  let root: string;
  let cacheDir: string;
  let started: StartedServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-e2e-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-e2e-cache-'));
    await buildFixtures(join(root, 'repos'));
    await buildEvolvingRepo(join(root, 'repos'));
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
      for (const path of STYLED_PAGES) {
        test(
          `${path} is a complete document styled with the tokens`,
          async () => {
            const { context, page, errors } = await open(scheme, path);
            try {
              await page.waitForSelector('.frame', { state: 'visible' });
              expectTokenStyling(await computedFacts(page), scheme);
              expect(errors).toEqual([]);
            } finally {
              await context.close();
            }
          },
          SHORT_TIMEOUT,
        );
      }

      test(
        'the dashboard lists repositories with cells and no inline styles',
        async () => {
          const { context, page, errors } = await open(scheme, '/');
          try {
            await page.waitForSelector('table.table tr[data-repo]', { state: 'visible' });
            const cellText = await page
              .locator('tr[data-repo] [data-cell="size"]')
              .first()
              .textContent();
            expect((cellText ?? '').trim().length).toBeGreaterThan(0);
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
        'the repository window shows its log with graph markup and a laid-out graph',
        async () => {
          const { context, page, errors } = await open(scheme, '/repos/alpha-git/log');
          try {
            await page.waitForSelector('table.log-table svg.graph', { state: 'visible' });
            await waitForCurrentView(page, 'Log');
            const graphWidth = await page
              .locator('table.log-table svg.graph')
              .first()
              .evaluate((element) => element.getBoundingClientRect().width);
            expect(graphWidth).toBeGreaterThan(0);
            const nodeFill = await page
              .locator('table.log-table circle.node')
              .first()
              .evaluate((element) => getComputedStyle(element).fill);
            expect(nodeFill).not.toBe('none');
            expect(errors).toEqual([]);
          } finally {
            await context.close();
          }
        },
        SHORT_TIMEOUT,
      );

      test(
        'the log inspector is 280px wide, on the inspector surface, beside the commits',
        async () => {
          const { context, page, errors } = await open(scheme, '/repos/alpha-git/log');
          try {
            await page.waitForSelector('aside.inspector', { state: 'visible' });
            const facts = await page.locator('aside.inspector').evaluate((element) => ({
              width: element.getBoundingClientRect().width,
              background: getComputedStyle(element).backgroundColor,
              inspectorTop: element.getBoundingClientRect().top,
              tableTop:
                document.querySelector('table.log-table')?.getBoundingClientRect().top ?? -1,
            }));
            expect(facts.width).toBe(280);
            expect(facts.background).toBe(EXPECTED[scheme].content);
            expect(Math.abs(facts.inspectorTop - facts.tableTop)).toBeLessThan(80);
            expect(errors).toEqual([]);
          } finally {
            await context.close();
          }
        },
        SHORT_TIMEOUT,
      );

      test(
        'the source list shows branches and remotes as read-only rows in the token colours',
        async () => {
          const { context, page, errors } = await open(scheme, '/repos/alpha-git/status');
          try {
            await page.waitForSelector('nav.source .source-item', { state: 'visible' });
            const facts = await page.evaluate(() => {
              const current = document.querySelector('nav.source .source-item.is-current');
              const plain = document.querySelector('nav.source .source-item:not(.is-current)');
              return {
                currentText: current?.textContent ?? '',
                currentColor: current === null ? '' : getComputedStyle(current).color,
                plainColor: plain === null ? '' : getComputedStyle(plain).color,
                plainFont: plain === null ? '' : getComputedStyle(plain).fontSize,
                linksInItems: document.querySelectorAll('nav.source .source-item a').length,
                remoteText: [...document.querySelectorAll('nav.source .source-item')]
                  .map((item) => item.textContent)
                  .join('|'),
              };
            });
            const colors =
              scheme === 'dark'
                ? { current: 'rgb(255, 255, 255)', plain: 'rgb(168, 168, 180)' }
                : { current: 'rgb(10, 10, 14)', plain: 'rgb(85, 85, 95)' };
            expect(facts.currentText).toContain('main');
            expect(facts.currentColor).toBe(colors.current);
            expect(facts.plainColor).toBe(colors.plain);
            expect(facts.plainFont).toBe('13px');
            expect(facts.linksInItems).toBe(0);
            expect(facts.remoteText).toContain('origin');
            expect(facts.remoteText).toContain('estyseesghosts');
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
            const panelBox = await page
              .locator('#help')
              .evaluate((element) => element.getBoundingClientRect().width);
            expect(panelBox).toBeGreaterThan(0);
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
    'the dashboard Measure sizes button queues a measure with a POST and the scan line shows its age',
    async () => {
      const { context, page, errors } = await open('dark', '/');
      try {
        await page.waitForSelector('[data-monitor="measure"]', { state: 'visible' });
        const [response] = await Promise.all([
          page.waitForResponse(
            (reply) =>
              reply.url().endsWith('/api/monitor/measure') && reply.request().method() === 'POST',
          ),
          page.click('[data-monitor="measure"]'),
        ]);
        expect(response.status()).toBe(202);
        const scan = await page.locator('[data-scan-status]').evaluate((element) => ({
          text: element.textContent,
          font: getComputedStyle(element).fontFamily,
        }));
        expect(scan.text).toMatch(/^scanned /);
        expect(scan.font).toContain('Geist Mono');
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    },
    SHORT_TIMEOUT,
  );

  test(
    'the write client posts with the page token and a refused undo says why',
    async () => {
      const { context, page, errors } = await open('dark', '/repos/alpha-git/status');
      try {
        const outcome = await page.evaluate(async () => {
          const writes = window.lazyfagWrites;
          if (writes === undefined) {
            return { loaded: false, message: '', status: 0 };
          }
          try {
            await writes.undo('alpha-git');
            return { loaded: true, message: 'no error', status: 200 };
          } catch (error) {
            const failure = error as { message?: string; status?: number };
            return { loaded: true, message: failure.message ?? '', status: failure.status ?? 0 };
          }
        });
        expect(outcome.loaded).toBe(true);
        expect(outcome.status).toBe(409);
        expect(outcome.message).toContain('nothing to undo');
        // The browser logs every non-2xx response as a console error; this refusal is the one expected.
        const unexpected = errors.filter(
          (text) =>
            text !==
            'Failed to load resource: the server responded with a status of 409 (Conflict)',
        );
        expect(unexpected).toEqual([]);
      } finally {
        await context.close();
      }
    },
    SHORT_TIMEOUT,
  );

  test(
    'list and view keys move focus and switch views',
    async () => {
      const { context, page, errors } = await open('dark', '/repos/alpha-git/log');
      try {
        await page.keyboard.press('j');
        const focusedTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
        expect(focusedTag).toBe('A');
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
        await page.waitForURL((url) => (url.searchParams.get('q') ?? '') === '');
        const value = await page.locator('#filter').inputValue();
        expect(value).toBe('');
      } finally {
        await context.close();
      }
    },
    SHORT_TIMEOUT,
  );

  for (const choice of ['system', 'light', 'dark'] as const) {
    for (const system of ['dark', 'light'] as const) {
      test(
        `the Appearance ${choice} with a ${system} system paints the matching tokens on the first load`,
        async () => {
          const context = await browser.newContext({ colorScheme: system });
          await context.addCookies([{ name: 'lazyfag-appearance', value: choice, url: base }]);
          const page = await context.newPage();
          const errors: string[] = [];
          page.on('pageerror', (error) => errors.push(error.message));
          try {
            await page.goto(`${base}/`);
            await page.waitForSelector('.frame', { state: 'visible' });
            const painted =
              choice === 'light' || (choice === 'system' && system === 'light') ? 'light' : 'dark';
            const facts = await page.evaluate(() => ({
              appearance: document.documentElement.getAttribute('data-appearance'),
              background: getComputedStyle(document.body).backgroundColor,
              frame: getComputedStyle(document.querySelector('.frame') as Element).backgroundColor,
            }));
            expect(facts.appearance).toBe(choice);
            expect(facts.background).toBe(EXPECTED[painted].content);
            expect(facts.frame).toBe(EXPECTED[painted].frame);
            expect(errors).toEqual([]);
          } finally {
            await context.close();
          }
        },
        SHORT_TIMEOUT,
      );
    }
  }

  test(
    'the Appearance control saves the choice, applies it at once, and keeps it on reload',
    async () => {
      const { context, page, errors } = await open('dark', '/preferences');
      try {
        await page.waitForSelector('input[name="appearance"][value="dark"]', { state: 'attached' });
        await page.locator('label.seg-item', { hasText: 'Light' }).click();
        await page.waitForFunction(
          () => document.documentElement.getAttribute('data-appearance') === 'light',
        );
        const chosen = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        expect(chosen).toBe(EXPECTED.light.content);

        await page.reload();
        await page.waitForSelector('.frame', { state: 'visible' });
        const after = await page.evaluate(() => ({
          appearance: document.documentElement.getAttribute('data-appearance'),
          background: getComputedStyle(document.body).backgroundColor,
          checked: document
            .querySelector('input[name="appearance"]:checked')
            ?.getAttribute('value'),
        }));
        expect(after.appearance).toBe('light');
        expect(after.background).toBe(EXPECTED.light.content);
        expect(after.checked).toBe('light');
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    },
    SHORT_TIMEOUT,
  );

  // The muted link colour of the Evolution list, from the tokens for each appearance.
  const MUTED: Readonly<Record<'dark' | 'light', string>> = {
    dark: 'rgb(168, 168, 180)',
    light: 'rgb(85, 85, 95)',
  };

  for (const scheme of ['dark', 'light'] as const) {
    test(
      `the jj Evolution list opens an interdiff from the v key, in the ${scheme} token colours`,
      async () => {
        const { context, page, errors } = await open(scheme, `/repos/${EVOLVING_REPO}/log`);
        try {
          await page.waitForSelector('[data-evolution-item]', { state: 'visible' });
          const items = page.locator('[data-evolution-item]');
          expect(await items.count()).toBeGreaterThanOrEqual(4);
          const color = await items.first().evaluate((element) => getComputedStyle(element).color);
          expect(color).toBe(MUTED[scheme]);

          // v moves focus into the list at its first version, a snapshot with no content change.
          await page.keyboard.press('v');
          const first = await page.evaluate(
            () => document.activeElement?.hasAttribute('data-evolution-item') ?? false,
          );
          expect(first).toBe(true);
          await page.keyboard.press('Tab');
          // The second version is the describe before the last edit; its interdiff adds one line.
          await page.keyboard.press('Enter');
          await page.waitForSelector('.diff-note', { state: 'visible' });
          expect(page.url()).toContain(`/repos/${EVOLVING_REPO}/diff?rev=`);
          expect(page.url()).toContain('&from=');
          await page.locator('.file-link', { hasText: 'f.txt' }).click();
          await page.waitForSelector('.diff-line.is-add', { state: 'visible' });
          const added = await page.locator('.diff-line.is-add .code').allTextContents();
          expect(added).toEqual(['d']);
          expect(errors).toEqual([]);
        } finally {
          await context.close();
        }
      },
      SHORT_TIMEOUT,
    );
  }
});
