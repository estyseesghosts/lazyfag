/** The only module in src that spawns processes. Read-mode allowlists only. */
import { homedir } from 'node:os';

/** Limits applied to every spawned command. */
export interface ExecLimits {
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  readonly maxConcurrency: number;
}

/** Default limits: 10 seconds, 8 MiB per stream, 8 concurrent processes. */
export const DEFAULT_LIMITS: ExecLimits = {
  timeoutMs: 10_000,
  maxOutputBytes: 8 * 1024 * 1024,
  maxConcurrency: 8,
};

/** Options for one spawned command. */
export interface CommandOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  /** Aborting kills the command, or prevents it from starting if it has not yet. */
  readonly signal?: AbortSignal;
  /** Bytes written to the command's standard input. Absent means no input. */
  readonly stdin?: Uint8Array;
}

/** Result of one spawned command. */
export interface CommandResult {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  /** True when the caller's signal aborted the command. */
  readonly cancelled: boolean;
  readonly truncated: boolean;
}

/** Raised before spawning when a command is not on the read allowlist. */
export class ReadOnlyViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReadOnlyViolation';
  }
}

/** A git directory plus the worktree that owns it, if any. */
export interface GitTarget {
  readonly gitDir: string;
  /** Absolute worktree path, null for bare repositories. */
  readonly worktreePath: string | null;
}

const GIT_GLOBAL_ARGS: readonly string[] = [
  '--no-optional-locks',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.untrackedCache=false',
  '-c',
  'gc.auto=0',
  '-c',
  'maintenance.auto=false',
  '-c',
  'core.quotepath=off',
  '-c',
  'color.ui=false',
  '-c',
  'log.showSignature=false',
];

const GIT_READ_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'blame',
  'cat-file',
  'check-attr',
  'config',
  'count-objects',
  'describe',
  'diff',
  'diff-tree',
  'for-each-ref',
  'grep',
  'hash-object',
  'log',
  'ls-files',
  'ls-tree',
  'merge-base',
  'name-rev',
  'rev-list',
  'rev-parse',
  'shortlog',
  'show',
  'stash',
  'status',
  'symbolic-ref',
  'var',
  'version',
  'worktree',
]);

const GIT_OUTPUT_FLAG_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'diff',
  'diff-tree',
  'log',
  'show',
]);

function assertGitReadAllowed(args: readonly string[]): void {
  const subcommand = args[0];
  if (subcommand === undefined) {
    throw new ReadOnlyViolation('git: empty command');
  }
  if (!GIT_READ_SUBCOMMANDS.has(subcommand)) {
    throw new ReadOnlyViolation(`git ${subcommand} is not allowed in read mode`);
  }
  const rest = args.slice(1);
  if (subcommand === 'worktree' && rest[0] !== 'list') {
    throw new ReadOnlyViolation('git worktree: only "list" is allowed in read mode');
  }
  if (subcommand === 'stash' && rest[0] !== 'list') {
    throw new ReadOnlyViolation('git stash: only "list" is allowed in read mode');
  }
  if (subcommand === 'config') {
    const form = rest[0] ?? '';
    const isReadForm = form === '--list' || form === '-l' || form.startsWith('--get');
    if (!isReadForm) {
      throw new ReadOnlyViolation(
        'git config: only --get*, --list and -l are allowed in read mode',
      );
    }
  }
  if (subcommand === 'hash-object' && rest.includes('-w')) {
    throw new ReadOnlyViolation('git hash-object: -w writes objects and is not allowed');
  }
  if (subcommand === 'symbolic-ref' && rest.some((arg) => arg === '-d' || arg === '--delete')) {
    throw new ReadOnlyViolation('git symbolic-ref: deleting refs is not allowed');
  }
  if (
    GIT_OUTPUT_FLAG_SUBCOMMANDS.has(subcommand) &&
    rest.some((arg) => arg === '--output' || arg.startsWith('--output='))
  ) {
    throw new ReadOnlyViolation(`git ${subcommand}: --output writes to disk and is not allowed`);
  }
}

const JJ_GLOBAL_ARGS: readonly string[] = [
  '--ignore-working-copy',
  '--no-pager',
  '--color=never',
  '--quiet',
];

const JJ_READ_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'bookmark',
  'config',
  'diff',
  'evolog',
  'file',
  'git',
  'help',
  'interdiff',
  'log',
  'op',
  'root',
  'show',
  'status',
  'tag',
  'version',
  'workspace',
]);

