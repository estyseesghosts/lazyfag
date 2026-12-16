/**
 * Concurrency and confirmation primitives for the write gateway: a per-key
 * mutex and single-use, short-lived confirmation tokens bound to one exact
 * operation. Both are in memory; a restart invalidates every token, which is
 * the safe direction.
 */

/** How long a confirmation token stays valid, in milliseconds. */
export const TOKEN_TTL_MS = 120_000;

/** Serializes async work per key. Callers queue; nothing is dropped. */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  /** Runs the task after every earlier task with the same key has settled. */
  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.tails.set(key, tail);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.tails.get(key) === tail) {
        this.tails.delete(key);
      }
    }
  }
}

interface IssuedToken {
  readonly fingerprint: string;
  readonly expiresAt: number;
}

/** Issues and consumes confirmation tokens. A token works once, only for its fingerprint, and only until it expires. */
export class ConfirmationTokens {
  private readonly issued = new Map<string, IssuedToken>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly ttlMs: number = TOKEN_TTL_MS,
  ) {}

  /** Issues a token bound to one fingerprint of the exact operation and repository state. */
  issue(fingerprint: string): { readonly token: string; readonly expiresAt: number } {
    this.sweep();
    const token = crypto.randomUUID();
    const expiresAt = this.now() + this.ttlMs;
    this.issued.set(token, { fingerprint, expiresAt });
    return { token, expiresAt };
  }

  /**
   * Consumes a token. Returns false when it is unknown, reused, expired, or
   * bound to a different fingerprint. A token is removed whether or not it matches.
   */
  consume(token: string, fingerprint: string): boolean {
    const entry = this.issued.get(token);
    this.issued.delete(token);
    if (entry === undefined) {
      return false;
    }
    return entry.fingerprint === fingerprint && entry.expiresAt > this.now();
  }

  /** Number of tokens still held, for tests. */
  get size(): number {
    return this.issued.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const [token, entry] of this.issued) {
      if (entry.expiresAt <= now) {
        this.issued.delete(token);
      }
    }
  }
}
