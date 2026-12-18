/** Dashboard cell text for every repository, assembled from the monitor's current figures. */
import {
  activityText,
  buildFoldersByRepo,
  buildText,
  type RepoCells,
  sizeText,
  sortKeysFor,
} from '../web/cells.ts';
import type { AppState } from './state.ts';

/** Cell text for every repository in the latest scan. Reads memory only, never waits for a job. */
export function allRepoCells(state: AppState, nowMs: number): RepoCells[] {
  const repos = state.monitor.repoList();
  const build = state.monitor.buildView();
  const byRepo = buildFoldersByRepo(repos, build.records);
  return repos.map((repo) => {
    const figures = state.monitor.figures(repo.id);
    const folders = byRepo.get(repo.id) ?? [];
    const searched = build.computedAt !== null;
    return {
      repoId: repo.id,
      size: sizeText(figures.sizes),
      build: buildText(folders, searched),
      activity: activityText(figures.activity, nowMs),
      sort: sortKeysFor(
        repo,
        state.ownership.get(repo.id) ?? repo.ownership,
        figures.sizes,
        figures.activity,
        folders,
        searched,
      ),
    };
  });
}