function assertJjReadAllowed(args: readonly string[]): void {
  const subcommand = args[0];
  if (subcommand === undefined) {
    throw new ReadOnlyViolation('jj: empty command');
  }
  if (!JJ_READ_SUBCOMMANDS.has(subcommand)) {
    throw new ReadOnlyViolation(`jj ${subcommand} is not allowed in read mode`);
  }
  const rest = args.slice(1);
  const forbidden = [
    '--config',
    '--ignore-immutable',
    '--interactive',
    '-i',
    '--tool',
    '-R',
    '--repository',
  ];
  const offender = rest.find(
    (arg) =>
      forbidden.includes(arg) ||
      arg.startsWith('--config=') ||
      arg.startsWith('--tool=') ||
      arg.startsWith('--repository='),
  );
  if (offender !== undefined) {
    throw new ReadOnlyViolation(`jj: "${offender}" is not allowed in read mode`);
  }
  if (subcommand === 'git' && !(rest[0] === 'remote' && rest[1] === 'list')) {
    throw new ReadOnlyViolation('jj git: only "remote list" is allowed in read mode');
  }
  if (subcommand === 'workspace' && rest[0] !== 'list' && rest[0] !== 'root') {
    throw new ReadOnlyViolation('jj workspace: only "list" and "root" are allowed in read mode');
  }
  if (subcommand === 'bookmark' && rest[0] !== 'list') {
    throw new ReadOnlyViolation('jj bookmark: only "list" is allowed in read mode');
  }
  if (subcommand === 'tag' && rest[0] !== 'list') {
    throw new ReadOnlyViolation('jj tag: only "list" is allowed in read mode');
  }
  if (subcommand === 'op' && !['log', 'show', 'diff'].includes(rest[0] ?? '')) {
    throw new ReadOnlyViolation('jj op: only "log", "show" and "diff" are allowed in read mode');
  }
  if (subcommand === 'file' && !['list', 'show', 'annotate', 'search'].includes(rest[0] ?? '')) {
    throw new ReadOnlyViolation('jj file: only list, show, annotate and search are allowed');
  }
  if (subcommand === 'config' && rest[0] !== 'list' && rest[0] !== 'get') {
    throw new ReadOnlyViolation('jj config: only "list" and "get" are allowed in read mode');
  }
}

class Semaphore {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiting.push(resolve);
    });
    this.active += 1;
  }

  release(): void {
    this.active -= 1;
    const next = this.waiting.shift();
    if (next !== undefined) {
      next();
    }
  }
}

const semaphore = new Semaphore(DEFAULT_LIMITS.maxConcurrency);

function childEnvironment(): Record<string, string> {
  const environment: Record<string, string> = {
    HOME: homedir(),
    LANG: 'C.UTF-8',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_PAGER: 'cat',
    GIT_ASKPASS: '/bin/false',
    SSH_ASKPASS: '/bin/false',
    GIT_SSH_COMMAND: '/bin/false',
    JJ_EDITOR: 'false',
    JJ_PAGER: 'cat',
  };
  const path = process.env.PATH;
  if (path !== undefined) {
    environment.PATH = path;
  }
  return environment;
}

interface CappedText {
  readonly text: string;
  readonly truncated: boolean;
}

async function readCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onOverflow: () => void,
): Promise<CappedText> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let keptBytes = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      const room = maxBytes - keptBytes;
      if (value.byteLength > room) {
        if (room > 0) {
          chunks.push(value.subarray(0, room));
          keptBytes += room;
        }
        truncated = true;
        onOverflow();
        break;
      }
      chunks.push(value);
      keptBytes += value.byteLength;
    }
  } finally {
    await reader.cancel();
  }
  const joined = new Uint8Array(keptBytes);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(joined), truncated };
}

/** Reads the caller's abort state at call time; a helper so narrowing cannot pin it to false. */
function callerAborted(options: CommandOptions): boolean {
  return options.signal?.aborted === true;
}

async function spawnCommand(
  argv: readonly string[],
  options: CommandOptions,
): Promise<CommandResult> {
  if (callerAborted(options)) {
    return cancelledResult();
  }
  await semaphore.acquire();
  try {
    // The caller may have aborted while this call waited for a slot.
    if (callerAborted(options)) {
      return cancelledResult();
    }
    return await spawnUnlocked(argv, options);
  } finally {
    semaphore.release();
  }
}

function cancelledResult(): CommandResult {
  return {
    ok: false,
    exitCode: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    cancelled: true,
    truncated: false,
  };
}

