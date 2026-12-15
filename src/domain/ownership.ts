/** How a repository's ownership was judged. */
export type OwnershipVerdict = 'mine' | 'shared' | 'not-mine' | 'unknown';

/** Raw ownership evidence gathered from one repository. */
export interface OwnershipSignals {
  readonly remoteOwners: readonly string[];
  readonly mineCommits: number;
  readonly otherCommits: number;
  /** True when history was capped before every commit was examined. */
  readonly truncated: boolean;
}

/** Ownership verdict plus the evidence behind it. */
export interface Ownership {
  readonly verdict: OwnershipVerdict;
  readonly mineCommits: number;
  readonly otherCommits: number;
  readonly remoteOwners: readonly string[];
  readonly truncated: boolean;
  readonly reasons: readonly string[];
}

/** Ownership of a repository that has not been inspected yet. */
export function unknownOwnership(): Ownership {
  return {
    verdict: 'unknown',
    mineCommits: 0,
    otherCommits: 0,
    remoteOwners: [],
    truncated: false,
    reasons: ['ownership not inspected yet'],
  };
}
