/**
 * Small JSON cache on disk. This is the only module in src that writes files
 * outside repositories; everything it writes stays under its own directory.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

interface StoredEntry {
  readonly key: string;
  readonly value: unknown;
}

function isStoredEntry(value: unknown): value is StoredEntry {
  return typeof value === 'object' && value !== null && 'key' in value && 'value' in value;
}

/**
 * Typed key-value cache backed by one JSON file per key. File names are a
 * SHA-256 of the key, so keys that differ only in punctuation cannot collide,
 * and each file records its own key so a misplaced entry is still a miss.
 */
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
      if (!isStoredEntry(parsed) || parsed.key !== key) {
        return undefined;
      }
      return isValid(parsed.value) ? parsed.value : undefined;
    } catch {
      return undefined;
    }
  }

  /** Writes one entry atomically: a temporary file in the same directory, then rename. */
  async set(key: string, value: unknown): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    const entry: StoredEntry = { key, value };
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(entry), 'utf8');
    await rename(temporary, path);
  }

  private pathFor(key: string): string {
    const digest = createHash('sha256').update(key, 'utf8').digest('hex');
    return join(this.directory, `${digest}.json`);
  }
}
