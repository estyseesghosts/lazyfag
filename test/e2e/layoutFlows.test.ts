/**
 * Headless browser checks for the layout fix: columns sized to their content with the primary text column
 * widest, names and badges never clipped, unwrapped rows 26px, related repositories collapsed under their
 * parent and opened by the triangle and the arrow keys, and links drawn in the link and ink tokens. Each check
 * runs at 1280px and 1920px in both appearances. Reads the rendered page only; nothing is written.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import { buildFixtures } from '../fixtures/build.ts';
import { type FixtureServer, startFixtureServer } from './support.ts';

const TEST_TIMEOUT = 90_000;
const WIDTHS: readonly number[] = [1280, 1920];
const SCHEMES: readonly ('dark' | 'light')[] = ['dark', 'light'];

/**
 * The colours a link may use, from docs/design/design.md section 1 and tokens.css: the link token, the ink
 * and muted ink of the row, and the chosen ink of the current view's link. None is the browser's visited purple.
 */
const LINK_TOKENS: Readonly<Record<'dark' | 'light', readonly string[]>> = {
  dark: ['rgb(255, 111, 156)', 'rgb(255, 255, 255)', 'rgb(168, 168, 180)', 'rgb(0, 0, 0)'],
  light: ['rgb(194, 31, 92)', 'rgb(10, 10, 14)', 'rgb(85, 85, 95)', 'rgb(255, 255, 255)'],
};

describe('layout', () => {
  let server: FixtureServer;
  let browser: Browser;

  beforeAll(async () => {
    server = await startFixtureServer('lazyfag-layout-flows', (reposRoot) =>
      buildFixtures(reposRoot),
    );
    browser = await chromium.launch({ headless: true });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await browser.close();
    await server.stop();
  });

  /** A page at one width and appearance, with its own context so nothing carries over. */
  async function openPage(
    scheme: 'dark' | 'light',
    width: number,
    path: string,
  ): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({
      colorScheme: scheme,
      viewport: { width, height: 900 },
    });
    const page = await context.newPage();
    await page.goto(`${server.base}${path}`);
    return { context, page };
  }

  for (const scheme of SCHEMES) {
    for (const width of WIDTHS) {
      describe(`${scheme} at ${width}px`, () => {
        test(
          'on the dashboard the repository column is wider than every fixed column, and nothing clips',
          async () => {
            const { context, page } = await openPage(scheme, width, '/');
            try {
              await page.waitForSelector('table.table tbody tr[data-repo]');
              const measured = await page.evaluate(() => {
                const row = document.querySelector('table.table tbody tr[data-repo]');
                const cells = row ? [...row.children] : [];
                const widths = cells.map((cell) => Math.round(cell.getBoundingClientRect().width));
                const primary = cells.findIndex((cell) => cell.classList.contains('is-primary'));
                const clipped = [...document.querySelectorAll('.repo-name, .repo-name a, .badge')]
                  .filter((element) => element.scrollWidth > element.clientWidth + 1)
                  .map((element) => element.textContent.trim());
                return { widths, primary, clipped };
              });
              expect(measured.primary).toBeGreaterThanOrEqual(0);
              const fixed = measured.widths.filter((_, index) => index !== measured.primary);
              expect(measured.widths[measured.primary] ?? 0).toBeGreaterThan(Math.max(...fixed));
              expect(measured.clipped).toEqual([]);
            } finally {
              await context.close();
            }
          },
          TEST_TIMEOUT,
        );

        test(
          'on the log the subject column is wider than every fixed column, and unwrapped rows stay 26px',
          async () => {
            const { context, page } = await openPage(scheme, width, '/repos/alpha-git/log');
            try {
              await page.waitForSelector('table.log-table tbody tr');
              const measured = await page.evaluate(() => {
                const heads = [...document.querySelectorAll('table.log-table thead th')];
                const widths = heads.map((head) => Math.round(head.getBoundingClientRect().width));
                const primary = heads.findIndex((head) => head.textContent.trim() === 'Subject');
                const heights = [...document.querySelectorAll('table.log-table tbody tr')].map(
                  (row) => row.getBoundingClientRect().height,
                );
                return { widths, primary, heights };
              });
              const fixed = measured.widths.filter((_, index) => index !== measured.primary);
              expect(measured.widths[measured.primary] ?? 0).toBeGreaterThan(Math.max(...fixed));
              // The header's collapsed bottom border splits half a pixel into the first body row, so that
              // row may measure 26.5px. Every later single-line row must measure exactly 26px.
              expect(measured.heights.length).toBeGreaterThan(1);
              expect(measured.heights[0] ?? 0).toBeLessThanOrEqual(26.5);
              for (const height of measured.heights.slice(1)) {
                expect(height).toBe(26);
              }
            } finally {
              await context.close();
            }
          },
          TEST_TIMEOUT,
        );

        test(
          'related repositories are collapsed by default, and the triangle and arrow keys open them',
          async () => {
            const { context, page } = await openPage(scheme, width, '/');
            try {
              await page.waitForSelector('[data-disclosure]');
              const visibleChildren = () =>
                page.evaluate(
                  () =>
                    [...document.querySelectorAll('tr[data-parent]')].filter(
                      (row) => !(row as HTMLElement).hidden,
                    ).length,
                );
              const expanded = (repoId: string) =>
                page.evaluate(
                  (id) =>
                    document
                      .querySelector(`tr[data-repo="${id}"] [data-disclosure]`)
                      ?.getAttribute('aria-expanded') ?? null,
                  repoId,
                );
              expect(await visibleChildren()).toBe(0);
              expect(await expanded('epsilon-main')).toBe('false');

              await page.locator('tr[data-repo="epsilon-main"] [data-disclosure]').click();
              expect(await expanded('epsilon-main')).toBe('true');
              expect(await visibleChildren()).toBeGreaterThan(0);

              await page.locator('tr[data-repo="epsilon-main"] [data-list-item]').focus();
              await page.keyboard.press('ArrowLeft');
              expect(await expanded('epsilon-main')).toBe('false');
              expect(await visibleChildren()).toBe(0);

              await page.keyboard.press('ArrowRight');
              expect(await expanded('epsilon-main')).toBe('true');
              await page.keyboard.press('ArrowRight');
              const focusedRow = await page.evaluate(
                () =>
                  document.activeElement?.closest('tr[data-repo]')?.getAttribute('data-parent') ??
                  null,
              );
              expect(focusedRow).toBe('epsilon-main');
            } finally {
              await context.close();
            }
          },
          TEST_TIMEOUT,
        );

        test(
          'every link uses a token colour, never the visited purple',
          async () => {
            for (const path of ['/', '/repos/alpha-git/log']) {
              const { context, page } = await openPage(scheme, width, path);
              try {
                await page.waitForSelector('a');
                const links = await page.evaluate(() =>
                  [...document.querySelectorAll('a')].map((link) => ({
                    colour: getComputedStyle(link).color,
                    text: link.textContent.trim().slice(0, 30),
                    className: link.className,
                  })),
                );
                expect(links.length).toBeGreaterThan(0);
                const offenders = links.filter(
                  (link) => !LINK_TOKENS[scheme].includes(link.colour),
                );
                expect(offenders).toEqual([]);
              } finally {
                await context.close();
              }
            }
          },
          TEST_TIMEOUT,
        );
      });
    }
  }
});
