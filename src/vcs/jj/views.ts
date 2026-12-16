/**
 * Read-only views of a jj workspace: status, log, bookmarks and tags, the
 * operation log, evolog and diffs. Every command goes through the read
 * gateway with --ignore-working-copy, so a view never snapshots the repository.
 * Working-copy figures therefore reflect the last snapshot taken by jj itself.
 */
import { layoutGraph } from '../../domain/graph.ts';
import type {
  CommitDetail,
  DiffFile,
  DiffListEntry,
  EvologEntry,
  FileChange,
  LogEntry,
  LogPage,
  OperationEntry,
  RefEntry,
  StatusView,
} from '../../domain/views.ts';
import { type CommandOptions, requireSuccess, runJjRead } from '../exec.ts';
import { PATCH_LINE_LIMIT, STATUS_LIMIT } from '../git/views.ts';
import { parseJjSummary, parsePatch } from '../patch.ts';
import { isJjChangeId, isJjCommitId } from '../revision.ts';

/** Commit ids of the virtual root, which never appears in a log. */
const ROOT_COMMIT = /^0+$/;

/** Commits whose remote containment is checked for the "not pushed" marker. */
const UNPUSHED_LIMIT = 500;

const LOG_TEMPLATE = `${[
  'commit_id',
  'commit_id.short()',
  'change_id.short()',
  'parents.map(|p| p.commit_id()).join(" ")',
  'bookmarks.join(",")',
  'author.name()',
  'author.email()',
  'author.timestamp().format("%s")',
  'description.first_line()',
  'conflict',
].join(' ++ "\\x1f" ++ ')} ++ "\\x1e"`;

/** One commit as jj printed it, before graph layout. */
export interface RawJjCommit {
  readonly id: string;
  readonly shortId: string;
  readonly changeId: string;
  readonly parents: readonly string[];
  readonly bookmarks: readonly string[];
  readonly authorName: string;
  readonly authorEmail: string;
  readonly timeUnix: number;
  readonly subject: string;
  readonly conflict: boolean;
}

/** Parses the output of LOG_TEMPLATE. Records with the wrong field count are skipped. */
export function parseJjLogRecords(text: string): RawJjCommit[] {
  const commits: RawJjCommit[] = [];
  for (const record of text.split('\x1e')) {
    const fields = record.replace(/^\n+/, '').split('\x1f');
    if (fields.length !== 10) {
      continue;
    }
    const [
      id = '',
      shortId = '',
      changeId = '',
      parents = '',
      bookmarks = '',
      name = '',
      email = '',
      time = '',
      subject = '',
      conflict = '',
    ] = fields;
    if (ROOT_COMMIT.test(id)) {
      continue;
    }
    commits.push({
      id,
      shortId,
      changeId,
      parents:
        parents === '' ? [] : parents.split(' ').filter((parent) => !ROOT_COMMIT.test(parent)),
      bookmarks: bookmarks === '' ? [] : bookmarks.split(','),
      authorName: name,
      authorEmail: email,
      timeUnix: Number(time),
      subject,
      conflict: conflict === 'true',
    });
  }
  return commits;
}

/** Parses `jj bookmark list -a` lines made with the template in readJjRefs. */
export function parseJjBookmarks(text: string, currentId: string | null): RefEntry[] {
  const refs: RefEntry[] = [];
  for (const line of text.split('\n')) {
    const [name = '', remote = '', target = ''] = line.split('\x1f');
    if (name === '' || remote === 'git') {
      continue;
    }
    const isRemote = remote !== '';
    refs.push({
      kind: isRemote ? 'remote-bookmark' : 'bookmark',
      name: isRemote ? `${name}@${remote}` : name,
      target,
      ahead: null,
      behind: null,
      current: !isRemote && currentId !== null && target === currentId,
    });
  }
  return refs;
}

/** Parses `jj op log` records written with the template in readJjOperations. */
export function parseJjOperations(text: string): OperationEntry[] {
  const entries: OperationEntry[] = [];
  for (const record of text.split('\x1e')) {
    const fields = record.replace(/^\n+/, '').split('\x1f');
    if (fields.length !== 3) {
      continue;
    }
    const [id = '', time = '', description = ''] = fields;
    entries.push({ id, timeUnix: Number(time), description, current: entries.length === 0 });
  }
  return entries;
}

