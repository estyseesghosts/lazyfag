/** Types of the repository window: its views and the data each one shows. Pure data, shared by the server and the page. */
import type { WorktreeInfo } from './monitoring.ts';
import type { Repo } from './repo.ts';
import type {
  CommitDetail,
  ComposerView,
  DiffFile,
  DiffListEntry,
  EvolutionStep,
  LogPage,
  OperationEntry,
  RefEntry,
  StagingView,
  StashEntry,
  StatusView,
} from './views.ts';

/** The views of a repository window, in source-list order. */
export const REPO_VIEWS = [
  'status',
  'log',
  'diff',
  'refs',
  'worktrees',
  'operations',
  'commit',
] as const;

/** One of the repository window's views. */
export type RepoView = (typeof REPO_VIEWS)[number];

/** Views under the Write heading of the source list. Only these are writes, and only for writable repositories. */
export const WRITE_VIEWS: readonly RepoView[] = ['commit'];

/** A failed read is shown in the window, not thrown: the window stays usable. */
export interface ViewLoad<T> {
  readonly data: T | null;
  readonly error: string | null;
}

/** The diff view: the file list for a source, plus one selected file's patch. */
export interface DiffView {
  readonly files: DiffListEntry[];
  /** True when the diff changes more files than the list shows. */
  readonly listTruncated: boolean;
  readonly selected: DiffFile | null;
  readonly selectedPath: string | null;
  readonly revision: string;
  /**
   * The earlier version when this view shows an interdiff from it to
   * `revision`; null for an ordinary diff.
   */
  readonly interdiffFrom: string | null;
}

/** Everything a repository window shows for one view. */
export interface RepoWindowModel {
  readonly repo: Repo;
  readonly vcs: 'git' | 'jj';
  readonly view: RepoView;
  /** Why this repository takes no writes, or null when git writes are offered. */
  readonly writeRefusal: string | null;
  readonly status: ViewLoad<StatusView>;
  /** The index view of a writable git repository's status. Null when the window shows another view. */
  readonly staging: ViewLoad<StagingView> | null;
  /**
   * The jj operation the window was rendered at, read without snapshotting. A jj write sends it back,
   * and the gateway checks it. Null outside jj, and on views that take no jj write.
   */
  readonly operationId: string | null;
  readonly log: ViewLoad<LogPage>;
  readonly logPage: number;
  /** The commit the log inspector shows: the requested one, or the first on the page. Null outside the log view. */
  readonly selected: string | null;
  readonly commit: ViewLoad<CommitDetail> | null;
  /** The earlier versions of the selected jj change, newest first. Null outside jj or without a change. */
  readonly evolution: ViewLoad<EvolutionStep[]> | null;
  readonly diff: ViewLoad<DiffView>;
  readonly refs: ViewLoad<RefEntry[]>;
  /** The stash entries of a git repository, newest first. Empty data for jj, which has no stash. */
  readonly stashes: ViewLoad<StashEntry[]>;
  readonly worktrees: readonly WorktreeInfo[];
  readonly operations: ViewLoad<OperationEntry[]>;
  /** The jj operation the operation log has selected, for Restore. Null when none is selected or outside the operations view. */
  readonly selectedOperation: string | null;
  /** The commit composer, for the commit view of a writable git repository. */
  readonly composer: ViewLoad<ComposerView> | null;
}
