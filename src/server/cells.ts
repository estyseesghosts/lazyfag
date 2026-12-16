/** Dashboard cell text for every repository, assembled from the monitor's current figures. */
import {
  activityText,
  buildFoldersByRepo,
  buildText,
  type RepoCells,
  sizeText,
} from '../web/cells.ts';
import type { AppState } from './state.ts';

/** Cell text for every repository in the latest scan. Reads memory only, never waits for a job. */
export function allRepoCells(state: AppState, nowMs: number): RepoCells[] {
  const repos = state.monitor.repoList();
  const build = state.monitor.buildView();
  const byRepo = buildFoldersByRepo(repos, build.records);
  return repos.map((repo) => {
    const figures = state.monitor.figures(repo.id);
    return {
      repoId: repo.id,
      size: sizeText(figures.sizes),
      build: buildText(byRepo.get(repo.id) ?? [], build.computedAt !== null),
      activity: activityText(figures.activity, nowMs),
    };
  });
}
