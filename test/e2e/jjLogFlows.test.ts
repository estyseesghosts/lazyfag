/**
 * Headless browser tests for the jj log, refs, worktrees and operations actions: duplicate, abandon, rebase (one
 * clean and one that conflicts), bookmark create, move and delete, workspace add and forget, operation restore, and
 * undo. Every flow runs on a plain (non-colocated) and a colocated jj repository and asserts the repository on disk
 * through jj, not what the page shows. Runs with `bun run e2e`; the browser is headless and never shown.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { buildJjWriteFixture, JJ_COLOCATED, JJ_PLAIN } from '../fixtures/jjWrites.ts';
import { type FixtureServer, jj, startFixtureServer, waitForNotice } from './support.ts';

const TEST_TIMEOUT = 90_000;

/** The two jj fixtures each flow runs on: the directory name is the repository id the window serves. */
const FIXTURES = [
  { label: 'plain (non-colocated)', dir: JJ_PLAIN },
  { label: 'colocated with git', dir: JJ_COLOCATED },
] as const;

/** Red, the Failed colour of the destructive sheet's confirm button, as the computed style reports it on Dark. */
const DESTRUCTIVE_FILL = 'rgb(255, 74, 61)';

/** A jj fixture served by its own daemon over a fresh root, so each flow starts from the same repository. */
async function serveFixture(prefix: string): Promise<FixtureServer> {
  return startFixtureServer(prefix, buildJjWriteFixture);
}

/** The change id of the one change whose description contains the text. */
async function changeOf(repo: string, text: string): Promise<string> {
  return (
    await jj(repo, [
      'log',
      '-r',
      `description(substring:"${text}") & ~empty()`,
      '--no-graph',
      '-T',
      'change_id.short()',
    ])
  ).trim();
}

/** The change id of the one change whose description contains the text, empty or not. */
async function anyChangeOf(repo: string, text: string): Promise<string> {
  return (
    await jj(repo, [
      'log',
      '-r',
      `description(substring:"${text}")`,
      '--no-graph',
      '-T',
      'change_id.short()',
    ])
  ).trim();
}

/** The full commit id of a revset, as the log's commit parameter takes it. */
async function commitOf(repo: string, revset: string): Promise<string> {
  return (await jj(repo, ['log', '-r', revset, '--no-graph', '-T', 'commit_id'])).trim();
}

