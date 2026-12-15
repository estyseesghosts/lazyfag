/**
 * Small JSON cache on disk. This is the only module in src that writes files
 * outside repositories; everything it writes stays under its own directory.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Typed key-value cache backed by one JSON file per key. */
export class JsonCache {
  constructor(private readonly directory: string) {}

  /**
   * Reads and validates one entry. An absent, unreadable or corrupt entry is
   * a cache miss, never an error: the cache is an optimization, never the
   * source of truth.
   */
  async get<T>(key: string, isValid: (value: unknown) => value is T): Promise<T | undefined> {
    const path = this.pathFor(key);
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch {
      return undefined;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      return isValid(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  /** Writes one entry atomically: a temporary file in the same directory, then rename. */
  async set(key: string, value: unknown): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(value), 'utf8');
    await rename(temporary, path);
  }

  private pathFor(key: string): string {
    return join(this.directory, `${key.replaceAll(/[^A-Za-z0-9._-]+/g, '_')}.json`);
  }
}
