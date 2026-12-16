/** Dashboard cell text, the build folder owner rule and the filter parser. */
import { describe, expect, test } from 'bun:test';
import type { BuildFolderRecord, RepoActivity, RepoSizes } from '../../src/domain/monitoring.ts';
import { unknownOwnership } from '../../src/domain/ownership.ts';
import type { Repo } from '../../src/domain/repo.ts';
import { parseDashboardFilter } from '../../src/server/dashboard.ts';
import {
  activityText,
  buildFoldersByRepo,
  buildText,
  NOT_SCANNED,
  sizeText,
} from '../../src/web/cells.ts';
import { type DashboardFilter, filterHref } from '../../src/web/pages/home.ts';

const NOW_MS = Date.UTC(2026, 11, 15, 12);

function sizes(overrides: Partial<RepoSizes>): RepoSizes {
  return {
    worktreeBytes: 0,
    worktreeFiles: 0,
    gitBytes: null,
    jjBytes: null,
    errorCount: 0,
    skippedLinkCount: 0,
    ...overrides,
  };
}

function activity(overrides: Partial<RepoActivity>): RepoActivity {
  return {
    lastMineCommitUnix: null,
    lastMineScanTruncated: false,
    changedEntries: 0,
    conflicts: 0,
    ahead: null,
    behind: null,
    operation: null,
    ...overrides,
  };
}

function folder(path: string, sizeBytes: number): BuildFolderRecord {
  return {
    path,
    name: path.split('/').pop() ?? path,
    kind: 'Node dependencies',
    sizeBytes,
    fileCount: 1,
    latestMtimeMs: null,
    errorCount: 0,
    skippedLinkCount: 0,
  };
}

function repo(id: string, worktreePath: string, jj: boolean): Repo {
  return {
    id,
    kind: 'normal',
    worktreePath,
    gitDir: `${worktreePath}/.git`,
    commonDir: `${worktreePath}/.git`,
    isBare: false,
    jj: jj
      ? {
          workspacePath: worktreePath,
          repoDir: `${worktreePath}/.jj/repo`,
          storeGitDir: `${worktreePath}/.jj/repo/store/git`,
          colocated: false,
          isMainWorkspace: true,
        }
      : null,
    remotes: [],
    ownership: unknownOwnership(),
  };
}

describe('sizeText', () => {
  test('sums the worktree, git and jj parts, and says not scanned before measuring', () => {
    expect(sizeText(null)).toBe(NOT_SCANNED);
    expect(sizeText(sizes({ worktreeBytes: 1024, gitBytes: 1024, jjBytes: 2048 }))).toBe('4.0 KiB');
  });

  test('marks a total as a lower bound when some entries could not be read', () => {
    expect(sizeText(sizes({ worktreeBytes: 2048, errorCount: 1 }))).toBe('at least 2.0 KiB');
  });
});

describe('buildText', () => {
  test('says not searched yet before the first search finishes', () => {
    expect(buildText([], false)).toBe(NOT_SCANNED);
  });

  test('counts folders and their total once a search has finished', () => {
    expect(buildText([], true)).toBe('none');
    expect(buildText([folder('/w/a/node_modules', 1024)], true)).toBe('1 folder, 1.0 KiB');
    expect(buildText([folder('/w/a/node_modules', 1024), folder('/w/a/target', 1024)], true)).toBe(
      '2 folders, 2.0 KiB',
    );
  });
});

describe('activityText', () => {
  test('says clean only when nothing is pending, and names the age of my last commit', () => {
    expect(activityText(null, NOW_MS)).toBe(NOT_SCANNED);
    const mine = Math.floor(NOW_MS / 1000) - 3 * 86_400;
    expect(activityText(activity({ lastMineCommitUnix: mine }), NOW_MS)).toBe(
      'clean · yours 3 days ago',
    );
    expect(activityText(activity({ changedEntries: 4 }), NOW_MS)).toBe('4 changed');
  });

  test('lists conflicts and an operation in progress ahead of the count of changes', () => {
    expect(
      activityText(activity({ conflicts: 1, operation: 'rebase', changedEntries: 2 }), NOW_MS),
    ).toBe('1 conflicted · rebase in progress · 2 changed');
  });
});

describe('buildFoldersByRepo', () => {
  test('assigns a folder to the deepest repository that contains it, once', () => {
    const outer = repo('outer', '/w/outer', false);
    const inner = repo('outer/inner', '/w/outer/inner', false);
    const byRepo = buildFoldersByRepo(
      [outer, inner],
      [
        folder('/w/outer/node_modules', 10),
        folder('/w/outer/inner/target', 20),
        folder('/w/outside/dist', 30),
      ],
    );
    expect(byRepo.get('outer')?.map((item) => item.path)).toEqual(['/w/outer/node_modules']);
    expect(byRepo.get('outer/inner')?.map((item) => item.path)).toEqual(['/w/outer/inner/target']);
    expect(byRepo.size).toBe(2);
  });

  test('does not match a sibling whose name only starts the same way', () => {
    const app = repo('app', '/w/app', false);
    const byRepo = buildFoldersByRepo([app], [folder('/w/app-two/target', 5)]);
    expect(byRepo.size).toBe(0);
  });
});

describe('dashboard filters', () => {
  test('keeps only known verdicts and kinds, and trims the name', () => {
    const url = new URL('http://127.0.0.1/?verdict=mine&kind=jj&q=%20lazy%20');
    expect(parseDashboardFilter(url)).toEqual({ verdict: 'mine', kind: 'jj', query: 'lazy' });
    const hostile = new URL('http://127.0.0.1/?verdict=%3Cscript%3E&kind=svn');
    expect(parseDashboardFilter(hostile)).toEqual({ verdict: null, kind: null, query: '' });
  });

  test('builds source-list addresses that keep the other filters', () => {
    const current: DashboardFilter = { verdict: null, kind: 'git', query: 'tool' };
    expect(filterHref(current, { verdict: 'shared' })).toBe('/?verdict=shared&kind=git&q=tool');
    expect(filterHref(current, { verdict: null, kind: null, query: '' })).toBe('/');
  });
});