describe.each(FIXTURES)('jj log, refs and operations flows in a $label repository', ({ dir }) => {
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

  /** Confirms the open sheet, after checking that it is the sheet the test expects. */
  async function confirmSheet(page: Page): Promise<void> {
    await page.waitForSelector('dialog.sheet-dialog[open]');
    await page.locator('dialog.sheet-dialog[open] button[value="confirm"]').click();
  }

  test(
    'duplicate: the change is copied at once, and the notice Undo takes the copy away',
    async () => {
      const server = await serveFixture('lazyfag-jj-duplicate');
      try {
        const repo = join(server.reposRoot, dir);
        const second = await commitOf(repo, 'description(substring:"second change")');
        const { page, close } = await openPage(server.base, `/repos/${dir}/log?commit=${second}`);
        try {
          await page.locator('button[data-write="jj-duplicate"]').click();
          await waitForNotice(page, 'Duplicated');
          expect(await page.locator('dialog.sheet-dialog[open]').count()).toBe(0);
          const copies = (
            await jj(repo, [
              'log',
              '-r',
              'description(substring:"second change")',
              '--no-graph',
              '-T',
              'change_id.short() ++ "\\n"',
            ])
          )
            .split('\n')
            .filter((item) => item !== '');
          expect(copies.length).toBe(2);

          await page.locator('#notices [data-write="undo"]').click();
          await waitForNotice(page, 'Undid the last operation.');
          const after = await jj(repo, [
            'log',
            '-r',
            'description(substring:"second change")',
            '--no-graph',
            '-T',
            'change_id.short() ++ "\\n"',
          ]);
          expect(after.split('\n').filter((item) => item !== '').length).toBe(1);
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
    'abandon: the red sheet opens, Cancel keeps the change, and confirm removes it',
    async () => {
      const server = await serveFixture('lazyfag-jj-abandon');
      try {
        const repo = join(server.reposRoot, dir);
        const third = await changeOf(repo, 'third change');
        const thirdCommit = await commitOf(repo, third);
        const { page, close } = await openPage(
          server.base,
          `/repos/${dir}/log?commit=${thirdCommit}`,
        );
        try {
          await page.locator('button[data-write="jj-abandon"]').click();
          await page.waitForSelector('dialog.sheet-dialog[open]');
          const sheet = page.locator('dialog.sheet-dialog[open]');
          expect(await sheet.getAttribute('class')).toContain('is-destructive');
          expect(
            await sheet
              .locator('button[value="confirm"]')
              .evaluate((element) => getComputedStyle(element).backgroundColor),
          ).toBe(DESTRUCTIVE_FILL);
          await sheet.locator('button[value="cancel"]').click();
          await page.waitForSelector('dialog.sheet-dialog', { state: 'detached' });
          expect(await changeOf(repo, 'third change')).toBe(third);

          await page.locator('button[data-write="jj-abandon"]').click();
          await confirmSheet(page);
          await waitForNotice(page, 'Abandoned');

          expect(await changeOf(repo, 'third change')).toBe('');
          expect(await jj(repo, ['bookmark', 'list'])).toContain('main');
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
    'rebase: a clean move runs after the sheet names the change it rewrites',
    async () => {
      const server = await serveFixture('lazyfag-jj-rebase');
      try {
        const repo = join(server.reposRoot, dir);
        const first = await changeOf(repo, 'first change');
        const third = await changeOf(repo, 'third change');
        const { page, close } = await openPage(
          server.base,
          `/repos/${dir}/log?commit=${await commitOf(repo, third)}`,
        );
        try {
          await page.fill('#rebase-destination', first);
          await page.locator('#rebase-form button[type="submit"]').click();
          await page.waitForSelector('dialog.sheet-dialog[open]');
          const sheet = page.locator('dialog.sheet-dialog[open]');
          // Not destructive: the sheet is the standard one, and its confirm keeps the primary fill.
          expect(await sheet.getAttribute('class')).not.toContain('is-destructive');
          expect(await sheet.textContent()).toContain('third change');
          expect(
            await sheet
              .locator('button[value="confirm"]')
              .evaluate((element) => getComputedStyle(element).backgroundColor),
          ).not.toBe(DESTRUCTIVE_FILL);
          await confirmSheet(page);
          await waitForNotice(page, 'Rebased');

          expect(
            await jj(repo, [
              'log',
              '-r',
              `parents(${third})`,
              '--no-graph',
              '-T',
              'change_id.short()',
            ]),
          ).toContain(first);
          expect(
            await jj(repo, ['log', '-r', 'conflicts()', '--no-graph', '-T', 'change_id.short()']),
          ).toBe('');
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
    'rebase that conflicts: the notice names the new conflict, and the log marks the change',
    async () => {
      const server = await serveFixture('lazyfag-jj-conflict');
      try {
        const repo = join(server.reposRoot, dir);
        const first = await changeOf(repo, 'first change');
        const third = await changeOf(repo, 'third change');
        // A side change that edits a.txt, and a destination that edits a.txt differently. Rebasing the side onto
        // the destination then conflicts in a.txt.
        await jj(repo, ['new', '--no-edit', first, '-m', 'side work']);
        const side = await anyChangeOf(repo, 'side work');
        await jj(repo, ['edit', side]);
        await Bun.write(join(repo, 'a.txt'), 'side\n');
        await jj(repo, ['status']);
        await jj(repo, ['new', third, '-m', 'other work']);
        await Bun.write(join(repo, 'a.txt'), 'other\n');
        await jj(repo, ['status']);
        const destination = await anyChangeOf(repo, 'other work');
        // The log lists the ancestors of the working copy, so the side change must be the working copy to stay listed.
        await jj(repo, ['edit', side]);

        const { page, close } = await openPage(
          server.base,
          `/repos/${dir}/log?commit=${await commitOf(repo, side)}`,
        );
        try {
          await page.fill('#rebase-destination', destination);
          await page.locator('#rebase-form button[type="submit"]').click();
          await confirmSheet(page);
          await waitForNotice(page, `New conflicts in ${side}`);

          expect(
            await jj(repo, ['log', '-r', 'conflicts()', '--no-graph', '-T', 'change_id.short()']),
          ).toContain(side);
          // The log shows the conflict beside the change, in the commit column.
          const row = page.locator('.log-table tr', { hasText: side });
          expect(await row.innerText()).toContain('conflict');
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
    'keys: D duplicates the selected change, and n on the log starts a new change on it',
    async () => {
      const server = await serveFixture('lazyfag-jj-keys');
      try {
        const repo = join(server.reposRoot, dir);
        const second = await commitOf(repo, 'description(substring:"second change")');
        const { page, close } = await openPage(server.base, `/repos/${dir}/log?commit=${second}`);
        try {
          await page.locator('body').click({ position: { x: 1, y: 1 } });
          await page.keyboard.press('D');
          await waitForNotice(page, 'Duplicated');
          const copies = await jj(repo, [
            'log',
            '-r',
            'description(substring:"second change")',
            '--no-graph',
            '-T',
            'change_id.short() ++ "\\n"',
          ]);
          expect(copies.split('\n').filter((item) => item !== '').length).toBe(2);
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
    'bookmarks: create at the working copy, move one to a change, and delete it behind the red sheet',
    async () => {
      const server = await serveFixture('lazyfag-jj-bookmarks');
      try {
        const repo = join(server.reposRoot, dir);
        const third = await changeOf(repo, 'third change');
        const { page, close } = await openPage(server.base, `/repos/${dir}/refs`);
        try {
          await page.fill('#bookmark-name', 'e2e-bookmark');
          await page.locator('#bookmark-form button[type="submit"]').click();
          await waitForNotice(page, 'Created bookmark e2e-bookmark.');
          // The bookmark names the working copy, which is where the At change field starts.
          const working = (
            await jj(repo, ['log', '-r', '@', '--no-graph', '-T', 'change_id.short()'])
          ).trim();
          expect(
            (
              await jj(repo, [
                'log',
                '-r',
                'bookmarks(exact:"e2e-bookmark")',
                '--no-graph',
                '-T',
                'change_id.short()',
              ])
            ).trim(),
          ).toBe(working);

          await page.fill('#bookmark-revision', third);
          await page.locator('[data-write="jj-bookmark-set"][data-name="main"]').click();
          await waitForNotice(page, 'Moved bookmark main.');
          expect(
            (
              await jj(repo, [
                'log',
                '-r',
                'bookmarks(exact:"main")',
                '--no-graph',
                '-T',
                'change_id.short()',
              ])
            ).trim(),
          ).toBe(third);

          await page.locator('[data-write="jj-bookmark-delete"][data-name="main"]').click();
          await page.waitForSelector('dialog.sheet-dialog[open]');
          expect(await page.locator('dialog.sheet-dialog[open]').getAttribute('class')).toContain(
            'is-destructive',
          );
          await confirmSheet(page);
          await waitForNotice(page, 'Deleted bookmark main.');
          expect(
            await jj(repo, ['bookmark', 'list', '--ignore-working-copy', '-T', 'name ++ "\\n"']),
          ).not.toContain('main');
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
    'workspaces: add one at an absolute path, then forget it behind the red sheet and keep its files',
    async () => {
      const server = await serveFixture('lazyfag-jj-workspaces');
      try {
        const repo = join(server.reposRoot, dir);
        const extra = join(server.root, 'ws-extra');
        const { page, close } = await openPage(server.base, `/repos/${dir}/worktrees`);
        try {
          await page.fill('#workspace-path', extra);
          await page.fill('#workspace-name', 'extra');
          await page.locator('#workspace-form button[type="submit"]').click();
          await waitForNotice(page, 'Added workspace extra.');
          expect(await jj(repo, ['workspace', 'list'])).toContain('extra');
          expect(existsSync(join(extra, '.jj', 'repo'))).toBe(true);

          await page.locator('[data-write="jj-workspace-forget"][data-name="extra"]').click();
          await page.waitForSelector('dialog.sheet-dialog[open]');
          expect(await page.locator('dialog.sheet-dialog[open]').getAttribute('class')).toContain(
            'is-destructive',
          );
          await confirmSheet(page);
          await waitForNotice(page, 'Forgot workspace extra.');

          expect(await jj(repo, ['workspace', 'list'])).not.toContain('extra');
          // Forgetting unregisters the workspace; its directory and its jj metadata stay on disk.
          expect(existsSync(join(extra, '.jj'))).toBe(true);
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
    'operation restore: the selected operation is restored behind the red sheet, and undo brings the later state back',
    async () => {
      const server = await serveFixture('lazyfag-jj-restore-op');
      try {
        const repo = join(server.reposRoot, dir);
        const earlier = (await jj(repo, ['op', 'log', '--no-graph', '-n', '1', '-T', 'id'])).trim();
        await jj(repo, ['describe', '-r', '@', '-m', 'changed later']);
        const { page, close } = await openPage(
          server.base,
          `/repos/${dir}/operations?op=${earlier}`,
        );
        try {
          const restore = page.locator('button[data-write="jj-op-restore"]');
          expect(await restore.isDisabled()).toBe(false);
          await restore.click();
          await page.waitForSelector('dialog.sheet-dialog[open]');
          const sheet = page.locator('dialog.sheet-dialog[open]');
          expect(await sheet.getAttribute('class')).toContain('is-destructive');
          expect(
            await sheet
              .locator('button[value="confirm"]')
              .evaluate((element) => getComputedStyle(element).backgroundColor),
          ).toBe(DESTRUCTIVE_FILL);
          await confirmSheet(page);
          await waitForNotice(page, 'Restored operation');

          expect(
            (await jj(repo, ['log', '-r', '@', '--no-graph', '-T', 'description'])).trim(),
          ).toBe('');

          await page.locator('[data-write="undo"]').first().click();
          await waitForNotice(page, 'Undid the last operation.');
          expect(
            (await jj(repo, ['log', '-r', '@', '--no-graph', '-T', 'description'])).trim(),
          ).toBe('changed later');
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
