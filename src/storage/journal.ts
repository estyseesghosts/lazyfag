/**
 * Operation journal: one JSON file per write, written before the write runs
 * and completed afterwards. Unlike the cache, the journal is the record of
 * what happened, so a corrupt entry is reported, not silently skipped.
 */
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Repository state the journal records: where HEAD points, its commit, and the index tree. */
export interface JournalSnapshot {
  /** Full commit id HEAD resolves to, null when the branch is unborn. */
  readonly head: string | null;
  /** Branch name HEAD names, null when detached. */
  readonly branch: string | null;
  /** Tree id of the index, null when it cannot be written (for example with conflicts). */
  readonly indexTree: string | null;
}

/** Data the undo path needs beyond HEAD and the index. */
export type JournalBackup =
  | { readonly kind: 'none' }
  | { readonly kind: 'stash'; readonly commit: string }
  | { readonly kind: 'patch'; readonly text: string }
  | { readonly kind: 'branch'; readonly name: string; readonly commit: string };

/** Lifecycle of one journal entry. */
export type JournalStatus = 'pending' | 'succeeded' | 'failed' | 'undone';

/**
 * What a jj operation records beyond the git snapshot: the operation id before and after it, and the
 * conflicts it created. Git entries have none of this.
 */
export interface JournalJjDetail {
  /** Operation id the repository was on right before the operation ran. */
  readonly beforeOperation: string;
  /** Operation id after the operation, null when jj did not report one. */
  readonly afterOperation: string | null;
  /** Change ids that had no conflict before and have one now. */
  readonly newConflicts: readonly string[];
}

/** One journal entry. */
export interface JournalEntry {
  readonly id: string;
  readonly status: JournalStatus;
  readonly kind: string;
  readonly description: string;
  readonly repoId: string;
  readonly worktreePath: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  /** Every git command the operation ran, as argv without the global options. */
  readonly commands: readonly (readonly string[])[];
  /** The request parameters, exactly as validated. */
  readonly params: Readonly<Record<string, unknown>>;
  readonly before: JournalSnapshot | null;
  readonly after: JournalSnapshot | null;
  readonly backup: JournalBackup;
  /** Id of the entry this one undoes, for undo entries. */
  readonly undoes: string | null;
  readonly error: string | null;
  /** Present only for jj operations, which record operation ids instead of a git snapshot. */
  readonly jj?: JournalJjDetail;
}

interface JournalFile {
  readonly entry: JournalEntry;
}

function isJournalEntry(value: unknown): value is JournalEntry {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'status' in value &&
    'kind' in value &&
    'repoId' in value
  );
}

/** Append-style store of journal entries, one file per entry. */
export class JournalStore {
  constructor(private readonly directory: string) {}

  /** Writes an entry atomically: a temporary file in the same directory, then rename. */
  async write(entry: JournalEntry): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const path = this.pathFor(entry);
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    const file: JournalFile = { entry };
    await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    await rename(temporary, path);
  }

  /** Reads every entry, oldest first. Unreadable files are returned as problems, never dropped. */
  async readAll(): Promise<{ entries: JournalEntry[]; problems: string[] }> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch {
      return { entries: [], problems: [] };
    }
    const entries: JournalEntry[] = [];
    const problems: string[] = [];
    for (const name of names.filter((item) => item.endsWith('.json')).sort()) {
      try {
        const parsed: unknown = JSON.parse(await readFile(join(this.directory, name), 'utf8'));
        const entry = (parsed as Partial<JournalFile>).entry;
        if (isJournalEntry(entry)) {
          entries.push(entry);
        } else {
          problems.push(`journal entry ${name} has no entry`);
        }
      } catch (error) {
        problems.push(
          `journal entry ${name} is unreadable: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return { entries, problems };
  }

  private pathFor(entry: JournalEntry): string {
    const stamp = entry.startedAt.replace(/[^0-9A-Za-z]/g, '');
    return join(this.directory, `${stamp}-${entry.id}.json`);
  }
}
