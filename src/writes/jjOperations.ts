/**
 * jj write operations: the argv each validated descriptor runs, the preview a
 * sheet shows, and the conflict read after every rewrite. Only the jj gateway
 * calls into this module, and every command goes through the allowlisted
 * runJjWrite in src/vcs/exec.ts. Commands never open an editor: every message
 * is passed with -m, and a split is always path-based.
 */
import { type CommandResult, requireSuccess, runJjRead, runJjWrite } from '../vcs/exec.ts';
import { isJjDestructive, type JjOperationDescriptor, type RebaseMode } from './jjDescriptors.ts';
import type { OperationPreview } from './operations.ts';

/** Raised when a jj operation is refused before anything changes. */
export class JjRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JjRefused';
  }
}

/** The runner jj operations use: writes snapshot and change the repository, reads do not. */
export interface JjRunner {
  /** Absolute path of the jj workspace the commands run in. */
  readonly workspacePath: string;
  /** Runs one allowlisted jj write and returns stdout. Throws CommandFailure on a non-zero exit. */
  write(args: readonly string[]): Promise<string>;
  /** Runs one read-only jj command against the workspace, without snapshotting. */
  read(args: readonly string[]): Promise<CommandResult>;
}

/** Builds a runner for one jj workspace. */
export function jjRunnerFor(workspacePath: string): JjRunner {
  return {
    workspacePath,
    async write(args) {
      const result = await runJjWrite(workspacePath, args);
      return requireSuccess(result, `jj ${args[0] ?? ''}`).stdout;
    },
    read(args) {
      return runJjRead(workspacePath, args);
    },
  };
}

/** The jj commands an operation runs, as argv without the global options. */
export function jjCommandsFor(descriptor: JjOperationDescriptor): (readonly string[])[] {
  switch (descriptor.kind) {
    case 'jj-describe':
      return [['describe', '-r', descriptor.revision, '-m', descriptor.message]];
    case 'jj-new':
      return [['new', descriptor.revision, '-m', descriptor.message]];
    case 'jj-commit':
      return [['commit', '-m', descriptor.message, ...(descriptor.paths ?? [])]];
    case 'jj-squash': {
      // -u keeps the destination's message, so jj never opens an editor to combine two messages.
      const base = ['squash', '--from', descriptor.from, '--into', descriptor.into, '-u'];
      return [descriptor.paths === null ? base : [...base, ...descriptor.paths]];
    }
    case 'jj-split':
      return [['split', '-r', descriptor.revision, '-m', descriptor.message, ...descriptor.paths]];
    case 'jj-restore':
      return [['restore', '--from', descriptor.from, ...descriptor.paths]];
    case 'jj-abandon':
      return [['abandon', '--retain-bookmarks', descriptor.revision]];
    case 'jj-duplicate':
      return [['duplicate', descriptor.revision]];
    case 'jj-rebase':
      return [rebaseArgs(descriptor)];
    case 'jj-bookmark-create':
      return [['bookmark', 'create', descriptor.name, '-r', descriptor.revision]];
    case 'jj-bookmark-set':
      return [['bookmark', 'set', descriptor.name, '-r', descriptor.revision]];
    case 'jj-bookmark-delete':
      return [['bookmark', 'delete', descriptor.name]];
    case 'jj-workspace-add':
      return [['workspace', 'add', descriptor.path, '--name', descriptor.name]];
    case 'jj-workspace-forget':
      return [['workspace', 'forget', descriptor.name]];
    case 'jj-op-restore':
      return [['op', 'restore', descriptor.operation]];
  }
}

const SELECTOR_FLAG: Readonly<Record<RebaseMode, string>> = {
  revision: '-r',
  source: '-s',
  branch: '-b',
};

function rebaseArgs(descriptor: Extract<JjOperationDescriptor, { kind: 'jj-rebase' }>): string[] {
  const args = ['rebase', SELECTOR_FLAG[descriptor.mode], descriptor.revision];
  if (descriptor.onto !== null) {
    args.push('-o', descriptor.onto);
  }
  if (descriptor.after !== null) {
    args.push('-A', descriptor.after);
  }
  if (descriptor.before !== null) {
    args.push('-B', descriptor.before);
  }
  return args;
}