/** Shell-safe check for a path used inside a fileset string. */
function filesetFor(path: string): string {
  if (path.includes('"') || path.includes('\n')) {
    throw new Error(`path "${path}" cannot be used as a jj fileset`);
  }
  return `root-file:"${path}"`;
}

function requireRevision(revision: string): string {
  if (revision === '@') {
    return revision;
  }
  if (!isJjCommitId(revision) && !isJjChangeId(revision)) {
    throw new Error(`"${revision}" is not a jj revision`);
  }
  return revision;
}

async function currentCommitId(
  workspacePath: string,
  options: CommandOptions,
): Promise<string | null> {
  const result = await runJjRead(
    workspacePath,
    ['log', '-r', '@', '--no-graph', '-n', '1', '-T', 'commit_id'],
    options,
  );
  const id = result.stdout.trim();
  return result.ok && id !== '' ? id : null;
}

/** Reads the working-copy status: the change at @, and what differs from its parent. */
export async function readJjStatus(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<StatusView> {
  const head = requireSuccess(
    await runJjRead(
      workspacePath,
      [
        'log',
        '-r',
        '@',
        '--no-graph',
        '-n',
        '1',
        '-T',
        'change_id.short() ++ " " ++ bookmarks.join(",")',
      ],
      options,
    ),
    'jj log @',
  );
  const summary = requireSuccess(
    await runJjRead(workspacePath, ['diff', '--summary', '-r', '@'], options),
    'jj diff --summary',
  );
  const entries = parseJjSummary(summary.stdout);
  const changes: FileChange[] = entries.slice(0, STATUS_LIMIT).map((entry) => ({
    path: entry.path,
    oldPath: entry.oldPath,
    state: entry.state,
    staged: null,
  }));
  return {
    vcs: 'jj',
    head: head.stdout.trim(),
    detached: false,
    upstream: null,
    ahead: null,
    behind: null,
    changes,
    truncated: entries.length > STATUS_LIMIT,
  };
}

/** Reads one page of the log from the working copy's ancestors, newest first, with the graph. */
export async function readJjLog(
  workspacePath: string,
  page: {
    readonly offset: number;
    readonly limit: number;
    readonly isMine: (email: string) => boolean;
  },
  options: CommandOptions = {},
): Promise<LogPage> {
  const wanted = page.offset + page.limit + 1;
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      ['log', '-r', '::@', '--no-graph', '-n', String(wanted), '-T', LOG_TEMPLATE],
      options,
    ),
    'jj log',
  );
  const commits = parseJjLogRecords(result.stdout);
  const unpushed = await unpushedCommits(workspacePath, options);
  const rows = layoutGraph(commits.map((commit) => ({ id: commit.id, parents: commit.parents })));
  const entries: LogEntry[] = commits.map((commit, index) => ({
    id: commit.id,
    shortId: commit.shortId,
    changeId: commit.changeId,
    subject: commit.subject,
    authorName: commit.authorName,
    authorEmail: commit.authorEmail,
    mine: page.isMine(commit.authorEmail),
    timeUnix: commit.timeUnix,
    refs: [...commit.bookmarks],
    parents: [...commit.parents],
    unpushed: unpushed.has(commit.id),
    conflict: commit.conflict,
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
 * Commits in @'s ancestry that no remote bookmark contains. Empty when there are
 * no remote bookmarks, because then the marker would say nothing.
 */
async function unpushedCommits(
  workspacePath: string,
  options: CommandOptions,
): Promise<Set<string>> {
  const remote = await runJjRead(
    workspacePath,
    ['log', '-r', 'remote_bookmarks()', '--no-graph', '-n', '1', '-T', 'commit_id'],
    options,
  );
  if (!remote.ok || remote.stdout.trim() === '') {
    return new Set();
  }
  const result = await runJjRead(
    workspacePath,
    [
      'log',
      '-r',
      '::@ ~ ::remote_bookmarks()',
      '--no-graph',
      '-n',
      String(UNPUSHED_LIMIT),
      '-T',
      'commit_id ++ "\\n"',
    ],
    options,
  );
  return new Set(result.ok ? result.stdout.split('\n').filter((id) => id !== '') : []);
}

/** Lists bookmarks (local and remote) and tags. */
export async function readJjRefs(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<RefEntry[]> {
  const current = await currentCommitId(workspacePath, options);
  const bookmarks = requireSuccess(
    await runJjRead(
      workspacePath,
      [
        'bookmark',
        'list',
        '-a',
        '-T',
        'name ++ "\\x1f" ++ remote ++ "\\x1f" ++ if(normal_target, normal_target.commit_id(), "") ++ "\\n"',
      ],
      options,
    ),
    'jj bookmark list',
  );
  const tags = requireSuccess(
    await runJjRead(
      workspacePath,
      [
        'tag',
        'list',
        '-T',
        'name ++ "\\x1f" ++ if(normal_target, normal_target.commit_id(), "") ++ "\\n"',
      ],
      options,
    ),
    'jj tag list',
  );
  const tagRefs: RefEntry[] = [];
  for (const line of tags.stdout.split('\n')) {
    const [name = '', target = ''] = line.split('\x1f');
    if (name !== '') {
      tagRefs.push({ kind: 'tag', name, target, ahead: null, behind: null, current: false });
    }
  }
  return [...parseJjBookmarks(bookmarks.stdout, current), ...tagRefs];
}

/**
 * The full id of the operation the repository is on. The read does not snapshot the working copy,
 * so the id is the one the page can see; a jj write checks it after its own snapshot.
 */
export async function readJjHeadOperation(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<string | null> {
  const result = await runJjRead(
    workspacePath,
    ['op', 'log', '--no-graph', '-n', '1', '-T', 'id'],
    options,
  );
  const id = result.stdout.trim();
  return result.ok && /^[0-9a-f]{8,128}$/.test(id) ? id : null;
}

/** The message of one revision as jj stores it, without its trailing newlines. The revision is validated by the caller. */
export async function readJjDescription(
  workspacePath: string,
  revision: string,
  options: CommandOptions = {},
): Promise<string> {
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      ['log', '-r', revision, '--no-graph', '-n', '1', '-T', 'description'],
      options,
    ),
    `jj log ${revision}`,
  );
  return result.stdout.replace(/\n+$/, '');
}

/** The message of the working-copy change as jj stores it, without its trailing newlines. */
export function readJjWorkingDescription(
  workspacePath: string,
  options: CommandOptions = {},
): Promise<string> {
  return readJjDescription(workspacePath, '@', options);
}

/** Reads the operation log, newest first. */
export async function readJjOperations(
  workspacePath: string,
  limit: number,
  options: CommandOptions = {},
): Promise<OperationEntry[]> {
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      [
        'op',
        'log',
        '--no-graph',
        '-n',
        String(limit),
        '-T',
        'id.short() ++ "\\x1f" ++ time.end().format("%s") ++ "\\x1f" ++ description.first_line() ++ "\\x1e"',
      ],
      options,
    ),
    'jj op log',
  );
  return parseJjOperations(result.stdout);
}

/** Reads the earlier versions of one change, newest first. */
export async function readJjEvolog(
  workspacePath: string,
  changeId: string,
  limit: number,
  options: CommandOptions = {},
): Promise<EvologEntry[]> {
  if (!isJjChangeId(changeId)) {
    throw new Error(`"${changeId}" is not a jj change id`);
  }
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      [
        'evolog',
        '-r',
        changeId,
        '--no-graph',
        '-n',
        String(limit),
        '-T',
        'commit.commit_id() ++ "\\x1f" ++ operation.time().end().format("%s") ++ "\\x1f" ++ commit.description().first_line() ++ "\\x1f" ++ operation.id().short() ++ "\\x1f" ++ operation.description().first_line() ++ "\\x1e"',
      ],
      options,
    ),
    'jj evolog',
  );
  const entries: EvologEntry[] = [];
  for (const record of result.stdout.split('\x1e')) {
    const fields = record.replace(/^\n+/, '').split('\x1f');
    if (fields.length !== 5) {
      continue;
    }
    const [commitId = '', time = '', subject = '', operationId = '', operationDescription = ''] =
      fields;
    entries.push({
      commitId,
      timeUnix: Number(time),
      subject,
      operationId,
      // jj appends the id of the commit a describe or rewrite touched; the list shows the bare action.
      operationDescription: operationDescription.replace(/ [0-9a-f]{40}$/, ''),
    });
  }
  return entries;
}

