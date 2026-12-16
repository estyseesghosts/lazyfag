/**
 * Raw patch parsing for hunk-level staging. Unlike the display parser in
 * patch.ts, this keeps every line exactly as git printed it, so a selected
 * hunk can be rebuilt into a patch that `git apply` accepts. Pure functions.
 */
import { createHash } from 'node:crypto';

/** One hunk as git printed it, with a content id the client echoes back. */
export interface RawHunk {
  /** SHA-256 over the hunk's header and body. Stable while the hunk's text is unchanged. */
  readonly id: string;
  /** The "@@ ... @@" header line. */
  readonly header: string;
  /** Header line plus body lines, joined with newlines and terminated by one newline. */
  readonly text: string;
  /** Number of "+" lines. */
  readonly additions: number;
  /** Number of "-" lines. */
  readonly deletions: number;
}

/** One file of a raw patch: its preamble lines and its hunks. */
export interface RawFilePatch {
  /** Every line before the first hunk, such as diff --git, index, --- and +++. */
  readonly preamble: string;
  readonly hunks: readonly RawHunk[];
  /** True when git reported no text hunks (binary, mode-only, or empty). */
  readonly binary: boolean;
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;

/** Hashes one hunk's header and body into its content id. */
export function hunkIdOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Splits one file's patch into its preamble and hunks. The input must be the
 * output of `git diff` for exactly one path, with no color or external tools.
 */
export function parseRawFilePatch(patch: string): RawFilePatch {
  const lines = patch.split('\n');
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  const preamble: string[] = [];
  const hunks: RawHunk[] = [];
  let current: string[] | null = null;
  let header = '';
  const finish = (): void => {
    if (current === null) {
      return;
    }
    const text = `${current.join('\n')}\n`;
    let additions = 0;
    let deletions = 0;
    for (const line of current.slice(1)) {
      if (line.startsWith('+')) {
        additions += 1;
      } else if (line.startsWith('-')) {
        deletions += 1;
      }
    }
    hunks.push({ id: hunkIdOf(text), header, text, additions, deletions });
    current = null;
  };
  for (const line of lines) {
    if (HUNK_HEADER.test(line)) {
      finish();
      current = [line];
      header = line;
      continue;
    }
    if (current === null) {
      preamble.push(line);
    } else {
      current.push(line);
    }
  }
  finish();
  const preambleText = preamble.join('\n');
  return {
    preamble: preambleText === '' ? '' : `${preambleText}\n`,
    hunks,
    binary: hunks.length === 0 && /^Binary files |^GIT binary patch/m.test(preambleText),
  };
}

/**
 * Builds a patch that applies the chosen hunks of one file. The preamble is
 * kept, so the result names the same path. Returns null when no hunk is chosen.
 */
export function buildPatch(file: RawFilePatch, chosen: readonly RawHunk[]): string | null {
  if (chosen.length === 0) {
    return null;
  }
  return `${file.preamble}${chosen.map((hunk) => hunk.text).join('')}`;
}
