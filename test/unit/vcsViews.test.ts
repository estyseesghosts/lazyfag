/** Parsers for the git and jj view output, on hand-written samples of the exact formats. */
import { describe, expect, test } from 'bun:test';
import {
  parseGitLogRecords,
  parseGitRefs,
  parseGitStashes,
  parseGitStatus,
} from '../../src/vcs/git/views.ts';
import { parseJjBookmarks, parseJjLogRecords, parseJjOperations } from '../../src/vcs/jj/views.ts';
import { parseJjSummary, parseNameStatusZ, parsePatch } from '../../src/vcs/patch.ts';
import { isGitObjectId, isJjChangeId, isJjCommitId } from '../../src/vcs/revision.ts';

const LIMITS = { maxLines: 100 };

describe('git log records', () => {
  test('reads each commit with its parents, decorations and author', () => {
    const text = [
      '\n' +
        [
          'aaaa1111',
          'aaaa111',
          'bbbb2222 cccc3333',
          'HEAD -> main, origin/main',
          'Ada',
          'ada@example.com',
          '1797379527',
          'merge line',
        ].join('\x1f') +
        '\x1e',
      '\n' +
        ['bbbb2222', 'bbbb222', '', '', 'Ada', 'ada@example.com', '1797379000', 'root'].join(
          '\x1f',
        ) +
        '\x1e',
    ].join('');
    const commits = parseGitLogRecords(text);
    expect(commits.map((commit) => commit.id)).toEqual(['aaaa1111', 'bbbb2222']);
    expect(commits[0]?.parents).toEqual(['bbbb2222', 'cccc3333']);
    expect(commits[0]?.decorations).toEqual(['HEAD -> main', 'origin/main']);
    expect(commits[1]?.parents).toEqual([]);
    expect(commits[1]?.timeUnix).toBe(1797379000);
  });

  test('skips a record that does not have every field', () => {
    expect(parseGitLogRecords('\nonly\x1fthree\x1e')).toEqual([]);
  });
});

describe('git status', () => {
  test('reads the branch, the upstream and the ahead and behind counts', () => {
    const text = `${[
      '# branch.oid 0123',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 .M N... 100644 100644 100644 aaa bbb src/main.ts',
      '1 M. N... 100644 100644 100644 aaa bbb docs/a b.md',
      '? scratch.txt',
    ].join('\0')}\0`;
    const status = parseGitStatus(text);
    expect(status.head).toBe('main');
    expect(status.upstream).toBe('origin/main');
    expect(status.ahead).toBe(2);
    expect(status.behind).toBe(1);
    expect(status.detached).toBe(false);
    expect(status.changes).toEqual([
      { path: 'src/main.ts', oldPath: null, state: 'modified', staged: false },
      { path: 'docs/a b.md', oldPath: null, state: 'modified', staged: true },
      { path: 'scratch.txt', oldPath: null, state: 'untracked', staged: false },
    ]);
  });

  test('a staged and an unstaged change to one file are listed as two rows', () => {
    const text = `${['# branch.head main', '1 MM N... 100644 100644 100644 aaa bbb both.ts'].join('\0')}\0`;
    const status = parseGitStatus(text);
    expect(status.changes.map((change) => change.staged)).toEqual([true, false]);
  });

  test('a rename takes its old path from the following field', () => {
    const text = `${[
      '# branch.head main',
      '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts',
      'old name.ts',
    ].join('\0')}\0`;
    const status = parseGitStatus(text);
    expect(status.changes).toEqual([
      { path: 'new name.ts', oldPath: 'old name.ts', state: 'renamed', staged: true },
    ]);
  });

  test('a detached head and a conflict are named as such', () => {
    const text = `${[
      '# branch.head (detached)',
      'u UU N... 100644 100644 100644 100644 a b c conflicted.ts',
    ].join('\0')}\0`;
    const status = parseGitStatus(text);
    expect(status.detached).toBe(true);
    expect(status.changes).toEqual([
      { path: 'conflicted.ts', oldPath: null, state: 'conflicted', staged: false },
    ]);
  });
});

