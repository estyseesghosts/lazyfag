/**
 * The write gateway. Every repository change goes through here: it checks the
 * repository is writable, takes the per-repository lock, asks for a
 * confirmation token for destructive operations and resets, journals the operation
 * before running it, and completes the journal entry afterwards. Undo is a
 * journaled operation too.
 */
import { createHash } from 'node:crypto';
import type { Repo } from '../domain/repo.ts';
import { jjWriteRefusalReason, writeRefusalReason } from '../domain/writable.ts';
import type {
  JournalBackup,
  JournalEntry,
  JournalSnapshot,
  JournalStore,
} from '../storage/journal.ts';
import { type GitTarget, requireSuccess, runGitRead, runGitWrite } from '../vcs/exec.ts';
import { type OperationDescriptor, requiresConfirmation } from './descriptors.ts';
import { ConfirmationTokens, KeyedMutex } from './guards.ts';
import { type JjOperationDescriptor, requiresJjConfirmation } from './jjDescriptors.ts';
import {
  applyJjOperation,
  conflictedChanges,
  currentOperation,
  isSnapshotOn,
  type JjRunner,
  jjCommandsFor,
  jjRunnerFor,
  newConflicts,
  previewJjOperation,
  rebaseRewrittenChanges,
  snapshot,
} from './jjOperations.ts';
import {
  applyOperation,
  type OperationPreview,
  type OperationRunner,
  previewOperation,
  RefusedOperation,
  readSnapshot,
  StaleOperation,
} from './operations.ts';
import { sanitizeFailureReason } from './reason.ts';

/** Result of a write request: either done, or waiting for a confirmation token. */
export type WriteOutcome =
  | {
      readonly status: 'done';
      readonly entryId: string;
      readonly description: string;
      /** Change ids a jj rewrite left conflicted. Always present; empty for git and for clean rewrites. */
      readonly newConflicts: readonly string[];
    }
  | {
      readonly status: 'confirm';
      readonly token: string;
      readonly expiresAt: number;
      readonly preview: OperationPreview;
    };

/** Dependencies of the gateway, injectable for tests. */
export interface WriteGatewayOptions {
  readonly journal: JournalStore;
  readonly tokens?: ConfirmationTokens;
  readonly now?: () => Date;
}

interface Session {
  readonly runner: OperationRunner;
  readonly commands: (readonly string[])[];
}

function displayName(descriptor: OperationDescriptor): string {
  return descriptor.kind.replace(/-/g, ' ');
}

/** Fingerprint of one exact operation against one exact repository state. Tokens are bound to it. */
export function fingerprintOf(
  repoId: string,
  descriptor: OperationDescriptor,
  snapshot: JournalSnapshot,
): string {
  return createHash('sha256')
    .update(JSON.stringify({ repoId, descriptor, snapshot }))
    .digest('hex');
}

/** Fingerprint of one jj operation against the operation id it was previewed at. Tokens are bound to it. */
function fingerprintJj(
  repoId: string,
  descriptor: JjOperationDescriptor,
  operation: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify({ repoId, descriptor, operation }))
    .digest('hex');
}

function makeRunner(target: GitTarget, commands: (readonly string[])[]): OperationRunner {
  return {
    target,
    async write(args, stdin) {
      commands.push([...args]);
      const result = await runGitWrite(target, args, {
        ...(stdin === undefined ? {} : { stdin: new TextEncoder().encode(stdin) }),
      });
      return requireSuccess(result, `git ${args[0] ?? ''}`).stdout;
    },
    quietWrite(args) {
      return runGitWrite(target, args);
    },
    read(args) {
      return runGitRead(target, args);
    },
  };
}

/** Message stored in the journal when a write fails. Carries the command's own words, never a stack, and no credentials. */
function failureText(error: unknown): string {
  return sanitizeFailureReason(error instanceof Error ? error.message : String(error));
}

/** The write gateway. One instance per server; it owns the lock table and the token table. */
export class WriteGateway {
  private readonly locks = new KeyedMutex();
  private readonly tokens: ConfirmationTokens;
  private readonly now: () => Date;

  constructor(private readonly options: WriteGatewayOptions) {
    this.tokens = options.tokens ?? new ConfirmationTokens();
    this.now = options.now ?? (() => new Date());
  }