async function spawnUnlocked(
  argv: readonly string[],
  options: CommandOptions,
): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_LIMITS.timeoutMs;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_LIMITS.maxOutputBytes;
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = (): void => {
    cancelled = true;
    controller.abort();
  };
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });
  let proc: Bun.Subprocess<'ignore', 'pipe', 'pipe'>;
  try {
    proc = Bun.spawn({
      cmd: [...argv],
      env: childEnvironment(),
      stdin: options.stdin ?? 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      signal: controller.signal,
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    });
  } catch (error) {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCallerAbort);
    throw error;
  }
  const onOverflow = (): void => {
    proc.kill('SIGKILL');
  };
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      readCapped(proc.stdout, maxOutputBytes, onOverflow),
      readCapped(proc.stderr, maxOutputBytes, onOverflow),
      proc.exited,
    ]);
    return {
      ok: exitCode === 0,
      exitCode,
      stdout: stdout.text,
      stderr: stderr.text,
      timedOut,
      cancelled,
      truncated: stdout.truncated || stderr.truncated,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCallerAbort);
  }
}

/** Runs an allowlisted read-only git command against an explicit repository. */
export async function runGitRead(
  target: GitTarget,
  args: readonly string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  assertGitReadAllowed(args);
  const argv: string[] = ['git', ...GIT_GLOBAL_ARGS, `--git-dir=${target.gitDir}`];
  if (target.worktreePath !== null) {
    argv.push(`--work-tree=${target.worktreePath}`);
  }
  argv.push(...args);
  return spawnCommand(argv, options);
}

/** Runs an allowlisted read-only jj command against one workspace. */
export async function runJjRead(
  workspacePath: string,
  args: readonly string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  assertJjReadAllowed(args);
  const argv: string[] = ['jj', ...JJ_GLOBAL_ARGS, '-R', workspacePath, ...args];
  // Paths in jj's output are relative to the workspace, so run it from there.
  return spawnCommand(argv, { cwd: workspacePath, ...options });
}

/**
 * Write allowlist for git, separate from the read allowlist. Only the write
 * gateway in src/writes may call runGitWrite. Each subcommand has a rule that
 * rejects forms which force, discard unexpectedly or reach outside the repo.
 */
const GIT_WRITE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'add',
  'apply',
  'branch',
  'clean',
  'commit',
  'read-tree',
  'reset',
  'restore',
  'rm',
  'stash',
  'switch',
  'write-tree',
]);

/** Flags no write may pass: they skip checks or force a result the user did not confirm. */
const FORBIDDEN_WRITE_FLAGS: ReadonlySet<string> = new Set(['--force', '--no-verify', '--exec']);

function assertGitWriteAllowed(args: readonly string[]): void {
  const subcommand = args[0];
  if (subcommand === undefined || !GIT_WRITE_SUBCOMMANDS.has(subcommand)) {
    throw new ReadOnlyViolation(`git ${subcommand ?? ''} is not allowed in write mode`);
  }
  const rest = args.slice(1);
  const offender = rest.find((arg) => FORBIDDEN_WRITE_FLAGS.has(arg));
  if (offender !== undefined) {
    throw new ReadOnlyViolation(`git ${subcommand}: "${offender}" is not allowed`);
  }
  if (subcommand === 'branch' && rest.includes('-f')) {
    throw new ReadOnlyViolation('git branch: -f is not allowed');
  }
  if (subcommand === 'add' && !rest.includes('--')) {
    throw new ReadOnlyViolation('git add: paths must follow "--"');
  }
  if (subcommand === 'rm' && (!rest.includes('--') || !rest.includes('--cached'))) {
    throw new ReadOnlyViolation('git rm: only --cached removal after "--" is allowed');
  }
  if (subcommand === 'clean' && (rest[0] !== '-f' || !rest.includes('--'))) {
    throw new ReadOnlyViolation('git clean: only "-f -- paths" is allowed');
  }
  if (subcommand === 'branch' && rest[0] !== '-D' && rest[0]?.startsWith('-') === true) {
    throw new ReadOnlyViolation('git branch: only creation and -D deletion are allowed');
  }
  if (subcommand === 'switch' && rest.some((arg) => arg.startsWith('-'))) {
    throw new ReadOnlyViolation('git switch: options are not allowed in write mode');
  }
  if (subcommand === 'stash') {
    const form = rest[0] ?? '';
    if (!['push', 'pop', 'apply', 'drop', 'store', 'create'].includes(form)) {
      throw new ReadOnlyViolation(`git stash: "${form}" is not allowed`);
    }
  }
  if (subcommand === 'reset' && rest.some((arg) => arg === '--keep' || arg === '--merge')) {
    throw new ReadOnlyViolation('git reset: only --soft, --mixed and --hard are allowed');
  }
  if (subcommand === 'restore' && !rest.includes('--')) {
    throw new ReadOnlyViolation('git restore: paths must follow "--"');
  }
}

/**
 * Runs an allowlisted git write against an explicit repository. Callers must
 * be the write gateway: this is the only path that can change repository state.
 */
