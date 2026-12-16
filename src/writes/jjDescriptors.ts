/**
 * jj operation descriptors: what a jj write request asks for, validated on the
 * server before anything runs. Revisions are never revsets. They are one change
 * id, one commit id, `@` or `@-`, so a request cannot match more than the one
 * revision the user saw. Every descriptor carries the operation id the preview
 * was made against, and the gateway refuses to run when the repository has moved.
 */
import { InvalidOperation, validateMessage, validatePath } from './descriptors.ts';

/** How a rebase selects what it moves: one revision, its source subtree, or its whole branch. */
export type RebaseMode = 'revision' | 'source' | 'branch';

/** Every jj write the gateway understands. */
export type JjOperationDescriptor =
  | {
      readonly kind: 'jj-describe';
      readonly expectedOp: string;
      readonly revision: string;
      readonly message: string;
    }
  | {
      readonly kind: 'jj-new';
      readonly expectedOp: string;
      readonly revision: string;
      readonly message: string;
    }
  | {
      readonly kind: 'jj-commit';
      readonly expectedOp: string;
      readonly message: string;
      readonly paths: readonly string[] | null;
    }
  | {
      readonly kind: 'jj-squash';
      readonly expectedOp: string;
      readonly from: string;
      readonly into: string;
      readonly paths: readonly string[] | null;
    }
  | {
      readonly kind: 'jj-split';
      readonly expectedOp: string;
      readonly revision: string;
      readonly paths: readonly string[];
      readonly message: string;
    }
  | {
      readonly kind: 'jj-restore';
      readonly expectedOp: string;
      readonly from: string;
      readonly paths: readonly string[];
    }
  | { readonly kind: 'jj-abandon'; readonly expectedOp: string; readonly revision: string }
  | { readonly kind: 'jj-duplicate'; readonly expectedOp: string; readonly revision: string }
  | {
      readonly kind: 'jj-rebase';
      readonly expectedOp: string;
      readonly mode: RebaseMode;
      readonly revision: string;
      readonly onto: string | null;
      readonly after: string | null;
      readonly before: string | null;
    }
  | {
      readonly kind: 'jj-bookmark-create';
      readonly expectedOp: string;
      readonly name: string;
      readonly revision: string;
    }
  | {
      readonly kind: 'jj-bookmark-set';
      readonly expectedOp: string;
      readonly name: string;
      readonly revision: string;
    }
  | { readonly kind: 'jj-bookmark-delete'; readonly expectedOp: string; readonly name: string }
  | {
      readonly kind: 'jj-workspace-add';
      readonly expectedOp: string;
      readonly path: string;
      readonly name: string;
    }
  | { readonly kind: 'jj-workspace-forget'; readonly expectedOp: string; readonly name: string }
  | { readonly kind: 'jj-op-restore'; readonly expectedOp: string; readonly operation: string };

/** Kinds the jj parser understands, for the request router and the tests. */
export const JJ_OPERATION_KINDS: readonly JjOperationDescriptor['kind'][] = [
  'jj-describe',
  'jj-new',
  'jj-commit',
  'jj-squash',
  'jj-split',
  'jj-restore',
  'jj-abandon',
  'jj-duplicate',
  'jj-rebase',
  'jj-bookmark-create',
  'jj-bookmark-set',
  'jj-bookmark-delete',
  'jj-workspace-add',
  'jj-workspace-forget',
  'jj-op-restore',
];

/** True for a request kind that belongs to the jj gateway. */
export function isJjKind(kind: unknown): boolean {
  return typeof kind === 'string' && kind.startsWith('jj-');
}

/**
 * Operations that are destructive: the red sheet, and a token. Restoring paths
 * drops the edits in @ for those paths, the same loss as git's discard, so it
 * is destructive even though the operation log can bring the edits back.
 */
export function isJjDestructive(descriptor: JjOperationDescriptor): boolean {
  switch (descriptor.kind) {
    case 'jj-restore':
    case 'jj-abandon':
    case 'jj-bookmark-delete':
    case 'jj-workspace-forget':
    case 'jj-op-restore':
      return true;
    default:
      return false;
  }
}

/** Operations that need a confirmation token before they run: rewrites of other changes and destructive ones. */
export function requiresJjConfirmation(descriptor: JjOperationDescriptor): boolean {
  return descriptor.kind === 'jj-rebase' || isJjDestructive(descriptor);
}

/** Accepts a revision the user can see: `@`, `@-`, a change id (lowercase letters) or a commit id (hex). */
export function validateRevision(value: unknown): string {
  if (typeof value !== 'string') {
    throw new InvalidOperation('a revision must be a string');
  }
  if (value === '@' || value === '@-') {
    return value;
  }
  if (/^[k-z]{8,64}$/.test(value) || /^[0-9a-f]{8,128}$/.test(value)) {
    return value;
  }
  throw new InvalidOperation(`"${value}" is not a change id, a commit id, @ or @-`);
}

