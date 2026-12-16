/**
 * Loads the data for one repository window view. Every read goes through the
 * read-only VCS views; nothing here writes. A repository with jj metadata is
 * read through jj, and any other repository through git.
 */

import type { Repo } from '../domain/repo.ts';
import type { DiffView, RepoView, RepoWindowModel, ViewLoad } from '../domain/repoWindow.ts';
import type {
  ComposerView,
  DiffFile,
  DiffListEntry,
  EvologEntry,
  EvolutionStep,
  FileChange,
  StagingHunk,
  StagingSide,
  StagingView,
  StatusView,
} from '../domain/views.ts';
import { writeRefusalReason } from '../domain/writable.ts';
import { isMineEmail } from '../ownership/rules.ts';
import { readHeadMessage, readRawFilePatch, readStagedHunkCount } from '../vcs/git/staging.ts';
import {
  type GitDiffSource,
  readGitCommitDetail,
  readGitDiffList,
  readGitFilePatch,
  readGitLog,
  readGitRefs,
  readGitStashes,
  readGitStatus,
} from '../vcs/git/views.ts';
import {
  readJjCommitDetail,
  readJjDescription,
  readJjDiffList,
  readJjEvolog,
  readJjFilePatch,
  readJjHeadOperation,
  readJjInterdiffFilePatch,
  readJjInterdiffList,
  readJjLog,
  readJjOperations,
  readJjRefs,
  readJjStatus,
} from '../vcs/jj/views.ts';
import { isGitObjectId, isJjChangeId, isJjCommitId } from '../vcs/revision.ts';
import type { AppState } from './state.ts';

/** Commits shown per log page. */
const LOG_PAGE_SIZE = 100;

/** Changed files listed for one diff. Larger diffs are cut and say so. */
const DIFF_LIST_LIMIT = 2000;

/** Operations shown in the operation log. */
const OPERATION_LIMIT = 200;

/** Versions of one jj change read for the inspector's Evolution list. */
const EVOLOG_LIMIT = 100;

/** The views that offer a jj write. Each one sends the operation it was rendered at, and the gateway checks it. */
const JJ_WRITING_VIEWS: readonly RepoView[] = [
  'status',
  'commit',
  'log',
  'refs',
  'worktrees',
  'operations',
];

/** Query options a window view accepts. Unknown or invalid values fall back to defaults. */
export interface RepoWindowQuery {
  readonly page: number;
  readonly revision: string | null;
  readonly file: string | null;
  /** The index side the staging view shows. */
  readonly side: StagingSide;
  /**
   * The composer mode. In git: a new commit, or amend or reword of HEAD. In jj: describe the working
   * copy, commit it, or open a new change with the message. Each repository kind uses its own modes.
   */
  readonly mode: ComposerView['mode'];
  /** The commit the log inspector shows. Null when the request names none. */
  readonly selected: string | null;
  /** The earlier version an interdiff starts from, with the revision as the later one. Null for an ordinary diff. */
  readonly from: string | null;
  /** The jj operation the operation log has selected. Null when the request names none. */
  readonly operation: string | null;
}

/** Parses the window's query string. Values that do not look like ids or paths are dropped. */
export function parseRepoWindowQuery(url: URL): RepoWindowQuery {
  const page = Number(url.searchParams.get('page') ?? '1');
  const revision = url.searchParams.get('rev');
  const file = url.searchParams.get('file');
  const side = url.searchParams.get('side');
  const mode = url.searchParams.get('mode');
  const commit = url.searchParams.get('commit');
  const from = url.searchParams.get('from');
  const operation = url.searchParams.get('op');
  return {
    operation: operation !== null && /^[0-9a-f]{8,128}$/.test(operation) ? operation : null,
    selected: commit !== null && (isGitObjectId(commit) || isJjCommitId(commit)) ? commit : null,
    from: from !== null && isJjCommitId(from) ? from : null,
    page: Number.isInteger(page) && page >= 1 && page <= 100000 ? page : 1,
    revision: revision !== null && isRevisionText(revision) ? revision : null,
    file:
      file !== null && file.length > 0 && file.length <= 4096 && !file.includes('\0') ? file : null,
    side: side === 'staged' ? 'staged' : 'unstaged',
    mode:
      mode === 'amend' || mode === 'reword' || mode === 'describe' || mode === 'new'
        ? mode
        : 'commit',
  };
}

/** The composer mode a git repository takes: jj's describe and new do not apply to git. */
function gitComposerMode(mode: ComposerView['mode']): 'commit' | 'amend' | 'reword' {
  return mode === 'amend' || mode === 'reword' ? mode : 'commit';
}

