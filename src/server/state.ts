/** Mutable application state owned by the server process. */
import type { AppConfig } from '../config.ts';
import { discoverRepos } from '../discovery/discover.ts';
import type { Ownership } from '../domain/ownership.ts';
import type { Repo } from '../domain/repo.ts';
import { Monitor } from '../monitoring/monitor.ts';
import { loadOwnership } from '../ownership/rules.ts';
import { JsonCache } from '../storage/cache.ts';
import { JournalStore } from '../storage/journal.ts';
import { WriteGateway } from '../writes/gateway.ts';

/** Everything the request handler reads. */
export interface AppState {
  readonly config: AppConfig;
  readonly cache: JsonCache;
  /** Repository snapshot, figures and build folders. Figures are read from memory, never computed on request. */
  readonly monitor: Monitor;
  /** Non-fatal problems, including background failures. Mutable by design. */
  readonly warnings: string[];
  /** Latest known ownership per repo id, seeded with "unknown". */
  readonly ownership: Map<string, Ownership>;
  /** The only path to a repository write. Routes call this and nothing else. */
  readonly gateway: WriteGateway;
  readonly journal: JournalStore;
  /** Per-process token every mutating request must echo in X-CSRF-Token. */
  readonly csrfToken: string;
}

/** Discovers repositories and prepares the state, without computing ownership or figures. */
export async function createState(config: AppConfig): Promise<AppState> {
  const cache = new JsonCache(config.cacheDir);
  const monitor = new Monitor({
    root: config.root,
    maxDepth: config.maxDepth,
    identity: config.identity,
    cache,
  });
  const discovery = await discoverRepos({ root: config.root, maxDepth: config.maxDepth });
  await monitor.load(discovery);
  const ownership = new Map<string, Ownership>();
  for (const repo of monitor.repoList()) {
    ownership.set(repo.id, repo.ownership);
  }
  const journal = new JournalStore(config.journalDir);
  return {
    config,
    cache,
    monitor,
    warnings: [...discovery.warnings],
    ownership,
    gateway: new WriteGateway({ journal }),
    journal,
    csrfToken: crypto.randomUUID(),
  };
}

/** Recomputes ownership for every repository. Process concurrency is capped by the exec gateway. */
export async function refreshOwnership(state: AppState): Promise<void> {
  await Promise.all(
    state.monitor.repoList().map(async (repo) => {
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
