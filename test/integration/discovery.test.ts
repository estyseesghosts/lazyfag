/** Discovery against real fixture repositories. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DiscoveryResult, discoverRepos } from '../../src/discovery/discover.ts';
import type { Repo } from '../../src/domain/repo.ts';
import { buildFixtures } from '../fixtures/build.ts';

function repoById(repos: readonly Repo[], id: string): Repo {
  const repo = repos.find((candidate) => candidate.id === id);
  if (repo === undefined) {
    throw new Error(`missing fixture repo: ${id}`);
  }
  return repo;
}

describe('discoverRepos', () => {
  let root: string;
  let result: DiscoveryResult;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-discovery-'));
    await buildFixtures(root);
    result = await discoverRepos({ root, maxDepth: 6 });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('finds every fixture repository', () => {
    expect(result.repos.map((repo) => repo.id)).toEqual([
      'alpha-git',
      'beta-jj',
      'delta-outer',
      'delta-outer/inner',
      'epsilon-linked',
      'epsilon-main',
      'gamma-colocated',
      'zeta-bare.git',
    ]);
  });

  test('classifies a plain git repo and parses its remote', () => {
    const alpha = repoById(result.repos, 'alpha-git');
    expect(alpha.kind).toBe('normal');
    expect(alpha.jj).toBeNull();
    expect(alpha.isBare).toBe(false);
    expect(alpha.remotes.at(0)?.owner).toBe('estyseesghosts');
    expect(alpha.remotes.at(0)?.repo).toBe('alpha');
    expect(alpha.remotes.at(0)?.displayUrl).toBe('https://github.com/estyseesghosts/alpha.git');
  });

  test('classifies a non-colocated jj repo', () => {
    const beta = repoById(result.repos, 'beta-jj');
    expect(beta.jj).not.toBeNull();
    expect(beta.jj?.colocated).toBe(false);
    expect(beta.jj?.isMainWorkspace).toBe(true);
    expect(beta.jj?.workspacePath).toBe(join(root, 'beta-jj'));
  });

  test('classifies a colocated jj repo', () => {
    const gamma = repoById(result.repos, 'gamma-colocated');
    expect(gamma.jj?.colocated).toBe(true);
    expect(gamma.gitDir).toBe(join(root, 'gamma-colocated', '.git'));
  });

  test('finds a nested repository', () => {
    const inner = repoById(result.repos, 'delta-outer/inner');
    expect(inner.worktreePath).toBe(join(root, 'delta-outer', 'inner'));
  });

  test('groups a linked worktree under its main repository', () => {
    const group = result.groups.find((candidate) => candidate.root.id === 'epsilon-main');
    expect(group).toBeDefined();
    expect(group?.children.map((child) => child.id)).toEqual(['epsilon-linked']);
    expect(group?.children.at(0)?.kind).toBe('worktree');
  });

  test('classifies a bare repository', () => {
    const bare = repoById(result.repos, 'zeta-bare.git');
    expect(bare.isBare).toBe(true);
    expect(bare.worktreePath).toBeNull();
  });

  test('does not treat a plain directory as a repository', () => {
    expect(result.repos.some((repo) => repo.id === 'eta-not-repo')).toBe(false);
  });
});
