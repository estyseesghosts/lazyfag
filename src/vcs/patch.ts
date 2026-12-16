/**
 * Parsers for the git patch format, which git and `jj diff --git` both print,
 * and for name-status listings. Pure functions over text the caller already read.
 */
import type { ChangeState, DiffFile, DiffHunk, DiffLine, DiffListEntry } from '../domain/views.ts';

/** Limits applied while parsing a patch, so one huge file cannot flood a response. */
export interface PatchLimits {
  /** Lines kept across all hunks of one file. Further lines mark the file truncated. */
  readonly maxLines: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Maps a single name-status letter to a change state. Unknown letters count as modified. */
export function stateFromLetter(letter: string): ChangeState {
  switch (letter) {
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case 'T':
      return 'typechange';
    case 'U':
      return 'conflicted';
    default:
      return 'modified';
  }
}

/**
 * Parses `--name-status -z` output: NUL-separated fields, with two paths after
 * a rename or copy status. Returns entries in listing order.
 */
export function parseNameStatusZ(text: string): DiffListEntry[] {
  const fields = text.split('\0');
  if (fields[fields.length - 1] === '') {
    fields.pop();
  }
  const entries: DiffListEntry[] = [];
  let index = 0;
  while (index < fields.length) {
    const status = fields[index] ?? '';
    const letter = status.charAt(0);
    if (letter === 'R' || letter === 'C') {
      const oldPath = fields[index + 1] ?? '';
      const path = fields[index + 2] ?? '';
      entries.push({ path, oldPath, state: stateFromLetter(letter) });
      index += 3;
    } else {
      const path = fields[index + 1] ?? '';
      entries.push({ path, oldPath: null, state: stateFromLetter(letter) });
      index += 2;
    }
  }
  return entries;
}

/**
 * Reads a jj rename, either "old => new" or with the shared parts in braces,
 * as in "dir/{a.ts => b.ts}". Returns null for anything else.
 */
function parseJjRename(text: string): { readonly oldPath: string; readonly path: string } | null {
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(text);
  if (braced !== null) {
    const [, before = '', from = '', to = '', after = ''] = braced;
    return { oldPath: `${before}${from}${after}`, path: `${before}${to}${after}` };
  }
  const plain = /^(.*) => (.*)$/.exec(text);
  if (plain !== null) {
    const [, oldPath = '', path = ''] = plain;
    return { oldPath, path };
  }
  return null;
}

/** Parses `jj diff --summary` lines such as "M src/a.ts" and "R {old => new}". */
export function parseJjSummary(text: string): DiffListEntry[] {
  const entries: DiffListEntry[] = [];
  for (const line of text.split('\n')) {
    const letter = line.charAt(0);
    const rest = line.slice(2);
    if (line.charAt(1) !== ' ' || rest === '') {
      continue;
    }
    const renamed = letter === 'R' ? parseJjRename(rest) : null;
    if (renamed !== null) {
      entries.push({ path: renamed.path, oldPath: renamed.oldPath, state: 'renamed' });
      continue;
    }
    entries.push({ path: rest, oldPath: null, state: stateFromLetter(letter) });
  }
  return entries;
}

interface FileBuilder {
  path: string;
  oldPath: string | null;
  state: ChangeState;
  binary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  truncated: boolean;
  lineCount: number;
  currentLines: DiffLine[] | null;
  currentHeader: string;
  oldNo: number;
  newNo: number;
}

function pathFromHeader(line: string): string {
  const match = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
  return match?.[2] ?? line.slice('diff --git '.length);
}

function finishFile(builder: FileBuilder): DiffFile {
  if (builder.currentLines !== null) {
    builder.hunks.push({ header: builder.currentHeader, lines: builder.currentLines });
    builder.currentLines = null;
  }
  return {
    path: builder.path,
    oldPath: builder.oldPath,
    state: builder.state,
    binary: builder.binary,
    additions: builder.additions,
    deletions: builder.deletions,
    hunks: builder.hunks,
    truncated: builder.truncated,
  };
}

function newBuilder(line: string): FileBuilder {
  return {
    path: pathFromHeader(line),
    oldPath: null,
    state: 'modified',
    binary: false,
    additions: 0,
    deletions: 0,
    hunks: [],
    truncated: false,
    lineCount: 0,
    currentLines: null,
    currentHeader: '',
    oldNo: 0,
    newNo: 0,
  };
}

/** Applies one header line before the first hunk of a file. */
function applyHeader(builder: FileBuilder, line: string): void {
  if (line.startsWith('new file mode')) {
    builder.state = 'added';
  } else if (line.startsWith('deleted file mode')) {
    builder.state = 'deleted';
  } else if (line.startsWith('rename from ')) {
    builder.state = 'renamed';
    builder.oldPath = line.slice('rename from '.length);
  } else if (line.startsWith('copy from ')) {
    builder.state = 'copied';
    builder.oldPath = line.slice('copy from '.length);
  } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
    builder.binary = true;
  }
}

/** Adds one hunk body line, keeping counts and line numbers. Lines past the limit mark the file truncated. */
function addBodyLine(builder: FileBuilder, line: string, limits: PatchLimits): void {
  const lines = builder.currentLines;
  if (lines === null) {
    return;
  }
  if (builder.lineCount >= limits.maxLines) {
    builder.truncated = true;
    return;
  }
  const marker = line.charAt(0);
  const text = line.slice(1);
  builder.lineCount += 1;
  if (marker === '+') {
    builder.additions += 1;
    lines.push({ kind: 'add', oldNo: null, newNo: builder.newNo, text });
    builder.newNo += 1;
  } else if (marker === '-') {
    builder.deletions += 1;
    lines.push({ kind: 'del', oldNo: builder.oldNo, newNo: null, text });
    builder.oldNo += 1;
  } else if (marker === ' ') {
    lines.push({ kind: 'context', oldNo: builder.oldNo, newNo: builder.newNo, text });
    builder.oldNo += 1;
    builder.newNo += 1;
  } else {
    lines.push({ kind: 'note', oldNo: null, newNo: null, text: line });
  }
}

/**
 * Parses a patch into files. Hunks keep their header, and each line knows its
 * line numbers on both sides. Lines past the limit are dropped and the file is
 * marked truncated, so a generated file cannot exhaust memory.
 */
export function parsePatch(text: string, limits: PatchLimits): DiffFile[] {
  const files: DiffFile[] = [];
  let builder: FileBuilder | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      if (builder !== null) {
        files.push(finishFile(builder));
      }
      builder = newBuilder(line);
      continue;
    }
    if (builder === null) {
      continue;
    }
    const hunk = HUNK_HEADER.exec(line);
    if (hunk !== null) {
      if (builder.currentLines !== null) {
        builder.hunks.push({ header: builder.currentHeader, lines: builder.currentLines });
      }
      builder.currentHeader = line;
      builder.currentLines = [];
      builder.oldNo = Number(hunk[1]);
      builder.newNo = Number(hunk[2]);
      continue;
    }
    if (builder.currentLines === null) {
      applyHeader(builder, line);
    } else {
      addBodyLine(builder, line, limits);
    }
  }
  if (builder !== null) {
    files.push(finishFile(builder));
  }
  return files;
}
