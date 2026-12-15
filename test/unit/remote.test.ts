/** Remote URL parsing and credential redaction. */
import { describe, expect, test } from 'bun:test';
import { parseRemoteUrl, redactUrl } from '../../src/vcs/remote.ts';

describe('parseRemoteUrl', () => {
  const cases: Array<{
    name: string;
    url: string;
    host: string;
    owner: string | null;
    repo: string | null;
  }> = [
    {
      name: 'https',
      url: 'https://github.com/estyseesghosts/tool.git',
      host: 'github.com',
      owner: 'estyseesghosts',
      repo: 'tool',
    },
    {
      name: 'scp style',
      url: 'git@github.com:estyseesghosts/tool.git',
      host: 'github.com',
      owner: 'estyseesghosts',
      repo: 'tool',
    },
    {
      name: 'ssh url',
      url: 'ssh://git@github.com/estyseesghosts/tool.git',
      host: 'github.com',
      owner: 'estyseesghosts',
      repo: 'tool',
    },
    {
      name: 'git url without .git',
      url: 'git://github.com/estyseesghosts/tool',
      host: 'github.com',
      owner: 'estyseesghosts',
      repo: 'tool',
    },
    {
      name: 'no owner',
      url: 'https://example.com/repo.git',
      host: 'example.com',
      owner: 'repo',
      repo: null,
    },
  ];
  for (const testCase of cases) {
    test(testCase.name, () => {
      const parsed = parseRemoteUrl(testCase.url);
      expect(parsed?.host).toBe(testCase.host);
      expect(parsed?.owner).toBe(testCase.owner);
      expect(parsed?.repo).toBe(testCase.repo);
    });
  }

  test('local paths are not remotes', () => {
    expect(parseRemoteUrl('/home/terezi/workdir/tool')).toBeNull();
    expect(parseRemoteUrl('../sibling')).toBeNull();
  });
});

describe('redactUrl', () => {
  test('removes https userinfo', () => {
    expect(redactUrl('https://token@github.com/owner/repo.git')).toBe(
      'https://github.com/owner/repo.git',
    );
  });

  test('removes scp userinfo', () => {
    expect(redactUrl('git@github.com:owner/repo.git')).toBe('github.com:owner/repo.git');
  });

  test('leaves clean urls alone', () => {
    expect(redactUrl('https://github.com/owner/repo.git')).toBe(
      'https://github.com/owner/repo.git',
    );
  });
});