/** Lists the files a jj revision changes. */
export async function readJjDiffList(
  workspacePath: string,
  revision: string,
  options: CommandOptions = {},
): Promise<DiffListEntry[]> {
  const result = requireSuccess(
    await runJjRead(workspacePath, ['diff', '--summary', '-r', requireRevision(revision)], options),
    'jj diff --summary',
  );
  return parseJjSummary(result.stdout);
}

/** Reads the patch of one file in a jj revision. */
export async function readJjFilePatch(
  workspacePath: string,
  revision: string,
  entry: DiffListEntry,
  options: CommandOptions = {},
): Promise<DiffFile | null> {
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      ['diff', '--git', '--color=never', '-r', requireRevision(revision), filesetFor(entry.path)],
      { ...options, maxOutputBytes: 2 * 1024 * 1024 },
    ),
    'jj diff --git',
  );
  const file = parsePatch(result.stdout, { maxLines: PATCH_LINE_LIMIT })[0];
  if (file === undefined) {
    return null;
  }
  return {
    ...file,
    state: file.state === 'modified' ? entry.state : file.state,
    truncated: file.truncated || result.truncated,
  };
}

/**
 * Lists the files that differ between two versions of a change: what the
 * second version changed relative to the first, once the first is rebased onto
 * the second's parents. Both revisions must already be validated.
 */