/** The composer mode a jj repository takes: amend and reword do not apply to jj. */
function jjComposerMode(mode: ComposerView['mode']): 'describe' | 'commit' | 'new' {
  return mode === 'describe' || mode === 'new' ? mode : 'commit';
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

/** The staging view of a git status: the chosen side's files and the selected file's hunks. */
async function loadStaging(
  status: StatusView,
  gitTarget: { gitDir: string; worktreePath: string },
  query: RepoWindowQuery,
  options: { signal: AbortSignal },
): Promise<StagingView> {
  const onSide = (side: StagingSide): FileChange[] =>
    status.changes.filter((change) => change.staged === (side === 'staged'));
  const changes = onSide(query.side);
  const selected =
    query.file === null ? undefined : changes.find((item) => item.path === query.file);
  let hunks: StagingHunk[] = [];
  let binary = false;
  if (selected !== undefined) {
    const patch = await readRawFilePatch(gitTarget, query.side, selected.path, options);
    binary = patch.binary;
    hunks = patch.hunks.map((hunk) => ({
      id: hunk.id,
      header: hunk.header,
      lines: hunk.text.replace(/\n$/, '').split('\n').slice(1),
      additions: hunk.additions,
      deletions: hunk.deletions,
    }));
  }
  return {
    side: query.side,
    changes,
    unstagedCount: onSide('unstaged').length,
    stagedCount: onSide('staged').length,
    selectedPath: selected?.path ?? null,
    hunks,
    binary,
  };
}

/** Splits a message into its subject line and the rest, which is the body. */
export function splitMessage(message: string): { subject: string; body: string } {
  const [subject = '', ...rest] = message.split('\n');
  return { subject, body: rest.join('\n').replace(/^\n+/, '') };
}

/**
 * The Evolution list of one jj change: its earlier versions, newest first, minus
 * the ones whose interdiff to their successor changes no file. Two stay always:
 * the newest earlier version, so the list starts at the last edit, and the
 * oldest, so a change with real edits never shows an empty list. Hidden
 * versions cost one interdiff each here and nothing in the browser.
 */
async function loadEvolutionSteps(
  workspace: string,
  changeId: string,
  options: { signal: AbortSignal },
): Promise<EvolutionStep[]> {
  const versions = await readJjEvolog(workspace, changeId, EVOLOG_LIMIT, options);
  const oldest = versions.length - 1;
  const steps: EvolutionStep[] = [];
  for (let index = 1; index <= oldest; index += 1) {
    const version = versions[index];
    const newer = versions[index - 1];
    if (version === undefined || newer === undefined) {
      continue;
    }
    const keep =
      index === 1 ||
      index === oldest ||
      (await readJjInterdiffList(workspace, version.commitId, newer.commitId, options)).length > 0;
    if (keep) {
      steps.push({ version, newerCommitId: newer.commitId });
    }
  }
  return steps;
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
  const writeRefusal = writeRefusalReason(repo);
  const gitTarget = { gitDir: repo.gitDir, worktreePath: repo.worktreePath ?? repo.gitDir };
  const workspace = jj?.workspacePath ?? repo.worktreePath ?? repo.gitDir;
  const options = { signal };
  const empty = { data: null, error: null } as const;
  const wanted = (name: RepoView): boolean => view === name;
  const offset = (query.page - 1) * LOG_PAGE_SIZE;
  const logPageOptions = { offset, limit: LOG_PAGE_SIZE, isMine };

  const status =
    wanted('status') || wanted('commit')
      ? await attempt(() =>
          vcs === 'jj' ? readJjStatus(workspace, options) : readGitStatus(gitTarget, options),
        )
      : empty;
  const staging =
    wanted('status') && vcs === 'git' && writeRefusal === null
      ? await attempt(async () => {
          if (status.data === null) {
            throw new Error(status.error ?? 'The status could not be read.');
          }
          return loadStaging(status.data, gitTarget, query, options);
        })
      : null;
  const composer =
    wanted('commit') && vcs === 'git' && writeRefusal === null
      ? await attempt(() =>
          loadComposer(gitTarget, gitComposerMode(query.mode), status.data, options),
        )
      : wanted('commit') && vcs === 'jj'
        ? await attempt(() =>
            loadJjComposer(
              workspace,
              jjComposerMode(query.mode),
              status.data,
              query.revision,
              options,
            ),
          )
        : null;
  // The operation a jj write is checked against: every view that offers a jj write reads it. Read without a snapshot.
  const operationId =
    jj !== null && JJ_WRITING_VIEWS.includes(view)
      ? await readJjHeadOperation(workspace, options)
      : null;
  const log = wanted('log')
    ? await attempt(() =>
        vcs === 'jj'
          ? readJjLog(workspace, logPageOptions, options)
          : readGitLog(gitTarget, logPageOptions, options),
      )
    : empty;
  // The inspector shows the requested commit, or the first one on the page, so a window never opens empty.
  const selected = wanted('log') ? (query.selected ?? log.data?.entries[0]?.id ?? null) : null;
  const commit =
    selected === null
      ? null
      : await attempt(() =>
          vcs === 'jj'
            ? readJjCommitDetail(workspace, selected, options)
            : readGitCommitDetail(gitTarget, selected, options),
        );
  // Refs are read for every view, because the source list shows the branches on each one.
  const refs = await attempt(() =>
    vcs === 'jj' ? readJjRefs(workspace, options) : readGitRefs(gitTarget, options),
  );
  // Stashes are listed for every git view, because the source list shows them on each one.
  const stashes = vcs === 'git' ? await attempt(() => readGitStashes(gitTarget, options)) : empty;
  const operations = wanted('operations')
    ? await attempt(() =>
        vcs === 'jj' ? readJjOperations(workspace, OPERATION_LIMIT, options) : Promise.resolve([]),
      )
    : empty;
  const diff = wanted('diff')
    ? await attempt(() => loadDiff(vcs, workspace, gitTarget, query, options))
    : empty;
  // The evolution is the jj change's earlier versions, for the inspector. Git has no evolog.
  const changeId = commit?.data?.changeId ?? null;
  const evolution =
    vcs === 'jj' && changeId !== null
      ? await attempt(() => loadEvolutionSteps(workspace, changeId, options))
      : null;
  const figures = state.monitor.figures(repo.id);
  return {
    repo,
    vcs,
    view,
    writeRefusal,
    status,
    staging,
    operationId,
    log,
    logPage: query.page,
    selected,
    commit,
    evolution,
    diff,
    refs,
    stashes,
    worktrees: wanted('worktrees') ? (figures.worktrees ?? []) : [],
    operations,
    selectedOperation: wanted('operations') ? query.operation : null,
    composer,
  };
}

/** The composer's starting message: empty for a new commit, HEAD's message for amend and reword. */
async function loadComposer(
  gitTarget: { gitDir: string; worktreePath: string },
  mode: ComposerView['mode'],
  status: StatusView | null,
  options: { signal: AbortSignal },
): Promise<ComposerView> {
  const stagedFiles = (status?.changes ?? []).filter((change) => change.staged === true).length;
  const stagedHunks = await readStagedHunkCount(gitTarget, options);
  if (mode === 'commit') {
    return { mode, subject: '', body: '', stagedFiles, stagedHunks, revision: null };
  }
  const message = await readHeadMessage(gitTarget, options);
  if (message === null) {
    throw new Error('There is no commit at HEAD to edit.');
  }
  return { mode, ...splitMessage(message), stagedFiles, stagedHunks, revision: null };
}

/**
 * The jj composer's starting message. Describe starts from the message of the revision it names (the
 * working copy when none is named, or a change id from the log inspector); commit always describes the
 * working copy; new starts empty. A jj composer counts the working copy's paths, since jj has no index.
 */
async function loadJjComposer(
  workspace: string,
  mode: 'describe' | 'commit' | 'new',
  status: StatusView | null,
  revision: string | null,
  options: { signal: AbortSignal },
): Promise<ComposerView> {
  const files = status?.changes.length ?? 0;
  const target = mode === 'commit' ? '@' : (revision ?? '@');
  if (mode === 'new') {
    return { mode, subject: '', body: '', stagedFiles: files, stagedHunks: 0, revision: target };
  }
  const message = await readJjDescription(workspace, target, options);
  return { mode, ...splitMessage(message), stagedFiles: files, stagedHunks: 0, revision: target };
}

async function loadDiff(
  vcs: 'git' | 'jj',
  workspace: string,
  gitTarget: { gitDir: string; worktreePath: string },
  query: RepoWindowQuery,
  options: { signal: AbortSignal },
): Promise<DiffView> {
  const revision = query.revision ?? (vcs === 'jj' ? '@' : 'workdir');
  // An interdiff compares two versions of a jj change, so it needs a revision to compare against.
  const interdiffFrom = vcs === 'jj' ? query.from : null;
  if (interdiffFrom !== null && query.revision === null) {
    throw new Error('An interdiff needs the later version as its revision.');
  }
  let files: DiffListEntry[];
  let selected: DiffFile | null = null;
  if (interdiffFrom !== null) {
    files = await readJjInterdiffList(workspace, interdiffFrom, revision, options);
  } else if (vcs === 'jj') {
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
      interdiffFrom !== null
        ? await readJjInterdiffFilePatch(workspace, interdiffFrom, revision, chosen, options)
        : vcs === 'jj'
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
    interdiffFrom,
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
