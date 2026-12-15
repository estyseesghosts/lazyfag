/** Author and committer emails of one commit, as reported by git or jj. */
export interface CommitEmailPair {
  readonly author: string;
  readonly committer: string;
}

/** Bounded scan of commit emails in a repository. */
export interface CommitEmailScan {
  readonly pairs: readonly CommitEmailPair[];
  /** True when the scan stopped at its cap before history ended. */
  readonly truncated: boolean;
}
