/** Request checks applied before any route runs. */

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
