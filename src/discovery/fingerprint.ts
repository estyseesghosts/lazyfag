/** Cheap change fingerprints for repository state, used as cache keys. */
import { lstat, readdir } from 'node:fs/promises';

/**
 * Fingerprints the given paths by mtime, size and (for directories) entry
 * names. A missing path is part of the fingerprint rather than an error.
 */
export async function fingerprintPaths(paths: readonly string[]): Promise<string> {
  const entries: string[] = [];
  for (const path of paths) {
    try {
      const info = await lstat(path);
      entries.push(`${path}:${info.mtimeMs}:${info.size}`);
      if (info.isDirectory()) {
        const names = await readdir(path);
        entries.push(...names.sort().map((name) => `${path}/${name}`));
      }
    } catch {
      entries.push(`${path}:missing`);
    }
  }
  return Bun.hash(entries.join('\n')).toString(16);
}