export async function runGitWrite(
  target: GitTarget,
  args: readonly string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  assertGitWriteAllowed(args);
  const argv: string[] = ['git', ...GIT_GLOBAL_ARGS, `--git-dir=${target.gitDir}`];
  if (target.worktreePath !== null) {
    argv.push(`--work-tree=${target.worktreePath}`);
  }
  argv.push(...args);
  // Run inside the worktree, so relative paths in git apply resolve against it.
  const cwd = target.worktreePath === null ? {} : { cwd: target.worktreePath };
  return spawnCommand(argv, { ...cwd, ...options });
}

/**
 * Write allowlist for jj, separate from the read allowlist. Only the jj write
 * gateway in src/writes may call runJjWrite. Writes never pass
 * --ignore-working-copy, so every write snapshots the working copy first.
 * `status` is on the list only to snapshot, and changes no revision or ref.
 */
const JJ_WRITE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'abandon',
  'bookmark',
  'commit',
  'describe',
  'duplicate',
  'new',
  'op',
  'rebase',
  'restore',
  'split',
  'squash',
  'status',
  'workspace',
]);

/** Flags no jj write may pass: they skip immutability, open editors or prompt. */
const FORBIDDEN_JJ_WRITE_FLAGS: ReadonlySet<string> = new Set([
  '--ignore-immutable',
  '--config',
  '--interactive',
  '-i',
  '--tool',
  '--ignore-working-copy',
  '--repository',
  '-R',
  '--editor',
  '--no-integrate-operation',
]);

/** Subcommand forms jj writes may take. Anything else is refused before spawning. */
const JJ_WRITE_FORMS: Readonly<Record<string, readonly string[]>> = {
  bookmark: ['create', 'set', 'move', 'delete'],
  op: ['restore'],
  workspace: ['add', 'forget'],
};

function assertJjWriteAllowed(args: readonly string[]): void {
  const subcommand = args[0];
  if (subcommand === undefined || !JJ_WRITE_SUBCOMMANDS.has(subcommand)) {
    throw new ReadOnlyViolation(`jj ${subcommand ?? ''} is not allowed in write mode`);
  }
  const forms = JJ_WRITE_FORMS[subcommand];
  if (forms !== undefined && !forms.includes(args[1] ?? '')) {
    throw new ReadOnlyViolation(`jj ${subcommand} ${args[1] ?? ''} is not allowed in write mode`);
  }
  const offender = args.find(
    (arg) =>
      FORBIDDEN_JJ_WRITE_FLAGS.has(arg) ||
      arg.startsWith('--ignore-immutable=') ||
      arg.startsWith('--allow-') ||
      arg.startsWith('--config=') ||
      arg.startsWith('--tool=') ||
      arg.startsWith('--editor='),
  );
  if (offender !== undefined) {
    throw new ReadOnlyViolation(`jj: "${offender}" is not allowed in write mode`);
  }
  if (args.includes('--no-edit') && subcommand !== 'new') {
    throw new ReadOnlyViolation(`jj ${subcommand}: --no-edit is only allowed for new`);
  }
}

/**
 * Runs an allowlisted jj write against one workspace. Callers must be the
 * write gateway; this is the only path that can change jj repository state.
 */
export async function runJjWrite(
  workspacePath: string,
  args: readonly string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  assertJjWriteAllowed(args);
  const argv: string[] = ['jj', '--no-pager', '--color=never', '-R', workspacePath, ...args];
  return spawnCommand(argv, { cwd: workspacePath, ...options });
}

/**
 * A command that ran and exited non-zero: git or jj refused the operation.
 * The message carries the command's stderr, which callers must sanitize
 * before showing it anywhere.
 */
export class CommandFailure extends Error {
  constructor(
    message: string,
    /** The command's standard error, trimmed. Empty when it wrote nothing. */
    readonly stderr: string,
    readonly exitCode: number | null,
  ) {
    super(message);
    this.name = 'CommandFailure';
  }
}

/**
 * Returns the result when the command succeeded. Throws otherwise, including
 * when the caller cancelled it, so callers never mistake a missing answer for
 * an empty one. A non-zero exit throws CommandFailure; a timeout or a cancel
 * throws a plain Error, because the command did not give an answer at all.
 */
export function requireSuccess(result: CommandResult, description: string): CommandResult {
  if (result.cancelled) {
    throw new Error(`${description} was cancelled`);
  }
  if (result.timedOut) {
    throw new Error(`${description} timed out`);
  }
  if (!result.ok) {
    const detail = result.stderr.trim();
    throw new CommandFailure(
      `${description} failed${detail === '' ? '' : `: ${detail}`}`,
      detail,
      result.exitCode,
    );
  }
  return result;
}
