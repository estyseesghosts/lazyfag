/**
 * Mutating HTTP routes. Every one is POST, checked for origin, JSON body and
 * the CSRF token before it runs. Repository changes go through the write
 * gateway; the one preference route changes only a cookie. GET never reaches
 * this module.
 */
import type { Repo } from '../domain/repo.ts';
import { CommandFailure } from '../vcs/exec.ts';
import { appearanceSetCookie, parseAppearance } from '../web/appearance.ts';
import { InvalidOperation, parseDescriptor } from '../writes/descriptors.ts';
import { isJjKind, parseJjDescriptor } from '../writes/jjDescriptors.ts';
import { RefusedOperation, StaleOperation } from '../writes/operations.ts';
import { sanitizeFailureReason } from '../writes/reason.ts';
import { jsonResponse, textResponse } from './respond.ts';
import { mutationAllowed } from './security.ts';
import type { AppState } from './state.ts';

/** Largest request body accepted by a mutating route, in bytes. */
const MAX_BODY_BYTES = 128 * 1024;

/** Mutating paths the server knows. Any other POST is a 404 or 405, never a write. */
export const WRITE_ROUTES: readonly RegExp[] = [
  /^\/api\/repos\/([^/]+)\/operations$/,
  /^\/api\/repos\/([^/]+)\/undo$/,
  /^\/api\/monitor\/(rescan|measure|build-dirs)$/,
  /^\/api\/preferences\/appearance$/,
];

/** True when the path is a known mutating route, whatever the repository. */
export function isWritePath(pathname: string): boolean {
  return WRITE_ROUTES.some((pattern) => pattern.test(pathname));
}

async function readJsonBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new InvalidOperation('the request body is too large');
  }
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new InvalidOperation('the request body is too large');
  }
  if (text.trim() === '') {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InvalidOperation('the request body is not valid JSON');
  }
}

function findRepo(state: AppState, id: string): Repo | undefined {
  return state.monitor.repoList().find((repo) => repo.id === id);
}

function kindOf(operation: unknown): unknown {
  return typeof operation === 'object' && operation !== null && 'kind' in operation
    ? operation.kind
    : undefined;
}

function confirmationOf(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('confirmation' in body)) {
    return undefined;
  }
  const value = body.confirmation;
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || value.length > 100) {
    throw new InvalidOperation('a confirmation must be a token string');
  }
  return value;
}

/**
 * Maps a failure to its HTTP status. Bad input is a 400. Refusals, stale
 * state and a git or jj command that exited non-zero are 409: the repository
 * said no, and its reason, sanitized, goes to the notice. Anything else is a
 * 500 with a generic message, and the detail goes to the warnings only.
 */
export function failureResponse(error: unknown, state: AppState): Response {
  if (error instanceof InvalidOperation) {
    return jsonResponse({ error: error.message }, 400);
  }
  if (error instanceof StaleOperation || error instanceof RefusedOperation) {
    return jsonResponse({ error: error.message }, 409);
  }
  if (error instanceof CommandFailure) {
    return jsonResponse({ error: sanitizeFailureReason(error.message) }, 409);
  }
  const detail = error instanceof Error ? error.message : String(error);
  state.warnings.push(`write failed: ${sanitizeFailureReason(detail)}`);
  return jsonResponse({ error: 'The write failed. See the journal for details.' }, 500);
}

async function repoWrite(
  request: Request,
  state: AppState,
  repoId: string,
  action: 'operations' | 'undo',
): Promise<Response> {
  const repo = findRepo(state, repoId);
  if (repo === undefined) {
    return textResponse('Not found', 404);
  }
  try {
    const body = await readJsonBody(request);
    if (action === 'undo') {
      return jsonResponse(await state.gateway.undo(repo));
    }
    const operation =
      typeof body === 'object' && body !== null && 'operation' in body ? body.operation : undefined;
    if (isJjKind(kindOf(operation))) {
      const descriptor = parseJjDescriptor(operation);
      return jsonResponse(await state.gateway.executeJj(repo, descriptor, confirmationOf(body)));
    }
    const descriptor = parseDescriptor(operation);
    const outcome = await state.gateway.execute(repo, descriptor, confirmationOf(body));
    return jsonResponse(outcome);
  } catch (error) {
    return failureResponse(error, state);
  } finally {
    // A write may have changed refs, the index or the working copy, even when it failed part way.
    // The refresh only queues the figure jobs, so the reply waits for the queueing and not for the reads.
    try {
      await state.monitor.refreshRepo(repo.id);
    } catch (error) {
      state.warnings.push(
        `refresh after write failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** Stores the Appearance choice in a cookie, so every later page renders with it. */
async function setAppearance(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody(request);
    const value =
      typeof body === 'object' && body !== null && 'appearance' in body
        ? body.appearance
        : undefined;
    const appearance = parseAppearance(value);
    if (appearance === null) {
      throw new InvalidOperation('appearance must be system, light or dark');
    }
    return jsonResponse({ appearance }, 200, { 'Set-Cookie': appearanceSetCookie(appearance) });
  } catch (error) {
    if (error instanceof InvalidOperation) {
      return jsonResponse({ error: error.message }, 400);
    }
    throw error;
  }
}

function monitorAction(state: AppState, action: string): Response {
  if (action === 'rescan') {
    state.monitor.requestScan();
  } else if (action === 'measure') {
    state.monitor.requestMeasure();
  } else {
    state.monitor.requestBuildFolders();
  }
  return jsonResponse({ queued: action }, 202);
}

/**
 * Handles one POST request. Origin, JSON content type and CSRF token are
 * checked first, so a forged request is refused before any body is read.
 */
export async function handleWrite(request: Request, url: URL, state: AppState): Promise<Response> {
  const port = state.config.port;
  const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  if (!mutationAllowed(request, origins, state.csrfToken)) {
    return textResponse('Forbidden', 403);
  }
  const operations = /^\/api\/repos\/([^/]+)\/operations$/.exec(url.pathname);
  if (operations !== null) {
    return repoWrite(request, state, decodeURIComponent(operations[1] ?? ''), 'operations');
  }
  const undo = /^\/api\/repos\/([^/]+)\/undo$/.exec(url.pathname);
  if (undo !== null) {
    return repoWrite(request, state, decodeURIComponent(undo[1] ?? ''), 'undo');
  }
  if (url.pathname === '/api/preferences/appearance') {
    return setAppearance(request);
  }
  const monitor = /^\/api\/monitor\/(rescan|measure|build-dirs)$/.exec(url.pathname);
  if (monitor !== null) {
    return monitorAction(state, monitor[1] ?? '');
  }
  return textResponse('Not found', 404);
}
