/**
 * Git write operations: how each validated descriptor is carried out, how a
 * journaled operation is undone, and the preview a confirmation sheet shows.
 * Only the gateway calls into this module, and every write goes through the
 * allowlisted runGitWrite in src/vcs/exec.ts.
 */
import type { JournalBackup, JournalSnapshot } from '../storage/journal.ts';
import { type CommandResult, type GitTarget, requireSuccess } from '../vcs/exec.ts';
import { rawPatchArgs } from '../vcs/git/staging.ts';
import { buildPatch, parseRawFilePatch, type RawFilePatch, type RawHunk } from '../vcs/hunks.ts';
import { isGitObjectId } from '../vcs/revision.ts';
import { type HunkSide, isDestructive, type OperationDescriptor } from './descriptors.ts';

/** Raised when the repository no longer matches what the request was planned against. */
export class StaleOperation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleOperation';
  }
}

/** Raised when a precondition fails before anything is changed. */
export class RefusedOperation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RefusedOperation';
  }
}

/** The runner the operations use: writes are recorded, reads are not. */
export interface OperationRunner {
  readonly target: GitTarget;
  /** Runs an allowlisted write, records its argv, and returns stdout. Throws on failure. */
  write(args: readonly string[], stdin?: string): Promise<string>;
  /** Runs a write that only adds objects, such as write-tree. Not journaled; it changes no ref, index or file. */
  quietWrite(args: readonly string[]): Promise<CommandResult>;
  /** Runs a read-only command and returns the raw result. */
  read(args: readonly string[]): Promise<CommandResult>;
}

/** What a sheet shows before a destructive operation runs. */
export interface OperationPreview {
  readonly title: string;
  readonly destructive: boolean;
  /** Each command as a display line, exactly as it would run, without the global options. */
  readonly commands: readonly string[];
  /** Revisions, refs and paths the operation touches, as readable lines. */
  readonly affected: readonly string[];
  /** A sentence about whether the change can be undone from the journal. */
  readonly reversibility: string;
}

/** Literal pathspec, so a path is never read as a glob or a magic prefix. */
function literal(path: string): string {
  return `:(literal)${path}`;
}

