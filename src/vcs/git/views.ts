/**
 * Read-only views of a git workspace: status, log, refs and diffs. Every
 * command goes through the read gateway, and every id is validated before it
 * reaches an argument list.
 */
import { layoutGraph } from '../../domain/graph.ts';
import type {
  CommitDetail,
  DiffFile,
  DiffListEntry,
  FileChange,
  LogEntry,
  LogPage,
  RefEntry,
  StashEntry,
  StatusView,
} from '../../domain/views.ts';
import { type CommandOptions, type GitTarget, requireSuccess, runGitRead } from '../exec.ts';
import { parseNameStatusZ, parsePatch, stateFromLetter } from '../patch.ts';
import { isGitObjectId } from '../revision.ts';

/** Most changed paths listed in one status view. */
export const STATUS_LIMIT = 2000;

/** Most patch lines kept for one file. */
export const PATCH_LINE_LIMIT = 4000;

/** Field and record separators of the log format; they never occur in a subject line. */
const LOG_FORMAT = '--format=%H%x1f%h%x1f%P%x1f%D%x1f%an%x1f%ae%x1f%at%x1f%s%x1e';

/** Commits whose remote containment is checked for the "not pushed" marker. */
const UNPUSHED_LIMIT = 500;

/** One commit as git printed it, before graph layout. */
export interface RawGitCommit {
  readonly id: string;
  readonly shortId: string;
  readonly parents: readonly string[];
  readonly decorations: readonly string[];
  readonly authorName: string;
  readonly authorEmail: string;
  readonly timeUnix: number;
  readonly subject: string;
}

/** Parses the output of LOG_FORMAT. Records that do not have eight fields are skipped. */
export function parseGitLogRecords(text: string): RawGitCommit[] {
  const commits: RawGitCommit[] = [];
  for (const record of text.split('\x1e')) {
    const fields = record.replace(/^\n+/, '').split('\x1f');
    if (fields.length !== 8) {
      continue;
    }
    const [
      id = '',
      shortId = '',
      parents = '',
      decorations = '',
      name = '',
      email = '',
      time = '',
      subject = '',
    ] = fields;
    commits.push({
      id,
      shortId,
      parents: parents === '' ? [] : parents.split(' '),
      decorations: decorations === '' ? [] : decorations.split(', '),
      authorName: name,
      authorEmail: email,
      timeUnix: Number(time),
      subject,
    });
  }
  return commits;
}

/** Parses `git status --porcelain=v2 --branch -z` into a status view. */
export function parseGitStatus(text: string): Omit<StatusView, 'vcs'> {
  const fields = text.split('\0');
  let head = '';
  let upstream: string | null = null;
  let ahead: number | null = null;
  let behind: number | null = null;
  const changes: FileChange[] = [];
  let truncated = false;
  for (let index = 0; index < fields.length; index += 1) {
    const line = fields[index] ?? '';
    if (line.startsWith('# branch.head ')) {
      head = line.slice('# branch.head '.length);
    } else if (line.startsWith('# branch.upstream ')) {
      upstream = line.slice('# branch.upstream '.length);
    } else if (line.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
      ahead = Number(match?.[1] ?? 0);
      behind = Number(match?.[2] ?? 0);
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      // "1 XY sub mH mI mW hH hI path", or "2 XY sub mH mI mW hH hI score path" then the old path.
      const isRename = line.startsWith('2 ');
      const parts = line.split(' ');
      const status = parts[1] ?? '..';
      const path = parts.slice(isRename ? 9 : 8).join(' ');
      const oldPath = isRename ? (fields[index + 1] ?? null) : null;
      if (isRename) {
        index += 1;
      }
      if (changes.length >= STATUS_LIMIT) {
        truncated = true;
        continue;
      }
      pushSides(changes, status, path, oldPath);
    } else if (line.startsWith('u ')) {
      const path = line.split(' ').slice(10).join(' ');
      changes.push({ path, oldPath: null, state: 'conflicted', staged: false });
    } else if (line.startsWith('? ')) {
      changes.push({ path: line.slice(2), oldPath: null, state: 'untracked', staged: false });
    }
  }
  return {
    head,
    detached: head === '(detached)',
    upstream,
    ahead,
    behind,
    changes,
    truncated,
  };
}

function pushSides(
  changes: FileChange[],
  status: string,
  path: string,
  oldPath: string | null,
): void {
  const index = status.charAt(0);
  const worktree = status.charAt(1);
  if (index !== '.') {
    changes.push({ path, oldPath, state: stateFromLetter(index), staged: true });
  }
  if (worktree !== '.') {
    changes.push({ path, oldPath, state: stateFromLetter(worktree), staged: false });
  }
}