  /** Previews an operation without changing anything. Used by the sheets and by tests. */
  async preview(repo: Repo, descriptor: OperationDescriptor): Promise<OperationPreview> {
    const target = targetOf(repo);
    const session = newSession(target);
    const snapshot = await readSnapshot(session.runner);
    return previewOperation(session.runner, descriptor, snapshot);
  }

  /**
   * Runs one operation. Destructive operations without a token return a
   * confirm outcome with a fresh token; with a token they run only if the
   * token matches this exact operation and repository state.
   */
  async execute(
    repo: Repo,
    descriptor: OperationDescriptor,
    confirmation: string | undefined,
  ): Promise<WriteOutcome> {
    const refusal = writeRefusalReason(repo);
    if (refusal !== null) {
      throw new RefusedOperation(refusal);
    }
    const target = targetOf(repo);
    return this.locks.run(repo.commonDir, async () => {
      const session = newSession(target);
      const snapshot = await readSnapshot(session.runner);
      if (requiresConfirmation(descriptor)) {
        const fingerprint = fingerprintOf(repo.id, descriptor, snapshot);
        if (confirmation === undefined) {
          const preview = await previewOperation(session.runner, descriptor, snapshot);
          const issued = this.tokens.issue(fingerprint);
          return { status: 'confirm', token: issued.token, expiresAt: issued.expiresAt, preview };
        }
        if (!this.tokens.consume(confirmation, fingerprint)) {
          throw new RefusedOperation(
            'The confirmation is missing, expired, already used, or the repository changed. Review the operation again.',
          );
        }
      }
      return this.run(repo, target, session, descriptor, snapshot);
    });
  }

  /** Undoes the most recent succeeded operation, if the repository has not moved since it ran. */
  async undo(repo: Repo): Promise<WriteOutcome> {
    if (repo.jj !== null) {
      return this.undoJj(repo, repo.jj);
    }
    const refusal = writeRefusalReason(repo);
    if (refusal !== null) {
      throw new RefusedOperation(refusal);
    }
    const target = targetOf(repo);
    return this.locks.run(repo.commonDir, async () => {
      const { entries } = await this.options.journal.readAll();
      const undone = new Set(
        entries.flatMap((entry) => (entry.undoes === null ? [] : [entry.undoes])),
      );
      const candidate = [...entries]
        .reverse()
        .find(
          (entry) =>
            entry.repoId === repo.id &&
            entry.status === 'succeeded' &&
            entry.kind !== 'undo' &&
            !undone.has(entry.id),
        );
      if (candidate === undefined) {
        throw new RefusedOperation('There is nothing to undo in this repository.');
      }
      const session = newSession(target);
      const current = await readSnapshot(session.runner);
      if (!sameState(candidate.after, current)) {
        throw new RefusedOperation(
          'The repository changed after this operation, so it cannot be undone safely.',
        );
      }
      return this.runUndo(repo, target, session, candidate);
    });
  }

  /**
   * Runs one jj operation. Operations that rewrite other changes or destroy
   * state need a confirmation token first, like git's destructive operations.
   * The operation must have been previewed against the current operation id:
   * a repository that moved since then is refused, not written over.
   */
  async executeJj(
    repo: Repo,
    descriptor: JjOperationDescriptor,
    confirmation: string | undefined,
  ): Promise<WriteOutcome> {
    const refusal = jjWriteRefusalReason(repo);
    const jj = repo.jj;
    if (refusal !== null || jj === null) {
      throw new RefusedOperation(refusal ?? 'This is not a jj repository.');
    }
    return this.locks.run(jj.repoDir, async () => {
      const runner = jjRunnerFor(jj.workspacePath);
      await snapshot(runner);
      const current = await currentOperation(runner);
      // The page was read without a snapshot, so saved edits since then may sit in one snapshot on top of it.
      if (
        current !== descriptor.expectedOp &&
        !(await isSnapshotOn(runner, current, descriptor.expectedOp))
      ) {
        throw new StaleOperation(
          'The repository changed since this operation was shown. Reload it and review it again.',
        );
      }
      if (requiresJjConfirmation(descriptor)) {
        const fingerprint = fingerprintJj(repo.id, descriptor, current);
        if (confirmation === undefined) {
          const issued = this.tokens.issue(fingerprint);
          const rewritten =
            descriptor.kind === 'jj-rebase' ? await rebaseRewrittenChanges(runner, descriptor) : [];
          return {
            status: 'confirm',
            token: issued.token,
            expiresAt: issued.expiresAt,
            preview: previewJjOperation(descriptor, rewritten),
          };
        }
        if (!this.tokens.consume(confirmation, fingerprint)) {
          throw new RefusedOperation(
            'The confirmation is missing, expired, already used, or the repository changed. Review the operation again.',
          );
        }
      }
      return this.runJj(repo, runner, descriptor, current);
    });
  }

