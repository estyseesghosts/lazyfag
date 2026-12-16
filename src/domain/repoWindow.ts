/** Types of the repository window: its views and the data each one shows. Pure data, shared by the server and the page. */
import type { WorktreeInfo } from './monitoring.ts';
import type { Repo } from './repo.ts';
import type {
  DiffFile,
  DiffListEntry,
  LogPage,
  OperationEntry,
  RefEntry,
  StatusView,
} from './views.ts';

/** The views of a repository window, in source-list order. */
export const REPO_VIEWS = ['status', 'log', 'diff', 'refs', 'worktrees', 'operations'] as const;

/** One of the repository window's views. */
export type RepoView = (typeof REPO_VIEWS)[number];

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
}

/** Everything a repository window shows for one view. */
export interface RepoWindowModel {
  readonly repo: Repo;
  readonly vcs: 'git' | 'jj';
  readonly view: RepoView;
  readonly status: ViewLoad<StatusView>;
  readonly log: ViewLoad<LogPage>;
  readonly logPage: number;
  readonly diff: ViewLoad<DiffView>;
  readonly refs: ViewLoad<RefEntry[]>;
  readonly worktrees: readonly WorktreeInfo[];
  readonly operations: ViewLoad<OperationEntry[]>;
}