describe('git stashes', () => {
  test('reads each stash entry with its index, commit and subject, newest first', () => {
    const commit = 'a'.repeat(40);
    const other = 'b'.repeat(40);
    const text = [
      ['stash@{0}', commit, 'WIP on main: 1234567 second'].join('\x1f'),
      ['stash@{1}', other, 'On feature: keep this'].join('\x1f'),
      '',
    ].join('\n');
    expect(parseGitStashes(text)).toEqual([
      { index: 0, commit, message: 'WIP on main: 1234567 second' },
      { index: 1, commit: other, message: 'On feature: keep this' },
    ]);
  });

  test('drops lines that are not a stash ref with a commit id', () => {
    expect(parseGitStashes([`refs/heads/main\x1f${'c'.repeat(40)}\x1fx`, '\n'].join('\n'))).toEqual(
      [],
    );
    expect(parseGitStashes('stash@{0}\x1fnot-a-commit\x1fmsg')).toEqual([]);
  });
});

describe('git refs', () => {
  test('reads branches and tags, and the ahead and behind counts from the track text', () => {
    const text = [
      ['main', 'abc1234', '*', 'ahead 2, behind 1', 'refs/heads/main'].join('\t'),
      ['origin/main', 'abc1234', ' ', '', 'refs/remotes/origin/main'].join('\t'),
      ['v1.0', 'def5678', ' ', '', 'refs/tags/v1.0'].join('\t'),
      ['gone', 'fff0000', ' ', 'gone', 'refs/heads/gone'].join('\t'),
    ].join('\n');
    const refs = parseGitRefs(text);
    expect(refs.map((ref) => [ref.kind, ref.name])).toEqual([
      ['branch', 'main'],
      ['remote', 'origin/main'],
      ['tag', 'v1.0'],
      ['branch', 'gone'],
    ]);
    expect(refs[0]).toEqual({
      kind: 'branch',
      name: 'main',
      target: 'abc1234',
      ahead: 2,
      behind: 1,
      current: true,
    });
    expect(refs[3]?.ahead).toBeNull();
  });
});

describe('name-status listings', () => {
  test('reads NUL-separated status letters and both paths of a rename', () => {
    const text = ['M', 'src/a.ts', 'R100', 'old.ts', 'new.ts', 'A', 'b c.md', ''].join('\0');
    expect(parseNameStatusZ(text)).toEqual([
      { path: 'src/a.ts', oldPath: null, state: 'modified' },
      { path: 'new.ts', oldPath: 'old.ts', state: 'renamed' },
      { path: 'b c.md', oldPath: null, state: 'added' },
    ]);
  });

  test('reads the jj summary, including the brace form of a rename', () => {
    const text = 'M src/a.ts\nA new file.md\nD gone.ts\nR {old.ts => moved/new.ts}\n';
    expect(parseJjSummary(text)).toEqual([
      { path: 'src/a.ts', oldPath: null, state: 'modified' },
      { path: 'new file.md', oldPath: null, state: 'added' },
      { path: 'gone.ts', oldPath: null, state: 'deleted' },
      { path: 'moved/new.ts', oldPath: 'old.ts', state: 'renamed' },
    ]);
  });
});

