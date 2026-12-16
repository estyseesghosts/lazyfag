/**
 * Loads the data for one repository window view. Every read goes through the
 * read-only VCS views; nothing here writes. A repository with jj metadata is
 * read through jj, and any other repository through git.
 */

import type { Repo } from '../domain/repo.ts';
import type { DiffView, RepoView, RepoWindowModel, ViewLoad } from '../domain/repoWindow.ts';
import type { DiffFile, DiffListEntry, EvologEntry } from '../domain/views.ts';

/** Commits shown per log page. */
const LOG_PAGE_SIZE = 100;

/** Changed files listed for one diff. Larger diffs are cut and say so. */
const DIFF_LIST_LIMIT = 2000;

/** Operations shown in the operation log. */
const OPERATION_LIMIT = 200;

import { isMineEmail } from '../ownership/rules.ts';
import {
  type GitDiffSource,
  readGitDiffList,
  readGitFilePatch,
  readGitLog,
  readGitRefs,
  readGitStatus,
} from '../vcs/git/views.ts';
import {
  readJjDiffList,
  readJjEvolog,
  readJjFilePatch,
  readJjLog,
  readJjOperations,
  readJjRefs,
  readJjStatus,
} from '../vcs/jj/views.ts';
import { isGitObjectId, isJjChangeId, isJjCommitId } from '../vcs/revision.ts';
import type { AppState } from './state.ts';

/** Query options a window view accepts. Unknown or invalid values fall back to defaults. */
export interface RepoWindowQuery {
  readonly page: number;
  readonly revision: string | null;
  readonly file: string | null;
}

/** Parses the window's query string. Values that do not look like ids or paths are dropped. */
export function parseRepoWindowQuery(url: URL): RepoWindowQuery {
  const page = Number(url.searchParams.get('page') ?? '1');
  const revision = url.searchParams.get('rev');
  const file = url.searchParams.get('file');
  return {
    page: Number.isInteger(page) && page >= 1 && page <= 100000 ? page : 1,
    revision: revision !== null && isRevisionText(revision) ? revision : null,
    file:
      file !== null && file.length > 0 && file.length <= 4096 && !file.includes('\0') ? file : null,
  };
}

function isRevisionText(value: string): boolean {
  return isGitObjectId(value) || isJjCommitId(value) || isJjChangeId(value) || value === '@';
}

async function attempt<T>(load: () => Promise<T>): Promise<ViewLoad<T>> {
  try {
    return { data: await load(), error: null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Reads the window's data for one view. Only the requested view is read, so a window opens fast. */
export async function loadRepoWindow(
  state: AppState,
  repo: Repo,
  view: RepoView,
  query: RepoWindowQuery,
): Promise<RepoWindowModel> {
  const signal = new AbortController().signal;
  const isMine = (email: string): boolean => isMineEmail(state.config.identity, email);
  const jj = repo.jj;
  const vcs: 'git' | 'jj' = jj === null ? 'git' : 'jj';
  const gitTarget = { gitDir: repo.gitDir, worktreePath: repo.worktreePath ?? repo.gitDir };
  const workspace = jj?.workspacePath ?? repo.worktreePath ?? repo.gitDir;
  const options = { signal };
  const empty = { data: null, error: null } as const;
  const wanted = (name: RepoView): boolean => view === name;
  const offset = (query.page - 1) * LOG_PAGE_SIZE;
  const logPageOptions = { offset, limit: LOG_PAGE_SIZE, isMine };

  const status = wanted('status')
    ? await attempt(() =>
        vcs === 'jj' ? readJjStatus(workspace, options) : readGitStatus(gitTarget, options),
      )
    : empty;
  const log = wanted('log')
    ? await attempt(() =>
        vcs === 'jj'
          ? readJjLog(workspace, logPageOptions, options)
          : readGitLog(gitTarget, logPageOptions, options),
      )
    : empty;
  const refs = wanted('refs')
    ? await attempt(() =>
        vcs === 'jj' ? readJjRefs(workspace, options) : readGitRefs(gitTarget, options),
      )
    : empty;
  const operations = wanted('operations')
    ? await attempt(() =>
        vcs === 'jj' ? readJjOperations(workspace, OPERATION_LIMIT, options) : Promise.resolve([]),
      )
    : empty;
  const diff = wanted('diff')
    ? await attempt(() => loadDiff(vcs, workspace, gitTarget, query, options))
    : empty;
  const figures = state.monitor.figures(repo.id);
  return {
    repo,
    vcs,
    view,
    status,
    log,
    logPage: query.page,
    diff,
    refs,
    worktrees: wanted('worktrees') ? (figures.worktrees ?? []) : [],
    operations,
  };
}

async function loadDiff(
  vcs: 'git' | 'jj',
  workspace: string,
  gitTarget: { gitDir: string; worktreePath: string },
  query: RepoWindowQuery,
  options: { signal: AbortSignal },
): Promise<DiffView> {
  const revision = query.revision ?? (vcs === 'jj' ? '@' : 'workdir');
  let files: DiffListEntry[];
  let selected: DiffFile | null = null;
  if (vcs === 'jj') {
    files = await readJjDiffList(workspace, revision, options);
  } else {
    const source: GitDiffSource =
      revision === 'workdir' ? { kind: 'workdir' } : { kind: 'commit', id: revision };
    files = await readGitDiffList(gitTarget, source, options);
  }
  const listTruncated = files.length > DIFF_LIST_LIMIT;
  const shown = files.slice(0, DIFF_LIST_LIMIT);
  const chosen = query.file === null ? undefined : shown.find((item) => item.path === query.file);
  if (chosen !== undefined) {
    selected =
      vcs === 'jj'
        ? await readJjFilePatch(workspace, revision, chosen, options)
        : await readGitFilePatch(
            gitTarget,
            revision === 'workdir' ? { kind: 'workdir' } : { kind: 'commit', id: revision },
            chosen,
            options,
          );
  }
  return {
    files: shown,
    listTruncated,
    selected,
    selectedPath: chosen?.path ?? null,
    revision,
  };
}

/** Reads the evolog of one change, for the JSON API. */
export async function loadEvolog(repo: Repo, changeId: string): Promise<EvologEntry[]> {
  if (repo.jj === null) {
    throw new Error('evolog needs a jj workspace');
  }
  return readJjEvolog(repo.jj.workspacePath, changeId, 100, {
    signal: new AbortController().signal,
  });
}