/** Reads the repository state the journal records. */
export async function readSnapshot(runner: OperationRunner): Promise<JournalSnapshot> {
  const head = await runner.read(['rev-parse', '--verify', '--quiet', 'HEAD']);
  const branch = await runner.read(['symbolic-ref', '--quiet', 'HEAD']);
  const indexTree = await runner.quietWrite(['write-tree']);
  return {
    head: head.ok ? head.stdout.trim() : null,
    branch: branch.ok ? branch.stdout.trim().replace(/^refs\/heads\//, '') || null : null,
    indexTree: indexTree.ok ? indexTree.stdout.trim() : null,
  };
}

/** Reads the raw patch of one file on one side of the index. */
export async function readFilePatch(
  runner: OperationRunner,
  side: HunkSide,
  path: string,
): Promise<RawFilePatch> {
  const result = requireSuccess(await runner.read(rawPatchArgs(side, path)), 'git diff');
  return parseRawFilePatch(result.stdout);
}

/** Chooses the hunks named by id, or refuses when any id no longer matches the current diff. */
function chooseHunks(file: RawFilePatch, hunkIds: readonly string[]): RawHunk[] {
  const chosen: RawHunk[] = [];
  for (const id of hunkIds) {
    const hunk = file.hunks.find((candidate) => candidate.id === id);
    if (hunk === undefined) {
      throw new StaleOperation(
        'The hunk changed or is gone since it was shown. Reload the diff and try again.',
      );
    }
    chosen.push(hunk);
  }
  return chosen;
}

function requireHead(snapshot: JournalSnapshot): string {
  if (snapshot.head === null) {
    throw new RefusedOperation('This repository has no commits yet.');
  }
  return snapshot.head;
}

async function assertNotPublished(runner: OperationRunner, head: string): Promise<void> {
  const remote = await runner.read([
    'for-each-ref',
    '--count=1',
    '--contains',
    head,
    '--format=%(refname)',
    'refs/remotes',
  ]);
  if (remote.ok && remote.stdout.trim() !== '') {
    throw new RefusedOperation(
      'This commit is already on a remote branch. Rewriting it would need a force push, which is not offered.',
    );
  }
}

async function hasStagedChanges(runner: OperationRunner): Promise<boolean> {
  const result = await runner.read(['diff', '--cached', '--quiet']);
  return result.exitCode !== 0;
}

async function trackedPaths(
  runner: OperationRunner,
  paths: readonly string[],
): Promise<Set<string>> {
  const tracked = new Set<string>();
  for (const path of paths) {
    const result = await runner.read(['ls-files', '--error-unmatch', '--', literal(path)]);
    if (result.ok) {
      tracked.add(path);
    }
  }
  return tracked;
}

async function stashCommitAt(runner: OperationRunner, index: number): Promise<string> {
  const result = await runner.read(['rev-parse', '--verify', '--quiet', `stash@{${index}}`]);
  if (!result.ok) {
    throw new RefusedOperation(`There is no stash at index ${index}.`);
  }
  return result.stdout.trim();
}

async function unstagePaths(
  runner: OperationRunner,
  paths: readonly string[],
  head: string | null,
): Promise<void> {
  const pathspecs = paths.map(literal);
  if (head === null) {
    await runner.write(['rm', '--cached', '-q', '-r', '--', ...pathspecs]);
    return;
  }
  await runner.write(['reset', '-q', '--', ...pathspecs]);
}

async function discardPaths(
  runner: OperationRunner,
  paths: readonly string[],
): Promise<JournalBackup> {
  const tracked = await trackedPaths(runner, paths);
  const untracked = paths.filter((path) => !tracked.has(path));
  let patchText = '';
  for (const path of tracked) {
    const result = requireSuccess(
      await runner.read([
        'diff',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        '--',
        literal(path),
      ]),
      'git diff',
    );
    patchText += result.stdout;
  }
  if (tracked.size > 0) {
    await runner.write(['restore', '--worktree', '--', ...[...tracked].map(literal)]);
  }
  if (untracked.length > 0) {
    await runner.write(['clean', '-f', '--', ...untracked.map(literal)]);
    return { kind: 'none' };
  }
  return { kind: 'patch', text: patchText };
}

async function hunkOperation(
  runner: OperationRunner,
  kind: 'stage-hunks' | 'unstage-hunks' | 'discard-hunks',
  path: string,
  hunkIds: readonly string[],
): Promise<JournalBackup> {
  const side: HunkSide = kind === 'unstage-hunks' ? 'staged' : 'unstaged';
  const file = await readFilePatch(runner, side, path);
  const chosen = chooseHunks(file, hunkIds);
  const patch = buildPatch(file, chosen);
  if (patch === null) {
    throw new StaleOperation('No hunks matched. Reload the diff and try again.');
  }
  if (kind === 'stage-hunks') {
    await runner.write(['apply', '--cached'], patch);
    return { kind: 'none' };
  }
  if (kind === 'unstage-hunks') {
    await runner.write(['apply', '--cached', '--reverse'], patch);
    return { kind: 'none' };
  }
  // Undo applies this patch forward to the discarded worktree, which restores the hunk.
  await runner.write(['apply', '--reverse'], patch);
  return { kind: 'patch', text: patch };
}

async function commitWithMessage(
  runner: OperationRunner,
  message: string,
  amend: boolean,
): Promise<void> {
  const args = amend
    ? ['commit', '--amend', '--allow-empty', '--cleanup=strip', '-F', '-']
    : ['commit', '--cleanup=strip', '-F', '-'];
  await runner.write(args, message);
}

async function rewordTip(
  runner: OperationRunner,
  message: string,
  indexTree: string,
): Promise<void> {
  // Amend keeps the index as it was, so the tip is re-committed with HEAD's tree and the
  // staged state is restored afterwards. Index only: the worktree is never touched.
  await runner.write(['read-tree', 'HEAD']);
  try {
    await commitWithMessage(runner, message, true);
  } finally {
    await runner.write(['read-tree', indexTree]);
  }
}

async function branchDelete(
  runner: OperationRunner,
  name: string,
  snapshot: JournalSnapshot,
): Promise<JournalBackup> {
  if (snapshot.branch === name) {
    throw new RefusedOperation(`"${name}" is checked out. Switch to another branch first.`);
  }
  const ref = await runner.read(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]);
  if (!ref.ok) {
    throw new RefusedOperation(`There is no local branch named "${name}".`);
  }
  const commit = ref.stdout.trim();
  await runner.write(['branch', '-D', name]);
  return { kind: 'branch', name, commit };
}