/** Accepts an operation id: a hex digest, full or short. */
export function validateOperationId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8,128}$/.test(value)) {
    throw new InvalidOperation('an operation id must be a hex digest');
  }
  return value;
}

/** Accepts a jj bookmark name: letters, digits and the separators jj allows, no revset syntax. */
export function validateBookmarkName(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) {
    throw new InvalidOperation('a bookmark name must be 1 to 200 characters');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) || value.includes('..') || value.endsWith('/')) {
    throw new InvalidOperation(`"${value}" is not a valid bookmark name`);
  }
  return value;
}

/** Accepts a workspace name, the same shape as a bookmark name without slashes. */
export function validateWorkspaceName(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) {
    throw new InvalidOperation(
      'a workspace name is 1 to 64 letters, digits, dots, dashes or underscores',
    );
  }
  return value;
}

function paths(value: unknown, required: boolean): string[] | null {
  if (value === undefined || value === null) {
    if (required) {
      throw new InvalidOperation('name at least one path');
    }
    return null;
  }
  if (!Array.isArray(value) || value.length > 500 || (required && value.length === 0)) {
    throw new InvalidOperation('paths must be a list of at most 500 entries');
  }
  const unknownValues: unknown[] = value;
  const checked = unknownValues.map((path) => {
    const valid = validatePath(path);
    if (valid.startsWith('-')) {
      throw new InvalidOperation(`"${valid}" must not start with a dash`);
    }
    return valid;
  });
  if (new Set(checked).size !== checked.length) {
    throw new InvalidOperation('the same path appears twice');
  }
  return checked;
}

function rebaseMode(value: unknown): RebaseMode {
  if (value === 'revision' || value === 'source' || value === 'branch') {
    return value;
  }
  throw new InvalidOperation('a rebase mode must be revision, source or branch');
}

function optionalRevision(value: unknown): string | null {
  return value === undefined || value === null ? null : validateRevision(value);
}

/**
 * Parses an untrusted jj request body into a validated descriptor. Throws
 * InvalidOperation for anything outside the jj matrix.
 */
export function parseJjDescriptor(input: unknown): JjOperationDescriptor {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new InvalidOperation('the request body must be an object');
  }
  const body: Readonly<Record<string, unknown>> = input as Readonly<Record<string, unknown>>;
  const kind = body.kind;
  const expectedOp = validateOperationId(body.expectedOp);
  switch (kind) {
    case 'jj-describe':
      return {
        kind,
        expectedOp,
        revision: validateRevision(body.revision),
        message: validateMessage(body.message, false),
      };
    case 'jj-new':
      // An empty message is valid for new: the log's New action starts an undescribed change, as jj does.
      return {
        kind,
        expectedOp,
        revision: validateRevision(body.revision),
        message: validateMessage(body.message, true),
      };
    case 'jj-commit':
      return {
        kind,
        expectedOp,
        message: validateMessage(body.message, false),
        paths: paths(body.paths, false),
      };
    case 'jj-squash':
      return {
        kind,
        expectedOp,
        from: validateRevision(body.from),
        into: validateRevision(body.into),
        paths: paths(body.paths, false),
      };
    case 'jj-split':
      return {
        kind,
        expectedOp,
        revision: validateRevision(body.revision),
        paths: paths(body.paths, true) ?? [],
        message: validateMessage(body.message, false),
      };
    case 'jj-restore':
      return {
        kind,
        expectedOp,
        from: validateRevision(body.from),
        paths: paths(body.paths, true) ?? [],
      };
    case 'jj-abandon':
    case 'jj-duplicate':
      return { kind, expectedOp, revision: validateRevision(body.revision) };
    case 'jj-rebase': {
      const onto = optionalRevision(body.onto);
      const after = optionalRevision(body.after);
      const before = optionalRevision(body.before);
      if (onto === null && after === null && before === null) {
        throw new InvalidOperation('a rebase needs a destination: onto, after or before');
      }
      return {
        kind,
        expectedOp,
        mode: rebaseMode(body.mode),
        revision: validateRevision(body.revision),
        onto,
        after,
        before,
      };
    }
    case 'jj-bookmark-create':
    case 'jj-bookmark-set':
      return {
        kind,
        expectedOp,
        name: validateBookmarkName(body.name),
        revision: validateRevision(body.revision),
      };
    case 'jj-bookmark-delete':
      return { kind, expectedOp, name: validateBookmarkName(body.name) };
    case 'jj-workspace-add': {
      const path = body.path;
      if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) {
        throw new InvalidOperation('a workspace path must be absolute');
      }
      return { kind, expectedOp, path, name: validateWorkspaceName(body.name) };
    }
    case 'jj-workspace-forget':
      return { kind, expectedOp, name: validateWorkspaceName(body.name) };
    case 'jj-op-restore':
      return { kind, expectedOp, operation: validateOperationId(body.operation) };
    default:
      throw new InvalidOperation(`"${String(kind)}" is not a known jj operation`);
  }
}