  private async runJj(
    repo: Repo,
    runner: JjRunner,
    descriptor: JjOperationDescriptor,
    before: string,
  ): Promise<WriteOutcome> {
    const id = crypto.randomUUID();
    const startedAt = this.now().toISOString();
    const conflictsBefore = await conflictedChanges(runner);
    const pending: JournalEntry = {
      id,
      status: 'pending',
      kind: descriptor.kind,
      description: previewJjOperation(descriptor).title,
      repoId: repo.id,
      worktreePath: runner.workspacePath,
      startedAt,
      finishedAt: null,
      commands: jjCommandsFor(descriptor),
      params: { ...descriptor },
      before: null,
      after: null,
      backup: { kind: 'none' },
      undoes: null,
      error: null,
      jj: { beforeOperation: before, afterOperation: null, newConflicts: [] },
    };
    await this.options.journal.write(pending);
    let failure: unknown = null;
    try {
      await applyJjOperation(runner, descriptor);
    } catch (error) {
      failure = error;
    }
    const after = await currentOperation(runner).catch(() => null);
    const conflicted = newConflicts(conflictsBefore, await conflictedChanges(runner));
    await this.options.journal.write({
      ...pending,
      status: failure === null ? 'succeeded' : 'failed',
      finishedAt: this.now().toISOString(),
      jj: { beforeOperation: before, afterOperation: after, newConflicts: conflicted },
      error: failure === null ? null : failureText(failure),
    });
    if (failure !== null) {
      throw failure instanceof Error ? failure : new Error(failureText(failure));
    }
    return {
      status: 'done',
      entryId: id,
      description: pending.description,
      newConflicts: conflicted,
    };
  }

  /**
   * Undoes the latest jj operation this lazyfag run journaled, by restoring the operation id from
   * before it. Refused when the repository has moved since, because restoring would drop later work.
   */
  private async undoJj(repo: Repo, workspace: NonNullable<Repo['jj']>): Promise<WriteOutcome> {
    return this.locks.run(workspace.repoDir, async () => {
      const { entries } = await this.options.journal.readAll();
      const undone = new Set(
        entries.flatMap((entry) => (entry.undoes === null ? [] : [entry.undoes])),
      );
      const candidate = [...entries]
        .reverse()
        .find(
          (entry) =>
            entry.repoId === repo.id &&
            entry.status === 'succeeded' &&
            entry.kind !== 'undo' &&
            entry.jj !== undefined &&
            !undone.has(entry.id),
        );
      if (candidate === undefined || candidate.jj === undefined) {
        throw new RefusedOperation('There is nothing to undo in this repository.');
      }
      const runner = jjRunnerFor(workspace.workspacePath);
      await snapshot(runner);
      const current = await currentOperation(runner);
      if (candidate.jj.afterOperation !== current) {
        throw new RefusedOperation(
          'The repository changed after this operation, so it cannot be undone safely.',
        );
      }
      return this.runJjUndo(repo, runner, candidate, current);
    });
  }

  private async runJjUndo(
    repo: Repo,
    runner: JjRunner,
    entry: JournalEntry,
    current: string,
  ): Promise<WriteOutcome> {
    const id = crypto.randomUUID();
    const description = `undo ${entry.description}`;
    const command = ['op', 'restore', entry.jj?.beforeOperation ?? ''];
    const pending: JournalEntry = {
      id,
      status: 'pending',
      kind: 'undo',
      description,
      repoId: repo.id,
      worktreePath: runner.workspacePath,
      startedAt: this.now().toISOString(),
      finishedAt: null,
      commands: [command],
      params: { undoes: entry.id, kind: entry.kind },
      before: null,
      after: null,
      backup: { kind: 'none' },
      undoes: entry.id,
      error: null,
      jj: { beforeOperation: current, afterOperation: null, newConflicts: [] },
    };
    await this.options.journal.write(pending);
    let failure: string | null = null;
    try {
      await runner.write(command);
    } catch (error) {
      failure = failureText(error);
    }
    const after = await currentOperation(runner).catch(() => null);
    await this.options.journal.write({
      ...pending,
      status: failure === null ? 'succeeded' : 'failed',
      finishedAt: this.now().toISOString(),
      jj: { beforeOperation: current, afterOperation: after, newConflicts: [] },
      error: failure,
    });
    if (failure !== null) {
      throw new RefusedOperation(failure);
    }
    await this.options.journal.write({ ...entry, status: 'undone' });
    return { status: 'done', entryId: id, description, newConflicts: [] };
  }

