/** Request checks applied before any route runs. */
import { timingSafeEqual } from 'node:crypto';

/** True when the Host header names the local address the server listens on. */
export function hostAllowed(request: Request, allowedHosts: readonly string[]): boolean {
  const host = request.headers.get('host');
  return host !== null && allowedHosts.includes(host);
}

/** Rejects cross-site requests when the browser tells us where they came from. */
export function fetchSiteAllowed(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  return site === null || site === 'same-origin' || site === 'none';
}

/** True when the method is one of the allowed ones. */
export function methodAllowed(request: Request, allowed: readonly string[]): boolean {
  return allowed.includes(request.method);
}

/**
 * Checks a mutating request: an allowed Origin, a JSON body, and the per-process
 * CSRF token in X-CSRF-Token. Every check fails closed; the token comparison is
 * constant-time.
 */
export function mutationAllowed(
  request: Request,
  allowedOrigins: readonly string[],
  csrfToken: string,
): boolean {
  const origin = request.headers.get('origin');
  if (origin === null || !allowedOrigins.includes(origin)) {
    return false;
  }
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^application\/json(;|$)/.test(contentType)) {
    return false;
  }
  const supplied = request.headers.get('x-csrf-token') ?? '';
  const expected = Buffer.from(csrfToken, 'utf8');
  const actual = Buffer.from(supplied, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