async function stashPush(runner: OperationRunner, message: string): Promise<JournalBackup> {
  const status = requireSuccess(
    await runner.read(['status', '--porcelain', '--untracked-files=no']),
    'git status',
  );
  if (status.stdout.trim() === '') {
    throw new RefusedOperation('There are no tracked changes to stash.');
  }
  await runner.write(['stash', 'push', '--message', message]);
  const top = await runner.read(['rev-parse', '--verify', '--quiet', 'stash@{0}']);
  return top.ok ? { kind: 'stash', commit: top.stdout.trim() } : { kind: 'none' };
}

async function resetRepository(
  runner: OperationRunner,
  mode: 'soft' | 'mixed' | 'hard',
  target: string,
): Promise<JournalBackup> {
  const resolved = await runner.read(['rev-parse', '--verify', '--quiet', `${target}^{commit}`]);
  if (!resolved.ok) {
    throw new RefusedOperation(`"${target}" is not a commit in this repository.`);
  }
  const commit = resolved.stdout.trim();
  let backup: JournalBackup = { kind: 'none' };
  if (mode === 'hard') {
    // Saves tracked changes as a stash commit without touching the stack, so undo can restore them.
    const saved = (await runner.write(['stash', 'create'])).trim();
    backup = saved === '' ? { kind: 'none' } : { kind: 'stash', commit: saved };
  }
  await runner.write(['reset', `--${mode}`, commit]);
  return backup;
}

/** Carries out one validated descriptor and returns the backup the undo path needs. */
export async function applyOperation(
  runner: OperationRunner,
  descriptor: OperationDescriptor,
  snapshot: JournalSnapshot,
): Promise<JournalBackup> {
  switch (descriptor.kind) {
    case 'stage-paths':
      await runner.write(['add', '-A', '--', ...descriptor.paths.map(literal)]);
      return { kind: 'none' };
    case 'unstage-paths':
      await unstagePaths(runner, descriptor.paths, snapshot.head);
      return { kind: 'none' };
    case 'discard-paths':
      return discardPaths(runner, descriptor.paths);
    case 'stage-hunks':
    case 'unstage-hunks':
    case 'discard-hunks':
      return hunkOperation(runner, descriptor.kind, descriptor.path, descriptor.hunkIds);
    case 'stage-all':
      await runner.write(['add', '-A', '--', '.']);
      return { kind: 'none' };
    case 'unstage-all':
      if (snapshot.head === null) {
        await runner.write(['rm', '--cached', '-q', '-r', '--', '.']);
      } else {
        await runner.write(['reset', '-q']);
      }
      return { kind: 'none' };
    case 'commit':
      if (!(await hasStagedChanges(runner))) {
        throw new RefusedOperation('Nothing is staged, so there is nothing to commit.');
      }
      await commitWithMessage(runner, descriptor.message, false);
      return { kind: 'none' };
    case 'amend': {
      const head = requireHead(snapshot);
      await assertNotPublished(runner, head);
      if (descriptor.message === null) {
        if (!(await hasStagedChanges(runner))) {
          throw new RefusedOperation('Nothing is staged, so there is nothing to amend.');
        }
        await runner.write(['commit', '--amend', '--no-edit']);
      } else {
        await commitWithMessage(runner, descriptor.message, true);
      }
      return { kind: 'none' };
    }
    case 'reword': {
      const head = requireHead(snapshot);
      await assertNotPublished(runner, head);
      if (snapshot.indexTree === null) {
        throw new RefusedOperation('The index has conflicts. Resolve them before rewording.');
      }
      await rewordTip(runner, descriptor.message, snapshot.indexTree);
      return { kind: 'none' };
    }
    case 'branch-create':
      await runner.write(['branch', descriptor.name]);
      return { kind: 'none' };
    case 'branch-switch':
      await runner.write(['switch', descriptor.name]);
      return { kind: 'none' };
    case 'branch-delete':
      return branchDelete(runner, descriptor.name, snapshot);
    case 'stash-push':
      return stashPush(runner, descriptor.message);
    case 'stash-pop':
    case 'stash-apply':
    case 'stash-drop': {
      const commit = await stashCommitAt(runner, descriptor.index);
      const verb =
        descriptor.kind === 'stash-pop'
          ? 'pop'
          : descriptor.kind === 'stash-apply'
            ? 'apply'
            : 'drop';
      await runner.write(['stash', verb, `stash@{${descriptor.index}}`]);
      return { kind: 'stash', commit };
    }
    case 'reset':
      return resetRepository(runner, descriptor.mode, descriptor.target);
  }
}

