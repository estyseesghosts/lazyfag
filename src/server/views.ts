/** Serialization of server state into API and page view models. */
import type { Repo } from '../domain/repo.ts';
import type { AppState } from './state.ts';
import { currentOwnership } from './state.ts';

/** One repository as exposed by the JSON API. */
export interface RepoApiView {
  readonly id: string;
  readonly kind: string;
  readonly worktreePath: string | null;
  readonly gitDir: string;
  readonly commonDir: string;
  readonly bare: boolean;
  readonly jj: {
    readonly workspacePath: string;
    readonly colocated: boolean;
    readonly mainWorkspace: boolean;
  } | null;
  readonly remotes: readonly {
    readonly name: string;
    readonly displayUrl: string;
    readonly host: string;
    readonly owner: string | null;
    readonly repo: string | null;
  }[];
  readonly ownership: ReturnType<typeof currentOwnership>;
}

/** Maps one repo and its current ownership into the API shape. */
export function toApiView(state: AppState, repo: Repo): RepoApiView {
  return {
    id: repo.id,
    kind: repo.kind,
    worktreePath: repo.worktreePath,
    gitDir: repo.gitDir,
    commonDir: repo.commonDir,
    bare: repo.isBare,
    jj:
      repo.jj === null
        ? null
        : {
            workspacePath: repo.jj.workspacePath,
            colocated: repo.jj.colocated,
            mainWorkspace: repo.jj.isMainWorkspace,
          },
    remotes: repo.remotes.map((remote) => ({
      name: remote.name,
      displayUrl: remote.displayUrl,
      host: remote.host,
      owner: remote.owner,
      repo: remote.repo,
    })),
    ownership: currentOwnership(state, repo),
  };
}

/** All repositories, grouped roots first with their children after them. */
export function allRepoViews(state: AppState): RepoApiView[] {
  const views: RepoApiView[] = [];
  for (const group of state.monitor.groupList()) {
    views.push(toApiView(state, group.root));
    for (const child of group.children) {
      views.push(toApiView(state, child));
    }
  }
  return views;
}