  /** Journals a completed operation as a separate entry; list endpoints read these back. */
  async history(repo: Repo): Promise<JournalEntry[]> {
    const { entries } = await this.options.journal.readAll();
    return entries.filter((entry) => entry.repoId === repo.id);
  }

  private async run(
    repo: Repo,
    target: GitTarget,
    session: Session,
    descriptor: OperationDescriptor,
    before: JournalSnapshot,
  ): Promise<WriteOutcome> {
    const id = crypto.randomUUID();
    const startedAt = this.now().toISOString();
    const pending: JournalEntry = {
      id,
      status: 'pending',
      kind: descriptor.kind,
      description: displayName(descriptor),
      repoId: repo.id,
      worktreePath: target.worktreePath ?? '',
      startedAt,
      finishedAt: null,
      commands: [],
      params: { ...descriptor },
      before,
      after: null,
      backup: { kind: 'none' },
      undoes: null,
      error: null,
    };
    await this.options.journal.write(pending);
    let backup: JournalBackup = { kind: 'none' };
    let failure: unknown = null;
    try {
      backup = await applyOperation(session.runner, descriptor, before);
    } catch (error) {
      failure = error;
    }
    const after = await readSnapshot(session.runner);
    const finished: JournalEntry = {
      ...pending,
      status: failure === null ? 'succeeded' : 'failed',
      finishedAt: this.now().toISOString(),
      commands: session.commands,
      after,
      backup,
      error: failure === null ? null : failureText(failure),
    };
    await this.options.journal.write(finished);
    if (failure !== null) {
      throw failure instanceof Error ? failure : new Error(failureText(failure));
    }
    return { status: 'done', entryId: id, description: pending.description, newConflicts: [] };
  }

  private async runUndo(
    repo: Repo,
    target: GitTarget,
    session: Session,
    entry: JournalEntry,
  ): Promise<WriteOutcome> {
    const id = crypto.randomUUID();
    const startedAt = this.now().toISOString();
    const base = {
      repoId: repo.id,
      worktreePath: target.worktreePath ?? '',
      startedAt,
      undoes: entry.id,
      description: `undo ${entry.description}`,
    };
    const pending: JournalEntry = {
      ...base,
      id,
      kind: 'undo',
      status: 'pending',
      finishedAt: null,
      commands: [],
      params: { undoes: entry.id, kind: entry.kind },
      before: entry.after,
      after: null,
      backup: { kind: 'none' },
      error: null,
    };
    await this.options.journal.write(pending);
    let failure: string | null = null;
    try {
      await undoOperation(session.runner, entry);
    } catch (error) {
      failure = failureText(error);
    }
    const after = await readSnapshot(session.runner);
    await this.options.journal.write({
      ...pending,
      status: failure === null ? 'succeeded' : 'failed',
      finishedAt: this.now().toISOString(),
      commands: session.commands,
      after,
      error: failure,
    });
    if (failure === null) {
      await this.options.journal.write({ ...entry, status: 'undone' });
      return { status: 'done', entryId: id, description: base.description, newConflicts: [] };
    }
    throw new RefusedOperation(failure);
  }
}

function targetOf(repo: Repo): GitTarget {
  return { gitDir: repo.gitDir, worktreePath: repo.worktreePath };
}

function newSession(target: GitTarget): Session {
  const commands: (readonly string[])[] = [];
  return { runner: makeRunner(target, commands), commands };
}

function sameState(recorded: JournalSnapshot | null, current: JournalSnapshot): boolean {
  return (
    recorded !== null &&
    recorded.head === current.head &&
    recorded.branch === current.branch &&
    recorded.indexTree === current.indexTree
  );
}