/** Reads the operation id the repository is on now. The caller snapshots first, so this is the state after any pending edits. */
export async function currentOperation(runner: JjRunner): Promise<string> {
  const result = requireSuccess(
    await runner.read(['op', 'log', '--no-graph', '-n', '1', '-T', 'id']),
    'jj op log',
  );
  const id = result.stdout.trim();
  if (!/^[0-9a-f]{8,128}$/.test(id)) {
    throw new JjRefused('jj did not report the current operation.');
  }
  return id;
}

/** Makes jj record any edits to files as an operation, so the operation id reflects them. */
export async function snapshot(runner: JjRunner): Promise<void> {
  await runner.write(['status']);
}

/**
 * True when `current` is a working-copy snapshot made directly on `expected`, and nothing else. A page
 * is rendered without snapshotting, so edits saved after it was read make jj record one snapshot
 * operation on top of the page's operation. Such a snapshot changes only the working copy's contents,
 * which the operation log records as its own step, so a write may run on it. Any other operation in
 * between is a real change, and the write is refused.
 */
export async function isSnapshotOn(
  runner: JjRunner,
  current: string,
  expected: string,
): Promise<boolean> {
  const result = await runner.read([
    'op',
    'log',
    '--no-graph',
    '-n',
    '1',
    '-T',
    'id ++ "\\x1f" ++ description.first_line() ++ "\\x1f" ++ parents.map(|p| p.id()).join(" ")',
  ]);
  if (!result.ok) {
    return false;
  }
  const [id = '', description = '', parents = ''] = result.stdout.trim().split('\x1f');
  return id === current && description === 'snapshot working copy' && parents === expected;
}

