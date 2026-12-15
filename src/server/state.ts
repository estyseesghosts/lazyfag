/** Mutable application state owned by the server process. */
import type { AppConfig } from '../config.ts';
import { discoverRepos } from '../discovery/discover.ts';
import type { Ownership } from '../domain/ownership.ts';
import type { Repo, RepoGroup } from '../domain/repo.ts';
import { loadOwnership } from '../ownership/rules.ts';
import { JsonCache } from '../storage/cache.ts';

/** Everything the request handler reads. */
export interface AppState {
  readonly config: AppConfig;
  readonly cache: JsonCache;
  readonly groups: readonly RepoGroup[];
  readonly repos: readonly Repo[];
  /** Non-fatal problems, including background failures. Mutable by design. */
  readonly warnings: string[];
  /** Latest known ownership per repo id, seeded with "unknown". */
  readonly ownership: Map<string, Ownership>;
}

/** Discovers repositories and prepares the state, without computing ownership. */
export async function createState(config: AppConfig): Promise<AppState> {
  const cache = new JsonCache(config.cacheDir);
  const discovery = await discoverRepos({ root: config.root, maxDepth: config.maxDepth });
  const ownership = new Map<string, Ownership>();
  for (const repo of discovery.repos) {
    ownership.set(repo.id, repo.ownership);
  }
  return {
    config,
    cache,
    groups: discovery.groups,
    repos: discovery.repos,
    warnings: [...discovery.warnings],
    ownership,
  };
}

/** Recomputes ownership for every repository. Process concurrency is capped by the exec gateway. */
export async function refreshOwnership(state: AppState): Promise<void> {
  await Promise.all(
    state.repos.map(async (repo) => {
      try {
        const ownership = await loadOwnership(repo, state.config.identity, state.cache);
        state.ownership.set(repo.id, ownership);
      } catch (error) {
        state.warnings.push(
          `ownership failed for ${repo.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),
  );
}

/** Ownership currently known for a repo, falling back to the unscanned value. */
export function currentOwnership(state: AppState, repo: Repo): Ownership {
  return state.ownership.get(repo.id) ?? repo.ownership;
}
