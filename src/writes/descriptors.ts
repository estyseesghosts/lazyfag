/**
 * Operation descriptors: what a write request asks for, validated on the
 * server before anything runs. The client's copy of a descriptor is never
 * trusted; the gateway re-derives every command from the validated value.
 */
import { isGitObjectId } from '../vcs/revision.ts';

/** Thrown when a request is malformed. Maps to HTTP 400. */
export class InvalidOperation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOperation';
  }
}

/** Which side of the index a hunk operation reads. */
export type HunkSide = 'unstaged' | 'staged';

/** Reset modes the matrix allows. Hard is destructive; soft and mixed need a confirmation only. */
export type ResetMode = 'soft' | 'mixed' | 'hard';

/** Every write the git gateway understands, as a discriminated union. */
export type OperationDescriptor =
  | { readonly kind: 'stage-paths'; readonly paths: readonly string[] }
  | { readonly kind: 'unstage-paths'; readonly paths: readonly string[] }
  | { readonly kind: 'discard-paths'; readonly paths: readonly string[] }
  | { readonly kind: 'stage-hunks'; readonly path: string; readonly hunkIds: readonly string[] }
  | { readonly kind: 'unstage-hunks'; readonly path: string; readonly hunkIds: readonly string[] }
  | { readonly kind: 'discard-hunks'; readonly path: string; readonly hunkIds: readonly string[] }
  | { readonly kind: 'stage-all' }
  | { readonly kind: 'unstage-all' }
  | { readonly kind: 'commit'; readonly message: string }
  | { readonly kind: 'amend'; readonly message: string | null }
  | { readonly kind: 'reword'; readonly message: string }
  | { readonly kind: 'branch-create'; readonly name: string }
  | { readonly kind: 'branch-switch'; readonly name: string }
  | { readonly kind: 'branch-delete'; readonly name: string }
  | { readonly kind: 'stash-push'; readonly message: string }
  | { readonly kind: 'stash-pop'; readonly index: number }
  | { readonly kind: 'stash-apply'; readonly index: number }
  | { readonly kind: 'stash-drop'; readonly index: number }
  | { readonly kind: 'reset'; readonly mode: ResetMode; readonly target: string };

/** The kinds a descriptor can take, for the request parser and the tests. */
export const OPERATION_KINDS: readonly OperationDescriptor['kind'][] = [
  'stage-paths',
  'unstage-paths',
  'discard-paths',
  'stage-hunks',
  'unstage-hunks',
  'discard-hunks',
  'stage-all',
  'unstage-all',
  'commit',
  'amend',
  'reword',
  'branch-create',
  'branch-switch',
  'branch-delete',
  'stash-push',
  'stash-pop',
  'stash-apply',
  'stash-drop',
  'reset',
];

/** Largest commit message accepted, in bytes. */
export const MAX_MESSAGE_BYTES = 64 * 1024;

/** Most paths one request may name. */
export const MAX_PATHS = 500;

/** Most hunk ids one request may name. */
export const MAX_HUNKS = 500;

/**
 * True for the operations the matrix marks destructive. They get the red destructive sheet.
 * Every reset is a different case: see requiresConfirmation.
 */
export function isDestructive(descriptor: OperationDescriptor): boolean {
  switch (descriptor.kind) {
    case 'discard-paths':
    case 'discard-hunks':
    case 'branch-delete':
    case 'stash-drop':
      return true;
    case 'reset':
      return descriptor.mode === 'hard';
    default:
      return false;
  }
}

/**
 * True for the operations that need a confirmation token before they run:
 * every reset (soft and mixed use the standard sheet, hard the destructive one)
 * and every destructive operation.
 */
export function requiresConfirmation(descriptor: OperationDescriptor): boolean {
  return descriptor.kind === 'reset' || isDestructive(descriptor);
}

/** Accepts a repository-relative path. Rejects absolute paths, parent segments and control characters. */
export function validatePath(path: unknown): string {
  if (typeof path !== 'string' || path === '') {
    throw new InvalidOperation('a path must be a non-empty string');
  }
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\0')) {
    throw new InvalidOperation(`"${path}" is not a repository-relative path`);
  }
  if (path.split('/').some((segment) => segment === '..' || segment === '')) {
    throw new InvalidOperation(`"${path}" must not contain empty or parent segments`);
  }
  if (/[\n\r]/.test(path)) {
    throw new InvalidOperation('a path must not contain line breaks');
  }
  return path;
}

