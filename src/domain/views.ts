/** Read-only view models for a repository window: status, log, diff and refs. No IO. */

/** Version control system of a repository workspace. */
export type Vcs = 'git' | 'jj';

/** What happened to one path. */
export type ChangeState =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'typechange'
  | 'untracked'
  | 'conflicted';

/** One changed path. For git, a path can appear once staged and once unstaged. */
export interface FileChange {
  readonly path: string;
  readonly oldPath: string | null;
  readonly state: ChangeState;
  /** True for the index side, false for the working tree side, null where the VCS has no index. */
  readonly staged: boolean | null;
}

/** Working copy state of one workspace. */
export interface StatusView {
  readonly vcs: Vcs;
  /** Branch name for git, the working-copy change id short form for jj. */
  readonly head: string;
  readonly detached: boolean;
  readonly upstream: string | null;
  readonly ahead: number | null;
  readonly behind: number | null;
  readonly changes: readonly FileChange[];
  /** True when the change list was cut short at the display limit. */
  readonly truncated: boolean;
}

/** One line segment inside a log graph row, measured in lane columns. */
export interface GraphSegment {
  /** pass: top to bottom in the same lane. in: from the top of a lane into the commit. out: from the commit to a parent lane. */
  readonly kind: 'pass' | 'in' | 'out';
  readonly from: number;
  readonly to: number;
}

/** Where a commit sits in the graph, and the lines drawn beside it. */
export interface GraphRow {
  readonly column: number;
  readonly width: number;
  readonly segments: readonly GraphSegment[];
}

/** One commit in the log. */
export interface LogEntry {
  readonly id: string;
  readonly shortId: string;
  /** Stable change id for jj; null for git, which has none. */
  readonly changeId: string | null;
  readonly subject: string;
  readonly authorName: string;
  readonly authorEmail: string;
  /** True when the author email is one of the configured identities. */
  readonly mine: boolean;
  /** Author time in epoch seconds. */
  readonly timeUnix: number;
  readonly refs: readonly string[];
  readonly parents: readonly string[];
  /** True when no remote-tracking ref contains this commit. Always false when the repository has no remotes. */
  readonly unpushed: boolean;
  /** True when the commit's tree holds unresolved conflicts. Always false for git, which keeps no conflicts in commits. */
  readonly conflict: boolean;
  readonly graph: GraphRow;
}

/** One commit's message and size, shown in the log inspector. */
export interface CommitDetail {
  readonly id: string;
  /** Stable change id for jj; null for git, which has none. */
  readonly changeId: string | null;
  /** Parent commit ids, first parent first. Empty for a root commit. */
  readonly parents: readonly string[];
  /** The full message, subject first, without trailing whitespace. */
  readonly message: string;
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
}

/** One page of the log, newest first. */
export interface LogPage {
  readonly entries: readonly LogEntry[];
  readonly offset: number;
  readonly limit: number;
  readonly hasMore: boolean;
}

/** Kind of one line in a diff hunk. */
export type DiffLineKind = 'context' | 'add' | 'del' | 'note';

/** One line of a diff, with the line numbers it has on each side when it has them. */
export interface DiffLine {
  readonly kind: DiffLineKind;
  readonly oldNo: number | null;
  readonly newNo: number | null;
  readonly text: string;
}

/** A hunk with its header, as the VCS printed it. */
export interface DiffHunk {
  readonly header: string;
  readonly lines: readonly DiffLine[];
}

/** One file in a diff, with its patch. */
export interface DiffFile {
  readonly path: string;
  readonly oldPath: string | null;
  readonly state: ChangeState;
  readonly binary: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly hunks: readonly DiffHunk[];
  /** True when the patch was cut at the line or byte limit. */
  readonly truncated: boolean;
}

/** One entry of a diff's file list, before its patch is loaded. */
export interface DiffListEntry {
  readonly path: string;
  readonly oldPath: string | null;
  readonly state: ChangeState;
}

/** A branch, tag, bookmark or remote ref with its place relative to its upstream. */
export interface RefEntry {
  readonly kind: 'branch' | 'remote' | 'tag' | 'bookmark' | 'remote-bookmark';
  readonly name: string;
  readonly target: string;
  readonly ahead: number | null;
  readonly behind: number | null;
  /** True for the branch HEAD names, or the jj bookmark on the working copy. */
  readonly current: boolean;
}

/** One stash entry. Index 0 is the newest. The message is the stash subject as git prints it. */
export interface StashEntry {
  readonly index: number;
  readonly commit: string;
  readonly message: string;
}

/** One entry in jj's operation log, newest first. */
export interface OperationEntry {
  readonly id: string;
  readonly timeUnix: number;
  readonly description: string;
  /** True for the operation the working copy was last loaded at, the head of the log. */
  readonly current: boolean;
}

/**
 * One version of a jj change, newest first; the first entry is the current
 * version. The time and description come from the operation that wrote the
 * version, because a rewritten commit keeps its original author timestamp.
 */
export interface EvologEntry {
  readonly commitId: string;
  /** When the operation that wrote this version finished, in epoch seconds. */
  readonly timeUnix: number;
  readonly subject: string;
  readonly operationId: string;
  /** The operation's description, such as "snapshot working copy" or "describe commit". */
  readonly operationDescription: string;
}

/**
 * One earlier version shown in the Evolution list, with the version that
 * replaced it. The interdiff link runs from `version` to `newerCommitId`.
 */
export interface EvolutionStep {
  readonly version: EvologEntry;
  readonly newerCommitId: string;
}

/** Which side of the git index the staging view shows. */
export type StagingSide = 'unstaged' | 'staged';

/** One hunk of a staging patch, with the content id the write API takes back. */
export interface StagingHunk {
  readonly id: string;
  readonly header: string;
  /** Header and body lines exactly as git printed them, without the trailing newline. */
  readonly lines: readonly string[];
  readonly additions: number;
  readonly deletions: number;
}

/** The staging view: the changes on one side of the index, and the hunks of the selected file. */
export interface StagingView {
  readonly side: StagingSide;
  /** Changes on the chosen side only. */
  readonly changes: readonly FileChange[];
  readonly unstagedCount: number;
  readonly stagedCount: number;
  readonly selectedPath: string | null;
  readonly hunks: readonly StagingHunk[];
  /** True when git reported no text hunks for the selected file (binary, mode-only, or new and unstaged). */
  readonly binary: boolean;
}

/**
 * The commit composer: the message being written and how many files the commit would include.
 * The git modes are commit, amend and reword. The jj modes are describe (set the working copy's
 * message), commit (describe it and open an empty change above it) and new (open an empty change
 * above it with this message). A jj composer counts the working copy's paths and has no hunks.
 */
export interface ComposerView {
  readonly mode: 'commit' | 'amend' | 'reword' | 'describe' | 'new';
  readonly subject: string;
  readonly body: string;
  readonly stagedFiles: number;
  /** Hunks staged across all files, shown in the preview beside the message. */
  readonly stagedHunks: number;
  /** The jj revision the message is for: @, or a change id from the log inspector. Null for git. */
  readonly revision: string | null;
}