export async function readJjInterdiffList(
  workspacePath: string,
  from: string,
  to: string,
  options: CommandOptions = {},
): Promise<DiffListEntry[]> {
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      ['interdiff', '--from', requireRevision(from), '--to', requireRevision(to), '--summary'],
      options,
    ),
    'jj interdiff --summary',
  );
  return parseJjSummary(result.stdout);
}

/** One file's interdiff patch between two versions of a change. The revisions must already be validated. */
export async function readJjInterdiffFilePatch(
  workspacePath: string,
  from: string,
  to: string,
  entry: DiffListEntry,
  options: CommandOptions = {},
): Promise<DiffFile | null> {
  const result = requireSuccess(
    await runJjRead(
      workspacePath,
      [
        'interdiff',
        '--from',
        requireRevision(from),
        '--to',
        requireRevision(to),
        '--git',
        '--color=never',
        filesetFor(entry.path),
      ],
      { ...options, maxOutputBytes: 2 * 1024 * 1024 },
    ),
    'jj interdiff --git',
  );
  // jj interdiff ignores the fileset and can list other files first, so the file is chosen by path.
  const file = parsePatch(result.stdout, { maxLines: PATCH_LINE_LIMIT }).find(
    (item) => item.path === entry.path,
  );
  if (file === undefined) {
    return null;
  }
  return {
    ...file,
    state: file.state === 'modified' ? entry.state : file.state,
    truncated: file.truncated || result.truncated,
  };
}

/** Reads one jj commit's change id, full message and size. The revision must already be validated. */
export async function readJjCommitDetail(
  workspacePath: string,
  revision: string,
  options: CommandOptions = {},
): Promise<CommitDetail> {
  const info = requireSuccess(
    await runJjRead(
      workspacePath,
      [
        'log',
        '-r',
        requireRevision(revision),
        '--no-graph',
        '-n',
        '1',
        '-T',
        'parents.map(|p| p.commit_id()).join(" ") ++ "\\x1f" ++ change_id.short() ++ "\\x1f" ++ commit_id ++ "\\x1f" ++ description',
      ],
      options,
    ),
    'jj log',
  );
  const [parentText = '', changeId = '', id = '', ...messageParts] = info.stdout.split('\x1f');
  const diff = requireSuccess(
    await runJjRead(
      workspacePath,
      ['diff', '--git', '--color=never', '-r', requireRevision(revision)],
      { ...options, maxOutputBytes: 16 * 1024 * 1024 },
    ),
    'jj diff --git',
  );
  const files = parsePatch(diff.stdout, { maxLines: Number.MAX_SAFE_INTEGER });
  return {
    id,
    changeId,
    parents: parentText.split(' ').filter((parent) => parent !== '' && !ROOT_COMMIT.test(parent)),
    message: messageParts.join('\x1f').replace(/\s+$/, ''),
    files: files.length,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}