/** Reads what the current repository would change, without changing anything. */
export async function previewOperation(
  runner: OperationRunner,
  descriptor: OperationDescriptor,
  snapshot: JournalSnapshot,
): Promise<OperationPreview> {
  const destructive = isDestructive(descriptor);
  const base = { destructive };
  const shortHead = snapshot.head === null ? 'no commit' : snapshot.head.slice(0, 7);
  switch (descriptor.kind) {
    case 'stage-paths':
      return {
        ...base,
        title: `Stage ${descriptor.paths.length} path(s)`,
        commands: [`git add -A -- ${descriptor.paths.join(' ')}`],
        affected: descriptor.paths,
        reversibility: 'Undo restores the index.',
      };
    case 'unstage-paths':
      return {
        ...base,
        title: `Unstage ${descriptor.paths.length} path(s)`,
        commands: [`git reset -q -- ${descriptor.paths.join(' ')}`],
        affected: descriptor.paths,
        reversibility: 'Undo restores the index.',
      };
    case 'discard-paths':
      return {
        ...base,
        title: `Discard changes in ${descriptor.paths.length} path(s)`,
        commands: [`git restore --worktree -- ${descriptor.paths.join(' ')}`],
        affected: descriptor.paths,
        reversibility:
          'Changes to tracked files can be undone. Untracked files are deleted for good.',
      };
    case 'stage-hunks':
    case 'unstage-hunks':
    case 'discard-hunks': {
      const side: HunkSide = descriptor.kind === 'unstage-hunks' ? 'staged' : 'unstaged';
      const command =
        descriptor.kind === 'discard-hunks'
          ? 'git apply --reverse'
          : descriptor.kind === 'stage-hunks'
            ? 'git apply --cached'
            : 'git apply --cached --reverse';
      const file = await readFilePatch(runner, side, descriptor.path);
      const headers = chooseHunks(file, descriptor.hunkIds).map((hunk) => hunk.header);
      return {
        ...base,
        title: `${descriptor.kind === 'stage-hunks' ? 'Stage' : descriptor.kind === 'unstage-hunks' ? 'Unstage' : 'Discard'} ${descriptor.hunkIds.length} hunk(s) in ${descriptor.path}`,
        commands: [
          `${command} (patch built from ${descriptor.hunkIds.length} hunk(s) of ${descriptor.path})`,
        ],
        affected: [descriptor.path, ...headers],
        reversibility:
          descriptor.kind === 'discard-hunks'
            ? 'Undo reapplies the discarded hunks.'
            : 'Undo restores the index.',
      };
    }
    case 'stage-all':
      return {
        ...base,
        title: 'Stage all changes',
        commands: ['git add -A -- .'],
        affected: ['every changed path in the worktree'],
        reversibility: 'Undo restores the index.',
      };
    case 'unstage-all':
      return {
        ...base,
        title: 'Unstage all changes',
        commands: ['git reset -q'],
        affected: ['the whole index'],
        reversibility: 'Undo restores the index.',
      };
    case 'commit':
      return {
        ...base,
        title: 'Commit staged changes',
        commands: ['git commit --cleanup=strip -F -'],
        affected: [`new commit on top of ${shortHead}`],
        reversibility: 'Undo removes the commit and keeps its changes staged.',
      };
    case 'amend':
      return {
        ...base,
        title: 'Amend the last commit',
        commands: [
          descriptor.message === null
            ? 'git commit --amend --no-edit'
            : 'git commit --amend --cleanup=strip -F -',
        ],
        affected: [`commit ${shortHead}`],
        reversibility: 'Undo restores the previous commit.',
      };
    case 'reword':
      return {
        ...base,
        title: 'Reword the last commit',
        commands: [
          'git read-tree HEAD',
          'git commit --amend --allow-empty --cleanup=strip -F -',
          `git read-tree ${snapshot.indexTree?.slice(0, 7) ?? '?'}`,
        ],
        affected: [`commit ${shortHead}`],
        reversibility: 'Undo restores the previous commit.',
      };
    case 'branch-create':
      return {
        ...base,
        title: `Create branch ${descriptor.name}`,
        commands: [`git branch ${descriptor.name}`],
        affected: [`branch ${descriptor.name} at ${shortHead}`],
        reversibility: 'Undo deletes the new branch.',
      };
    case 'branch-switch':
      return {
        ...base,
        title: `Switch to ${descriptor.name}`,
        commands: [`git switch ${descriptor.name}`],
        affected: [`HEAD`],
        reversibility: 'Undo switches back.',
      };
    case 'branch-delete': {
      const ref = await runner.read([
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${descriptor.name}`,
      ]);
      const commit = ref.ok ? ref.stdout.trim().slice(0, 7) : 'unknown';
      return {
        ...base,
        title: `Delete branch ${descriptor.name}`,
        commands: [`git branch -D ${descriptor.name}`],
        affected: [`branch ${descriptor.name} at ${commit}`],
        reversibility: 'Undo recreates the branch at the same commit.',
      };
    }
    case 'stash-push':
      return {
        ...base,
        title: 'Stash tracked changes',
        commands: [`git stash push --message ${descriptor.message}`],
        affected: ['the working tree and index'],
        reversibility: 'Undo applies the stash back and drops it.',
      };
    case 'stash-pop':
    case 'stash-apply':
    case 'stash-drop':
      return {
        ...base,
        title: `${descriptor.kind.replace('stash-', 'Stash ')} ${descriptor.index}`,
        commands: [
          `git stash ${descriptor.kind.replace('stash-', '')} stash@{${descriptor.index}}`,
        ],
        affected: [`stash@{${descriptor.index}}`],
        reversibility:
          descriptor.kind === 'stash-drop'
            ? 'Undo restores the stash entry.'
            : 'Undo is not offered for this operation.',
      };
    case 'reset': {
      const resolved = await runner.read([
        'rev-parse',
        '--verify',
        '--quiet',
        `${descriptor.target}^{commit}`,
      ]);
      if (!resolved.ok) {
        throw new RefusedOperation(`"${descriptor.target}" is not a commit in this repository.`);
      }
      return {
        ...base,
        title: `Reset ${descriptor.mode} to ${descriptor.target.slice(0, 7)}`,
        commands: [
          ...(descriptor.mode === 'hard' ? ['git stash create'] : []),
          `git reset --${descriptor.mode} ${descriptor.target}`,
        ],
        affected: [
          `HEAD from ${shortHead} to ${descriptor.target.slice(0, 7)}`,
          ...(descriptor.mode === 'hard'
            ? ['uncommitted tracked changes are saved to a stash commit first']
            : []),
        ],
        reversibility: 'Undo moves HEAD back and restores the index.',
      };
    }
  }
}

/** Returns the head of the commit the journal recorded, after validating its shape. */
export function recordedHead(value: string | null): string {
  if (value === null || !isGitObjectId(value)) {
    throw new RefusedOperation('The journal has no usable commit for this entry.');
  }
  return value;
}
