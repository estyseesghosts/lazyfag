/** Monitoring results: what the background jobs measure about repositories and build folders. */

/** Activity of one repository's workspace, measured without changing it. */
export interface RepoActivity {
  /** Author time of my most recent commit, in epoch seconds; null when none was found. */
  readonly lastMineCommitUnix: number | null;
  /** True when the author scan stopped at its limit, so an older commit may exist. */
  readonly lastMineScanTruncated: boolean;
  /** Changed, untracked or added entries in the working copy. */
  readonly changedEntries: number;
  /** Unresolved conflicts: unmerged paths in git, conflicted commits in jj. */
  readonly conflicts: number;
  /** Commits ahead of the upstream (git) or trunk (jj); null when not defined. */
  readonly ahead: number | null;
  /** Commits behind the upstream (git) or trunk (jj); null when not defined. */
  readonly behind: number | null;
  /** Git operation paused in this worktree (rebase, merge, ...), or "conflicts" for jj. */
  readonly operation: string | null;
}

/** Disk use of one repository. Sizes are sums of file lengths; hard links count per path. */
export interface RepoSizes {
  /** Working tree bytes, excluding the .git and .jj entries at its top level; null for bare repos. */
  readonly worktreeBytes: number | null;
  /** Files counted in the working tree. */
  readonly worktreeFiles: number;
  /**
   * Bytes in the git directory backing this workspace. Null when that directory
   * is not inside this workspace (a non-colocated jj store), so it is not counted twice.
   */
  readonly gitBytes: number | null;
  /**
   * Bytes in the .jj directory of a jj workspace, which includes the jj store
   * when this is the main workspace; null for plain git repos.
   */
  readonly jjBytes: number | null;
  /** Unreadable entries encountered while measuring; each makes its size a lower bound. */
  readonly errorCount: number;
  /** Symbolic links that were recorded but not followed. */
  readonly skippedLinkCount: number;
}

/** One worktree (git) or workspace (jj) of a repository. */
export interface WorktreeInfo {
  /** Branch name for git, workspace name for jj, or "(detached)". */
  readonly label: string;
  /** Absolute path when git reports one; null for jj workspaces, which discovery already locates. */
  readonly path: string | null;
  readonly locked: boolean;
  readonly prunable: boolean;
  /** True for the jj workspace the window reads from. Always false for git worktrees. */
  readonly current: boolean;
}

/** One build folder found under the scan root, with its size. */
export interface BuildFolderRecord {
  /** Absolute path of the build folder. */
  readonly path: string;
  readonly name: string;
  /** Human-readable kind, such as "Cargo (Rust)" or "Node dependencies". */
  readonly kind: string;
  readonly sizeBytes: number;
  readonly fileCount: number;
  /** Newest file mtime in epoch milliseconds; null when the folder holds no files. */
  readonly latestMtimeMs: number | null;
  readonly errorCount: number;
  readonly skippedLinkCount: number;
}

/** Everything the monitor knows about one repository right now. */
export interface RepoFigures {
  readonly repoId: string;
  readonly activity: RepoActivity | null;
  readonly sizes: RepoSizes | null;
  readonly worktrees: readonly WorktreeInfo[] | null;
  /** True when any figure is missing or was computed against an older state. */
  readonly stale: boolean;
  /** True while a job for this repository is queued or running. */
  readonly updating: boolean;
}
