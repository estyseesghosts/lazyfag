/** Ownership classification rules, independent of any repository. */
import { describe, expect, test } from 'bun:test';
import type { Identity } from '../../src/domain/identity.ts';
import type { OwnershipSignals, OwnershipVerdict } from '../../src/domain/ownership.ts';
import { classifyOwnership, isMineEmail } from '../../src/ownership/rules.ts';

const IDENTITY: Identity = {
  emails: ['jules@foxtails.me'],
  githubLogins: ['estyseesghosts'],
};

function signals(partial: Partial<OwnershipSignals>): OwnershipSignals {
  return { remoteOwners: [], mineCommits: 0, otherCommits: 0, truncated: false, ...partial };
}

describe('isMineEmail', () => {
  const cases: Array<{ name: string; email: string; expected: boolean }> = [
    { name: 'exact email', email: 'jules@foxtails.me', expected: true },
    { name: 'exact email, different case', email: 'Jules@FoxTails.me', expected: true },
    {
      name: 'github noreply with id',
      email: '12345+estyseesghosts@users.noreply.github.com',
      expected: true,
    },
    {
      name: 'github noreply without id',
      email: 'estyseesghosts@users.noreply.github.com',
      expected: true,
    },
    { name: 'someone else', email: 'someone@example.com', expected: false },
    { name: 'someone else noreply', email: '42+other@users.noreply.github.com', expected: false },
  ];
  for (const testCase of cases) {
    test(testCase.name, () => {
      expect(isMineEmail(IDENTITY, testCase.email)).toBe(testCase.expected);
    });
  }
});

describe('classifyOwnership', () => {
  const cases: Array<{ name: string; input: OwnershipSignals; expected: OwnershipVerdict }> = [
    {
      name: 'my remote is mine even with other contributors',
      input: signals({ remoteOwners: ['estyseesghosts'], mineCommits: 3, otherCommits: 2 }),
      expected: 'mine',
    },
    {
      name: 'someone else remote with my commits is shared',
      input: signals({ remoteOwners: ['other-org'], mineCommits: 2 }),
      expected: 'shared',
    },
    {
      name: 'local only with only my commits is mine',
      input: signals({ mineCommits: 2 }),
      expected: 'mine',
    },
    {
      name: 'local only with mixed commits is shared',
      input: signals({ mineCommits: 2, otherCommits: 1 }),
      expected: 'shared',
    },
    {
      name: 'someone else work is not mine',
      input: signals({ remoteOwners: ['other-org'], otherCommits: 4 }),
      expected: 'not-mine',
    },
    { name: 'nothing known is unknown', input: signals({}), expected: 'unknown' },
    {
      name: 'truncated with no positive signal is unknown',
      input: signals({ remoteOwners: ['other-org'], otherCommits: 10, truncated: true }),
      expected: 'unknown',
    },
    {
      name: 'truncated but my remote still wins',
      input: signals({ remoteOwners: ['estyseesghosts'], truncated: true }),
      expected: 'mine',
    },
  ];
  for (const testCase of cases) {
    test(testCase.name, () => {
      expect(classifyOwnership(IDENTITY, testCase.input).verdict).toBe(testCase.expected);
    });
  }

  test('reasons name the evidence', () => {
    const ownership = classifyOwnership(
      IDENTITY,
      signals({ remoteOwners: ['estyseesghosts'], mineCommits: 2, otherCommits: 1 }),
    );
    expect(ownership.reasons.join(' ')).toContain('matches your GitHub login');
    expect(ownership.reasons.join(' ')).toContain('2 commit(s) by you');
    expect(ownership.reasons.join(' ')).toContain('1 commit(s) by others');
  });
});