/** Accepts a branch name that cannot be read as an option and uses no characters git reserves. */
export function validateBranchName(name: unknown): string {
  if (typeof name !== 'string' || name.length === 0 || name.length > 200) {
    throw new InvalidOperation('a branch name must be 1 to 200 characters');
  }
  const valid =
    /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) &&
    !name.includes('..') &&
    !name.includes('//') &&
    !name.endsWith('/') &&
    !name.endsWith('.') &&
    !name.endsWith('.lock') &&
    !name.includes('@{');
  if (!valid) {
    throw new InvalidOperation(`"${name}" is not a valid branch name`);
  }
  return name;
}

/** Accepts a commit message: non-empty after trimming, no NUL, within the size limit. */
export function validateMessage(message: unknown, allowEmpty: boolean): string {
  if (typeof message !== 'string') {
    throw new InvalidOperation('a message must be a string');
  }
  if (message.includes('\0')) {
    throw new InvalidOperation('a message must not contain NUL characters');
  }
  if (Buffer.byteLength(message, 'utf8') > MAX_MESSAGE_BYTES) {
    throw new InvalidOperation('a message is limited to 64 KiB');
  }
  if (!allowEmpty && message.trim() === '') {
    throw new InvalidOperation('the message is empty');
  }
  return message;
}

function validateStashIndex(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new InvalidOperation('a stash index must be a whole number from 0 to 10000');
  }
  return value;
}

function validatePaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PATHS) {
    throw new InvalidOperation(`must name between 1 and ${MAX_PATHS} paths`);
  }
  const unknownValues: unknown[] = value;
  const paths = unknownValues.map(validatePath);
  if (new Set(paths).size !== paths.length) {
    throw new InvalidOperation('the same path appears twice');
  }
  return paths;
}

function validateHunkIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_HUNKS) {
    throw new InvalidOperation(`must name between 1 and ${MAX_HUNKS} hunks`);
  }
  const unknownValues: unknown[] = value;
  return unknownValues.map((id) => {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) {
      throw new InvalidOperation('a hunk id must be a 64-character hex digest');
    }
    return id;
  });
}

function fieldOf(body: Readonly<Record<string, unknown>>, name: string): unknown {
  return body[name];
}

function parseHunkOperation(
  kind: 'stage-hunks' | 'unstage-hunks' | 'discard-hunks',
  body: Readonly<Record<string, unknown>>,
): OperationDescriptor {
  return {
    kind,
    path: validatePath(fieldOf(body, 'path')),
    hunkIds: validateHunkIds(fieldOf(body, 'hunkIds')),
  };
}

/**
 * Parses an untrusted request body into a validated descriptor. Throws
 * InvalidOperation for anything the matrix does not allow.
 */
export function parseDescriptor(input: unknown): OperationDescriptor {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new InvalidOperation('the request body must be an object');
  }
  const body: Readonly<Record<string, unknown>> = input as Readonly<Record<string, unknown>>;
  const kind = fieldOf(body, 'kind');
  switch (kind) {
    case 'stage-paths':
    case 'unstage-paths':
    case 'discard-paths':
      return { kind, paths: validatePaths(fieldOf(body, 'paths')) };
    case 'stage-hunks':
    case 'unstage-hunks':
    case 'discard-hunks':
      return parseHunkOperation(kind, body);
    case 'stage-all':
    case 'unstage-all':
      return { kind };
    case 'commit':
      return { kind, message: validateMessage(fieldOf(body, 'message'), false) };
    case 'reword':
      return { kind, message: validateMessage(fieldOf(body, 'message'), false) };
    case 'amend': {
      const message = fieldOf(body, 'message');
      return {
        kind,
        message: message === null || message === undefined ? null : validateMessage(message, false),
      };
    }
    case 'branch-create':
    case 'branch-switch':
    case 'branch-delete':
      return { kind, name: validateBranchName(fieldOf(body, 'name')) };
    case 'stash-push': {
      const message = fieldOf(body, 'message');
      return {
        kind,
        message: message === undefined ? 'lazyfag stash' : validateMessage(message, false),
      };
    }
    case 'stash-pop':
    case 'stash-apply':
    case 'stash-drop':
      return { kind, index: validateStashIndex(fieldOf(body, 'index')) };
    case 'reset': {
      const mode = fieldOf(body, 'mode');
      if (mode !== 'soft' && mode !== 'mixed' && mode !== 'hard') {
        throw new InvalidOperation('a reset mode must be soft, mixed or hard');
      }
      const target = fieldOf(body, 'target');
      if (typeof target !== 'string' || !isGitObjectId(target)) {
        throw new InvalidOperation('a reset target must be a commit id');
      }
      return { kind, mode, target };
    }
    default:
      throw new InvalidOperation(`"${String(kind)}" is not a known operation`);
  }
}