describe('jj records', () => {
  test('drops the virtual root and reads the change id, bookmarks and parents', () => {
    const root = [
      '0'.repeat(40),
      '000000000000',
      'zzzzzzzzzzzz',
      '',
      '',
      '',
      '',
      '0',
      '',
      'false',
    ].join('\x1f');
    const head = [
      'abcdef0123456789abcdef0123456789abcdef01',
      'abcdef012345',
      'kkkkllllmmmm',
      '1111111111111111111111111111111111111111',
      'main,feature',
      'Ada',
      'ada@example.com',
      '1797379527',
      'the subject',
      'false',
    ].join('\x1f');
    const commits = parseJjLogRecords(`${head}\x1e${root}\x1e`);
    expect(commits.length).toBe(1);
    expect(commits[0]?.changeId).toBe('kkkkllllmmmm');
    expect(commits[0]?.bookmarks).toEqual(['main', 'feature']);
    expect(commits[0]?.parents).toEqual(['1111111111111111111111111111111111111111']);
  });

  test('reads the conflict flag from the last field of each record', () => {
    const record = (flag: string): string =>
      [
        'abcdef0123456789abcdef0123456789abcdef01',
        'abcdef012345',
        'kkkkllllmmmm',
        '',
        '',
        'Ada',
        'ada@example.com',
        '1797379527',
        'the subject',
        flag,
      ].join('\x1f');
    const commits = parseJjLogRecords(`${record('true')}\x1e${record('false')}\x1e`);
    expect(commits.map((commit) => commit.conflict)).toEqual([true, false]);
  });

  test('a record without the conflict field is skipped, not read as clean', () => {
    const short = [
      'abcdef0123456789abcdef0123456789abcdef01',
      'abcdef012345',
      'kkkkllllmmmm',
      '',
      '',
      'Ada',
      'ada@example.com',
      '1797379527',
      'the subject',
    ].join('\x1f');
    expect(parseJjLogRecords(`${short}\x1e`)).toEqual([]);
  });

  test('marks remote bookmarks and drops the git export remote', () => {
    const text = [
      ['main', '', 'aaaa'].join('\x1f'),
      ['main', 'origin', 'bbbb'].join('\x1f'),
      ['old', 'git', 'cccc'].join('\x1f'),
    ].join('\n');
    const refs = parseJjBookmarks(text, 'aaaa');
    expect(refs.map((ref) => [ref.kind, ref.name, ref.current])).toEqual([
      ['bookmark', 'main', true],
      ['remote-bookmark', 'main@origin', false],
    ]);
  });

  test('marks only the first operation as current', () => {
    const text =
      ['op1', '1797379527', 'snapshot working copy'].join('\x1f') +
      '\x1e' +
      ['op0', '1797379000', 'new empty commit'].join('\x1f') +
      '\x1e';
    const entries = parseJjOperations(text);
    expect(entries.map((entry) => entry.current)).toEqual([true, false]);
    expect(entries[0]?.description).toBe('snapshot working copy');
  });
});

describe('patch parsing', () => {
  const patch = [
    'diff --git a/src/a.ts b/src/a.ts',
    'index 111..222 100644',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,3 +1,3 @@ function f() {',
    ' keep',
    '-old line',
    '+new line',
    '\\ No newline at end of file',
    ' tail',
    'diff --git a/img.png b/img.png',
    'new file mode 100644',
    'Binary files /dev/null and b/img.png differ',
    'diff --git a/old.md b/new.md',
    'similarity index 90%',
    'rename from old.md',
    'rename to new.md',
    '',
  ].join('\n');

  test('numbers both sides of each line and counts additions and deletions', () => {
    const [file] = parsePatch(patch, LIMITS);
    expect(file?.path).toBe('src/a.ts');
    expect(file?.additions).toBe(1);
    expect(file?.deletions).toBe(1);
    const lines = file?.hunks[0]?.lines ?? [];
    expect(lines.map((line) => [line.kind, line.oldNo, line.newNo])).toEqual([
      ['context', 1, 1],
      ['del', 2, null],
      ['add', null, 2],
      ['note', null, null],
      ['context', 3, 3],
    ]);
  });

  test('recognises added, binary and renamed files', () => {
    const files = parsePatch(patch, LIMITS);
    expect(files.map((file) => [file.path, file.state, file.binary])).toEqual([
      ['src/a.ts', 'modified', false],
      ['img.png', 'added', true],
      ['new.md', 'renamed', false],
    ]);
    expect(files[2]?.oldPath).toBe('old.md');
  });

  test('cuts a file at the line limit and marks it truncated', () => {
    const [file] = parsePatch(patch, { maxLines: 2 });
    expect(file?.truncated).toBe(true);
    expect(file?.hunks[0]?.lines.length).toBe(2);
  });
});

describe('revision ids', () => {
  test('accepts hex object ids and change ids, and rejects anything that could be an option', () => {
    expect(isGitObjectId('abcd1234')).toBe(true);
    expect(isGitObjectId('--all')).toBe(false);
    expect(isGitObjectId('HEAD')).toBe(false);
    expect(isJjCommitId('0123456789abcdef')).toBe(true);
    expect(isJjCommitId('-n')).toBe(false);
    expect(isJjChangeId('kkkkllllmmmm')).toBe(true);
    expect(isJjChangeId('abcd')).toBe(false);
  });
});
