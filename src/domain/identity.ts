/** Who the tool treats as "me" when judging repository ownership. */
export interface Identity {
  /** Commit author or committer emails that count as mine, compared exactly. */
  readonly emails: readonly string[];
  /** GitHub logins whose repositories count as mine, compared case-insensitively. */
  readonly githubLogins: readonly string[];
}