/** Parses `git for-each-ref` output made with tab separators: short name, id, HEAD marker, track text, full ref. */
export function parseGitRefs(text: string): RefEntry[] {
  const refs: RefEntry[] = [];
  for (const line of text.split('\n')) {
    const [name = '', target = '', current = '', track = '', fullRef = ''] = line.split('\t');
    if (fullRef === '' || name === '') {
      continue;
    }
    const kind = fullRef.startsWith('refs/heads/')
      ? 'branch'
      : fullRef.startsWith('refs/remotes/')
        ? 'remote'
        : fullRef.startsWith('refs/tags/')
          ? 'tag'
          : null;
    if (kind === null) {
      continue;
    }
    const ahead = /ahead (\d+)/.exec(track);
    const behind = /behind (\d+)/.exec(track);
    refs.push({
      kind,
      name,
      target,
      ahead: track === '' || track === 'gone' ? null : Number(ahead?.[1] ?? 0),
      behind: track === '' || track === 'gone' ? null : Number(behind?.[1] ?? 0),
      current: current === '*',
    });
  }
  return refs;
}

/** Stash entries as `git stash list` prints them: ref, commit and subject, one per line, newest first. */
export function parseGitStashes(text: string): StashEntry[] {
  const entries: StashEntry[] = [];
  for (const line of text.split('\n')) {
    const [ref = '', commit = '', message = ''] = line.split('\x1f');
    const match = /^stash@\{(\d+)\}$/.exec(ref);
    if (match === null || !isGitObjectId(commit)) {
      continue;
    }
    entries.push({ index: Number(match[1]), commit, message });
  }
  return entries;
}

/** Where a diff comes from: the working copy against HEAD, or one commit against its parent. */
export type GitDiffSource =
  { readonly kind: 'workdir' } | { readonly kind: 'commit'; readonly id: string };

function requireCommitId(id: string): string {
  if (!isGitObjectId(id)) {
    throw new Error(`"${id}" is not a git object id`);
  }
  return id;
}

/** Reads the status of a git workspace. */
export async function readGitStatus(
  target: GitTarget,
  options: CommandOptions = {},
): Promise<StatusView> {
  const result = requireSuccess(
    await runGitRead(
      target,
      ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal'],
      options,
    ),
    'git status',
  );
  return { vcs: 'git', ...parseGitStatus(result.stdout) };
}

/**
 * Reads one page of the log from HEAD, newest first. Commits are laid out from
 * the top, so the graph is correct across pages. A repository without commits
 * gives an empty page.
 */
export async function readGitLog(
  target: GitTarget,
  page: {
    readonly offset: number;
    readonly limit: number;
    readonly isMine: (email: string) => boolean;
  },
  options: CommandOptions = {},
): Promise<LogPage> {
  const wanted = page.offset + page.limit + 1;
  const result = await runGitRead(
    target,
    ['log', '--topo-order', `--max-count=${wanted}`, LOG_FORMAT, 'HEAD', '--'],
    options,
  );
  if (
    !result.ok &&
    /does not have any commits|unknown revision|bad default revision|ambiguous argument/.test(
      result.stderr,
    )
  ) {
    return { entries: [], offset: page.offset, limit: page.limit, hasMore: false };
  }
  requireSuccess(result, 'git log');
  const commits = parseGitLogRecords(result.stdout);
  const unpushed = await unpushedCommits(target, commits.length > 0, options);
  const rows = layoutGraph(commits.map((commit) => ({ id: commit.id, parents: commit.parents })));
  const entries: LogEntry[] = commits.map((commit, index) => ({
    id: commit.id,
    shortId: commit.shortId,
    changeId: null,
    subject: commit.subject,
    authorName: commit.authorName,
    authorEmail: commit.authorEmail,
    mine: page.isMine(commit.authorEmail),
    timeUnix: commit.timeUnix,
    refs: [...commit.decorations],
    parents: [...commit.parents],
    unpushed: unpushed.has(commit.id),
    conflict: false,
    graph: rows[index] ?? { column: 0, width: 1, segments: [] },
  }));
  return {
    entries: entries.slice(page.offset, page.offset + page.limit),
    offset: page.offset,
    limit: page.limit,
    hasMore: commits.length > page.offset + page.limit,
  };
}

/**
 * Ids of commits reachable from HEAD but from no remote-tracking ref. Empty
 * when the repository has no remote-tracking refs, because then every commit
 * would be "unpushed" and the marker would say nothing.
 */
async function unpushedCommits(
  target: GitTarget,
  hasCommits: boolean,
  options: CommandOptions,
): Promise<Set<string>> {
  if (!hasCommits) {
    return new Set();
  }
  const remotes = await runGitRead(
    target,
    ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes'],
    options,
  );
  if (!remotes.ok || remotes.stdout.trim() === '') {
    return new Set();
  }
  const result = await runGitRead(
    target,
    ['rev-list', `--max-count=${UNPUSHED_LIMIT}`, 'HEAD', '--not', '--remotes', '--'],
    options,
  );
  return new Set(result.ok ? result.stdout.split('\n').filter((id) => id !== '') : []);
}

