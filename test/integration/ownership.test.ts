/** Ownership computed from real fixture repositories. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverRepos } from '../../src/discovery/discover.ts';
import type { Identity } from '../../src/domain/identity.ts';
import type { Ownership } from '../../src/domain/ownership.ts';
import type { Repo } from '../../src/domain/repo.ts';
import { loadOwnership } from '../../src/ownership/rules.ts';
import { buildFixtures } from '../fixtures/build.ts';

const IDENTITY: Identity = { emails: ['jules@foxtails.me'], githubLogins: ['estyseesghosts'] };

function repoById(repos: readonly Repo[], id: string): Repo {
  const repo = repos.find((candidate) => candidate.id === id);
  if (repo === undefined) {
    throw new Error(`missing fixture repo: ${id}`);
  }
  return repo;
}

describe('loadOwnership', () => {
  let root: string;
  let repos: readonly Repo[];
  const results = new Map<string, Ownership>();

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-ownership-'));
    await buildFixtures(root);
    const discovery = await discoverRepos({ root, maxDepth: 6 });
    repos = discovery.repos;
    for (const repo of repos) {
      results.set(repo.id, await loadOwnership(repo, IDENTITY, null));
    }
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('my remote with mixed authors is mine', () => {
    const ownership = results.get('alpha-git');
    expect(ownership?.verdict).toBe('mine');
    expect(ownership?.mineCommits).toBe(2);
    expect(ownership?.otherCommits).toBe(1);
    expect(ownership?.remoteOwners).toEqual(['estyseesghosts']);
  });

  test('someone else remote with my commits is shared', () => {
    const ownership = results.get('beta-jj');
    expect(ownership?.verdict).toBe('shared');
    expect(ownership?.mineCommits).toBe(2);
    expect(ownership?.otherCommits).toBe(0);
    expect(ownership?.remoteOwners).toEqual(['other-org']);
  });

  test('colocated jj repo with only my commits is mine', () => {
    const ownership = results.get('gamma-colocated');
    expect(ownership?.verdict).toBe('mine');
    expect(ownership?.mineCommits).toBe(1);
  });

  test('bare repo with no commits is unknown', () => {
    expect(results.get('zeta-bare.git')?.verdict).toBe('unknown');
  });

  test('ownership is the same for a worktree and its main repo', () => {
    expect(results.get('epsilon-linked')?.verdict).toBe(results.get('epsilon-main')?.verdict);
  });

  test('a repo is still discoverable by id after ownership', () => {
    expect(repoById(repos, 'alpha-git').id).toBe('alpha-git');
  });
});