/** Inverse of one journaled operation. Refuses what cannot be reversed from the journal. */
async function undoOperation(runner: OperationRunner, entry: JournalEntry): Promise<void> {
  const before = entry.before;
  if (before === null) {
    throw new RefusedOperation('The journal has no starting state for this operation.');
  }
  switch (entry.kind) {
    case 'stage-paths':
    case 'unstage-paths':
    case 'stage-all':
    case 'unstage-all':
    case 'stage-hunks':
    case 'unstage-hunks':
      return restoreIndex(runner, before);
    case 'commit':
    case 'amend':
    case 'reword':
      requireRecorded(before.head, 'commit');
      await runner.write(['reset', '--soft', before.head ?? '']);
      return restoreIndex(runner, before);
    case 'reset':
      return undoReset(runner, entry, before);
    case 'discard-paths':
    case 'discard-hunks': {
      const backup = entry.backup;
      if (backup.kind !== 'patch' || backup.text === '') {
        throw new RefusedOperation(
          'This discard removed untracked files, which the journal cannot restore.',
        );
      }
      await runner.write(['apply'], backup.text);
      return;
    }
    case 'branch-create':
      if (entry.params.name === before.branch) {
        throw new RefusedOperation('The new branch is checked out, so it cannot be deleted.');
      }
      await runner.write(['branch', '-D', String(entry.params.name)]);
      return;
    case 'branch-delete':
      if (entry.backup.kind !== 'branch') {
        throw new RefusedOperation('The journal has no branch to recreate.');
      }
      await runner.write(['branch', entry.backup.name, entry.backup.commit]);
      return;
    case 'branch-switch':
      if (before.branch === null) {
        throw new RefusedOperation(
          'The repository was detached before this switch, so it cannot be restored.',
        );
      }
      await runner.write(['switch', before.branch]);
      return;
    case 'stash-push':
      return undoStashPush(runner, entry);
    case 'stash-drop':
      if (entry.backup.kind !== 'stash') {
        throw new RefusedOperation('The journal has no stash commit to restore.');
      }
      await runner.write([
        'stash',
        'store',
        '--message',
        'restored by lazyfag undo',
        entry.backup.commit,
      ]);
      return;
    default:
      throw new RefusedOperation(`Undo is not offered for "${entry.kind}" operations.`);
  }
}

function requireRecorded(value: string | null, what: string): void {
  if (value === null) {
    throw new RefusedOperation(`The journal has no ${what} to return to.`);
  }
}

async function restoreIndex(runner: OperationRunner, before: JournalSnapshot): Promise<void> {
  if (before.indexTree === null) {
    throw new RefusedOperation('The index state before this operation was not recorded.');
  }
  await runner.write(['read-tree', before.indexTree]);
}

async function undoReset(
  runner: OperationRunner,
  entry: JournalEntry,
  before: JournalSnapshot,
): Promise<void> {
  requireRecorded(before.head, 'commit');
  if (entry.params.mode !== 'hard') {
    await runner.write(['reset', '--soft', before.head ?? '']);
    return restoreIndex(runner, before);
  }
  const status = await runner.read(['status', '--porcelain', '--untracked-files=no']);
  if (status.stdout.trim() !== '') {
    throw new RefusedOperation(
      'Uncommitted changes exist, so the hard reset cannot be undone without losing them.',
    );
  }
  await runner.write(['reset', '--soft', before.head ?? '']);
  await runner.write(['read-tree', '-u', '--reset', before.indexTree ?? '']);
  if (entry.backup.kind === 'stash') {
    await runner.write(['stash', 'apply', '--index', entry.backup.commit]);
  }
}

async function undoStashPush(runner: OperationRunner, entry: JournalEntry): Promise<void> {
  if (entry.backup.kind !== 'stash') {
    throw new RefusedOperation('The journal has no stash commit for this push.');
  }
  const top = await runner.read(['rev-parse', '--verify', '--quiet', 'stash@{0}']);
  if (!top.ok || top.stdout.trim() !== entry.backup.commit) {
    throw new RefusedOperation(
      'The stash is no longer on top, so the push cannot be undone safely.',
    );
  }
  await runner.write(['stash', 'pop', '--index', 'stash@{0}']);
}
