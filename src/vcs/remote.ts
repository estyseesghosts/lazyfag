/** A remote as configured in git or jj, before any parsing. */
export interface RawRemote {
  readonly name: string;
  readonly url: string;
}

/** A remote URL broken into the pieces ownership and display need. */
export interface ParsedRemote {
  readonly host: string;
  readonly owner: string | null;
  readonly repo: string | null;
  /** The URL with any userinfo removed. */
  readonly displayUrl: string;
}

/** Removes userinfo from a remote URL so credentials never reach the page. */
export function redactUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed.includes('://')) {
    return trimmed.replace(/^(\w+:\/\/)[^/@]*@/, '$1');
  }
  return trimmed.replace(/^[^@/]+@/, '');
}

/**
 * Parses https, ssh, git and scp-style remote URLs into host and path parts.
 * Returns null for local paths and anything unparseable.
 */
export function parseRemoteUrl(url: string): ParsedRemote | null {
  const trimmed = url.trim();
  if (trimmed === '') {
    return null;
  }
  let host: string;
  let path: string;
  if (trimmed.includes('://')) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    host = parsed.hostname;
    path = parsed.pathname;
  } else {
    const match = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(trimmed);
    if (match === null) {
      return null;
    }
    host = match[1] ?? '';
    path = match[2] ?? '';
  }
  const segments = path
    .replace(/^\/+/, '')
    .replace(/\.git$/, '')
    .split('/')
    .filter((segment) => segment !== '');
  return {
    host,
    owner: segments[0] ?? null,
    repo: segments[1] ?? null,
    displayUrl: redactUrl(trimmed),
  };
}
