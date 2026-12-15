import type { Ownership } from './ownership.ts';

/** How a repository directory was classified during discovery. */
export type RepoKind = 'normal' | 'worktree' | 'submodule' | 'bare';

/** Jujutsu metadata for a workspace backed by a git store. */
export interface JjInfo {
  /** Workspace root, the directory containing .jj. */
  readonly workspacePath: string;
  /** Shared .jj/repo directory. */
  readonly repoDir: string;
  /** Git directory backing the jj store. */
  readonly storeGitDir: string;
  /** True when .jj shares the workspace's own .git directory. */
  readonly colocated: boolean;
  /** True when this workspace owns the shared repo directory. */
  readonly isMainWorkspace: boolean;
}

/** One configured git remote of a repository. */
export interface RemoteInfo {
  readonly name: string;
  /** URL with any userinfo removed, safe to render and store. */
  readonly displayUrl: string;
  readonly host: string;
  /** Hosting owner (first path segment), when the URL has one. */
  readonly owner: string | null;
  /** Hosting repository name (second path segment), when present. */
  readonly repo: string | null;
}

/** One discovered repository workspace. */
export interface Repo {
  /** Stable id: worktree path (or bare git dir) relative to the scan root. */
  readonly id: string;
  readonly kind: RepoKind;
  /** Absolute worktree path, null for bare repositories. */
  readonly worktreePath: string | null;
  readonly gitDir: string;
  readonly commonDir: string;
  readonly isBare: boolean;
  readonly jj: JjInfo | null;
  readonly remotes: readonly RemoteInfo[];
  readonly ownership: Ownership;
}

/** A repository together with the repositories related to it. */
export interface RepoGroup {
  readonly root: Repo;
  readonly children: readonly Repo[];
}
