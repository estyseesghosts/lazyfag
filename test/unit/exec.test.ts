/** The process gateway's allowlists, plus one real read. */
import { describe, expect, test } from 'bun:test';
import { ReadOnlyViolation, runGitRead, runJjRead } from '../../src/vcs/exec.ts';

const TARGET = { gitDir: '/tmp', worktreePath: null };

describe('runGitRead', () => {
  test('runs an allowlisted command', async () => {
    const result = await runGitRead(TARGET, ['version']);
    expect(result.ok).toBe(true);
    expect(result.stdout).toContain('git version');
  });

  const rejected: Array<{ name: string; argv: string[] }> = [
    { name: 'push', argv: ['push'] },
    { name: 'config set', argv: ['config', '--set', 'user.name', 'x'] },
    { name: 'worktree remove', argv: ['worktree', 'remove', '/tmp/x'] },
    { name: 'hash-object -w', argv: ['hash-object', '-w', 'file'] },
    { name: 'log --output', argv: ['log', '--output=/tmp/x'] },
    { name: 'symbolic-ref --delete', argv: ['symbolic-ref', '--delete', 'HEAD'] },
  ];
  for (const testCase of rejected) {
    test(`rejects ${testCase.name}`, async () => {
      let caught: unknown;
      try {
        await runGitRead(TARGET, testCase.argv);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ReadOnlyViolation);
    });
  }
});

describe('runJjRead', () => {
  const rejected: Array<{ name: string; argv: string[] }> = [
    { name: 'git push', argv: ['git', 'push'] },
    { name: 'bookmark set', argv: ['bookmark', 'set', 'main'] },
    { name: 'caller supplied -R', argv: ['log', '-R', '/tmp'] },
    { name: 'caller supplied --config', argv: ['log', '--config', 'ui.color=always'] },
    { name: 'workspace add', argv: ['workspace', 'add', '/tmp/w'] },
  ];
  for (const testCase of rejected) {
    test(`rejects ${testCase.name}`, async () => {
      let caught: unknown;
      try {
        await runJjRead('/tmp', testCase.argv);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ReadOnlyViolation);
    });
  }
});