/** Lists refs: branches, remote-tracking branches and tags, with their place against upstream. */
export async function readGitRefs(
  target: GitTarget,
  options: CommandOptions = {},
): Promise<RefEntry[]> {
  const format =
    '--format=%(refname:short)\t%(objectname:short)\t%(HEAD)\t%(upstream:track,nobracket)\t%(refname)';
  const result = requireSuccess(
    await runGitRead(
      target,
      ['for-each-ref', format, 'refs/heads', 'refs/remotes', 'refs/tags'],
      options,
    ),
    'git for-each-ref',
  );
  return parseGitRefs(result.stdout);
}

/** Reads the stash entries of a repository. Read-only: `git stash list` is the one stash form read mode allows. */
export async function readGitStashes(
  target: GitTarget,
  options: CommandOptions = {},
): Promise<StashEntry[]> {
  const result = requireSuccess(
    await runGitRead(target, ['stash', 'list', '--format=%gd%x1f%H%x1f%gs'], options),
    'git stash list',
  );
  return parseGitStashes(result.stdout);
}

/** Lists the files a diff touches, without their patches. */
export async function readGitDiffList(
  target: GitTarget,
  source: GitDiffSource,
  options: CommandOptions = {},
): Promise<DiffListEntry[]> {
  const args =
    source.kind === 'workdir'
      ? ['diff', 'HEAD', '--name-status', '-z', '-M', '--no-ext-diff', '--no-textconv', '--']
      : [
          'show',
          '--format=',
          '--name-status',
          '-z',
          '-M',
          '--no-ext-diff',
          '--no-textconv',
          requireCommitId(source.id),
          '--',
        ];
  const result = requireSuccess(await runGitRead(target, args, options), 'git diff list');
  return parseNameStatusZ(result.stdout);
}

/** Reads the patch of one file, with the parent's path too when the file was renamed. */
export async function readGitFilePatch(
  target: GitTarget,
  source: GitDiffSource,
  entry: DiffListEntry,
  options: CommandOptions = {},
): Promise<DiffFile | null> {
  const paths = [entry.oldPath, entry.path]
    .filter((path): path is string => path !== null)
    .map((path) => `:(literal)${path}`);
  const args =
    source.kind === 'workdir'
      ? ['diff', 'HEAD', '-M', '--no-ext-diff', '--no-textconv', '--no-color', '--', ...paths]
      : [
          'show',
          '--format=',
          '-M',
          '--no-ext-diff',
          '--no-textconv',
          '--no-color',
          requireCommitId(source.id),
          '--',
          ...paths,
        ];
  const result = requireSuccess(
    await runGitRead(target, args, { ...options, maxOutputBytes: 2 * 1024 * 1024 }),
    'git patch',
  );
  const files = parsePatch(result.stdout, { maxLines: PATCH_LINE_LIMIT });
  const file = files[0];
  if (file === undefined) {
    return null;
  }
  return {
    ...file,
    state: file.state === 'modified' ? entry.state : file.state,
    truncated: file.truncated || result.truncated,
  };
}

/** Files and line counts summed from `git diff-tree --numstat` output. Binary files count as files with no lines. */
export function parseGitNumstat(text: string): {
  files: number;
  additions: number;
  deletions: number;
} {
  let files = 0;
  let additions = 0;
  let deletions = 0;
  for (const line of text.split('\n')) {
    const fields = line.split('\t');
    if (line === '' || fields.length < 3) {
      continue;
    }
    const [added = '', removed = ''] = fields;
    files += 1;
    additions += Number(added) || 0;
    deletions += Number(removed) || 0;
  }
  return { files, additions, deletions };
}

/** Reads one commit's full message and its size. The commit id must already be validated. */
export async function readGitCommitDetail(
  target: GitTarget,
  id: string,
  options: CommandOptions = {},
): Promise<CommitDetail> {
  const message = requireSuccess(
    await runGitRead(target, ['show', '-s', '--format=%P%x1f%B', id], options),
    'git show',
  );
  const [parentText = '', ...messageParts] = message.stdout.split('\x1f');
  const stat = requireSuccess(
    await runGitRead(
      target,
      ['diff-tree', '--no-commit-id', '--numstat', '-r', '--root', id],
      options,
    ),
    'git diff-tree',
  );
  return {
    id,
    changeId: null,
    parents: parentText.split(' ').filter((parent) => parent !== ''),
    message: messageParts.join('\x1f').replace(/\s+$/, ''),
    ...parseGitNumstat(stat.stdout),
  };
}