/** The change ids that currently have conflicts, newest first, capped at 50. */
export async function conflictedChanges(runner: JjRunner): Promise<string[]> {
  const result = await runner.read([
    'log',
    '-r',
    'conflicts()',
    '-n',
    '50',
    '--no-graph',
    '-T',
    'change_id.short() ++ "\\n"',
  ]);
  if (!result.ok) {
    return [];
  }
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** Conflicts that exist now and did not exist before. Only these are surfaced after a rewrite. */
export function newConflicts(before: readonly string[], after: readonly string[]): string[] {
  const known = new Set(before);
  return after.filter((changeId) => !known.has(changeId));
}

/** Runs the commands of one operation in order. A failure stops the rest and throws. */
export async function applyJjOperation(
  runner: JjRunner,
  descriptor: JjOperationDescriptor,
): Promise<void> {
  for (const args of jjCommandsFor(descriptor)) {
    await runner.write(args);
  }
}

/**
 * The revset of every change a rebase rewrites: the changes it moves, the descendants jj reparents, and
 * the change an `-A` or `-B` destination sits beside. A rebase with `-r` or `-s` rewrites every
 * descendant of the moved change, because each one gets a new parent. The safety suite checks this set
 * against the commit ids that actually change.
 */
export function rebaseRewriteRevset(
  descriptor: Extract<JjOperationDescriptor, { kind: 'jj-rebase' }>,
): string {
  const destinations = [
    descriptor.onto,
    descriptor.after,
    descriptor.before === null ? null : `parents(${descriptor.before})`,
  ].filter((item): item is string => item !== null);
  const moved =
    descriptor.mode === 'branch'
      ? `descendants(roots((::${descriptor.revision}) ~ ::(${destinations.join(' | ')})))`
      : `descendants(${descriptor.revision})`;
  const extra = [
    ...(descriptor.after === null ? [] : [`children(${descriptor.after})`]),
    ...(descriptor.before === null ? [] : [descriptor.before]),
  ];
  return [moved, ...extra].join(' | ');
}

/**
 * The changes an operation rewrites, one line each, as jj lists them: a rebase's rewrite set, and an
 * abandon's descendants, which jj reparents. Every other operation returns an empty list. A read: nothing changes.
 */
export async function rewrittenChanges(
  runner: JjRunner,
  descriptor: JjOperationDescriptor,
): Promise<string[]> {
  const revset = rewriteRevsetOf(descriptor);
  if (revset === null) {
    return [];
  }
  const result = await runner.read([
    'log',
    '-r',
    revset,
    '--no-graph',
    '-n',
    '200',
    '-T',
    'change_id.short() ++ " " ++ description.first_line() ++ "\\n"',
  ]);
  if (!result.ok) {
    return [];
  }
  return result.stdout
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
}

/** The revset of the changes an operation rewrites, or null when it rewrites none beyond what it names. */
function rewriteRevsetOf(descriptor: JjOperationDescriptor): string | null {
  switch (descriptor.kind) {
    case 'jj-rebase':
      return rebaseRewriteRevset(descriptor);
    case 'jj-abandon':
      return `descendants(${descriptor.revision}) ~ ${descriptor.revision}`;
    default:
      return null;
  }
}

/**
 * Reads what the operation would change, without changing anything. A rebase and an abandon list the
 * changes they rewrite, which the caller reads with rewrittenChanges; other operations list what their
 * descriptor names.
 */
export function previewJjOperation(
  descriptor: JjOperationDescriptor,
  rewritten: readonly string[] = [],
): OperationPreview {
  const destructive = isJjDestructive(descriptor);
  const commands = jjCommandsFor(descriptor).map((args) => ['jj', ...args].join(' '));
  const listsRewrites = rewriteRevsetOf(descriptor) !== null;
  return {
    title: previewTitle(descriptor),
    destructive,
    commands,
    affected: listsRewrites ? rewritten : affectedLines(descriptor),
    reversibility:
      'Undo returns the repository to the operation before this one, if nothing has changed since.',
  };
}

function previewTitle(descriptor: JjOperationDescriptor): string {
  switch (descriptor.kind) {
    case 'jj-describe':
      return `Describe ${descriptor.revision}`;
    case 'jj-new':
      return `New change on ${descriptor.revision}`;
    case 'jj-commit':
      return descriptor.paths === null
        ? 'Commit the working copy'
        : `Commit ${descriptor.paths.length} path(s)`;
    case 'jj-squash':
      return descriptor.paths === null
        ? `Squash ${descriptor.from} into ${descriptor.into}`
        : `Squash ${descriptor.paths.length} path(s) into ${descriptor.into}`;
    case 'jj-split':
      return `Split ${descriptor.revision} by ${descriptor.paths.length} path(s)`;
    case 'jj-restore':
      return `Restore ${descriptor.paths.length} path(s) from ${descriptor.from}`;
    case 'jj-abandon':
      return `Abandon ${descriptor.revision}`;
    case 'jj-duplicate':
      return `Duplicate ${descriptor.revision}`;
    case 'jj-rebase':
      return `Rebase ${descriptor.mode} ${descriptor.revision}`;
    case 'jj-bookmark-create':
      return `Create bookmark ${descriptor.name}`;
    case 'jj-bookmark-set':
      return `Move bookmark ${descriptor.name}`;
    case 'jj-bookmark-delete':
      return `Delete bookmark ${descriptor.name}`;
    case 'jj-workspace-add':
      return `Add workspace ${descriptor.name}`;
    case 'jj-workspace-forget':
      return `Forget workspace ${descriptor.name}`;
    case 'jj-op-restore':
      return `Restore operation ${descriptor.operation.slice(0, 12)}`;
  }
}

function affectedLines(descriptor: JjOperationDescriptor): readonly string[] {
  switch (descriptor.kind) {
    case 'jj-commit':
      return descriptor.paths ?? ['the working copy'];
    case 'jj-split':
    case 'jj-restore':
      return descriptor.paths;
    case 'jj-squash':
      return descriptor.paths ?? [`${descriptor.from} into ${descriptor.into}`];
    case 'jj-new':
    case 'jj-duplicate':
      return [descriptor.revision];
    case 'jj-bookmark-create':
    case 'jj-bookmark-set':
      return [`${descriptor.name} at ${descriptor.revision}`];
    case 'jj-bookmark-delete':
    case 'jj-workspace-forget':
      return [descriptor.name];
    case 'jj-workspace-add':
      return [descriptor.path];
    case 'jj-op-restore':
      return [`the repository returns to operation ${descriptor.operation.slice(0, 12)}`];
    default:
      return [];
  }
}
