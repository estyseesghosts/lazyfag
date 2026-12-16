/** Parsers for git and jj output, and the author revset builder. */
import { describe, expect, test } from 'bun:test';
import { requireSuccess } from '../../src/vcs/exec.ts';
import { parseGitAuthorLog, parseGitStatus } from '../../src/vcs/git/activity.ts';
import { countPatchHunks } from '../../src/vcs/git/staging.ts';
import { parseGitWorktreeList } from '../../src/vcs/git/worktrees.ts';
import { buildAuthorRevset, parseJjAuthorLog } from '../../src/vcs/jj/activity.ts';
import { parseJjWorkspaceNames } from '../../src/vcs/jj/workspaces.ts';

describe('parseGitStatus', () => {
  test('reads branch distance and entry counts from porcelain v2', () => {
    const text = [
      '# branch.oid 01a1f0d02c92a6722f4044c4be4d80395d2b4d91',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 .M N... 100644 100644 100644 abc def src/a.ts',
      '2 R. N... 100644 100644 100644 abc def R100 old.ts\tnew.ts',
      'u UU N... 100644 100644 100644 100644 a b c src/conflict.ts',
      '? untracked.txt',
      '',
    ].join('\n');
    expect(parseGitStatus(text)).toEqual({
      ahead: 2,
      behind: 1,
      changedEntries: 3,
      conflictedEntries: 1,
    });
  });

  test('reports no distance without an upstream', () => {
    expect(parseGitStatus('# branch.oid (initial)\n# branch.head main\n')).toEqual({
      ahead: null,
      behind: null,
      changedEntries: 0,
      conflictedEntries: 0,
    });
  });
});

describe('parseGitAuthorLog', () => {
  test('splits email and author time, dropping malformed lines', () => {
    expect(
      parseGitAuthorLog(
        'jules@foxtails.me\t1797375555\nno-tab-here\nsomeone@example.com\tnot-a-number\n',
      ),
    ).toEqual([{ email: 'jules@foxtails.me', authorUnix: 1797375555 }]);
  });
});

describe('parseGitWorktreeList', () => {
  test('reads branch, detached, locked and prunable blocks', () => {
    const text = [
      'worktree /home/terezi/workdir/main',
      'HEAD 01a1f0d02c92a6722f4044c4be4d80395d2b4d91',
      'branch refs/heads/main',
      '',
      'worktree /home/terezi/workdir/topic',
      'HEAD 635ae04ce3760a13d926b72dbd08e381e492c494',
      'detached',
      'locked on a removable drive',
      '',
      'worktree /home/terezi/workdir/gone',
      'HEAD 635ae04ce3760a13d926b72dbd08e381e492c494',
      'branch refs/heads/old',
      'prunable gitdir file points to non-existent location',
      '',
    ].join('\n');
    expect(parseGitWorktreeList(text)).toEqual([
      { path: '/home/terezi/workdir/main', branch: 'main', locked: false, prunable: false },
      { path: '/home/terezi/workdir/topic', branch: null, locked: true, prunable: false },
      { path: '/home/terezi/workdir/gone', branch: 'old', locked: false, prunable: true },
    ]);
  });
});

describe('parseJjAuthorLog', () => {
  test('reads the email and epoch seconds the template emits', () => {
    expect(parseJjAuthorLog('jules@foxtails.me\t1797377332\n')).toEqual([
      { email: 'jules@foxtails.me', authorUnix: 1797377332 },
    ]);
  });
});

describe('parseJjWorkspaceNames', () => {
  test('keeps names and drops the current-workspace marker and paths', () => {
    const text = [
      'default (current): . yryyqvxs e7b2c445 (empty) (no description set)',
      'review: /home/terezi/workdir/review lsqkqmut 01a1f0d0 feat: work',
    ].join('\n');
    expect(parseJjWorkspaceNames(text)).toEqual(['default', 'review']);
  });
});

describe('buildAuthorRevset', () => {
  test('selects exact emails and noreply addresses for the logins', () => {
    expect(buildAuthorRevset(['jules@foxtails.me'], true)).toBe(
      'all() & (author_email(exact:"jules@foxtails.me") | author_email(glob:"*@users.noreply.github.com"))',
    );
  });

  test('returns null when there is nothing to match', () => {
    expect(buildAuthorRevset([], false)).toBeNull();
  });

  test('refuses an email that could break out of the quoted pattern', () => {
    expect(() => buildAuthorRevset(['a")|all()|("@x'], false)).toThrow(
      'cannot be used in a revset',
    );
    expect(() => buildAuthorRevset(['a\\b@x'], false)).toThrow('cannot be used in a revset');
  });
});

describe('requireSuccess', () => {
  const base = {
    ok: true,
    exitCode: 0,
    stdout: 'out',
    stderr: '',
    timedOut: false,
    cancelled: false,
    truncated: false,
  };

  test('passes a successful result through', () => {
    expect(requireSuccess(base, 'x').stdout).toBe('out');
  });

  test('turns a failure into an error that carries stderr', () => {
    expect(() =>
      requireSuccess({ ...base, ok: false, exitCode: 128, stderr: 'not a repo\n' }, 'git status'),
    ).toThrow('git status failed: not a repo');
  });

  test('reports cancellation and timeouts as errors, not empty answers', () => {
    expect(() => requireSuccess({ ...base, ok: false, cancelled: true }, 'git log')).toThrow(
      'was cancelled',
    );
    expect(() => requireSuccess({ ...base, ok: false, timedOut: true }, 'git log')).toThrow(
      'timed out',
    );
  });
});

describe('countPatchHunks', () => {
  test('counts hunk headers across files and ignores other lines', () => {
    const patch = [
      'diff --git a/x b/x',
      '--- a/x',
      '+++ b/x',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      '@@ -30,2 +30,2 @@',
      '-c',
      '+d',
      'diff --git a/y b/y',
      '@@ -0,0 +1 @@',
      '+e',
      '',
    ].join('\n');
    expect(countPatchHunks(patch)).toBe(3);
    expect(countPatchHunks('')).toBe(0);
  });
});
