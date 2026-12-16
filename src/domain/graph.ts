/**
 * Lane layout for a commit graph, the pure half of the log view. Commits must
 * arrive in topological order, children before parents, newest first. Each row
 * says which lane holds the commit and how the lanes around it join or split.
 */
import type { GraphRow, GraphSegment } from './views.ts';

/** A commit as the layout needs it: its id and its parent ids, first parent first. */
export interface GraphCommit {
  readonly id: string;
  readonly parents: readonly string[];
}

/** Lanes are slots that hold the id of the commit each one is waiting for. */
type Lanes = (string | null)[];

function placeCommit(lanes: Lanes, id: string): number {
  const waiting = lanes.indexOf(id);
  if (waiting !== -1) {
    return waiting;
  }
  const free = lanes.indexOf(null);
  return free === -1 ? lanes.length : free;
}

function trimTrailingEmpty(lanes: Lanes): void {
  while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
    lanes.pop();
  }
}

/**
 * Lays out one commit. Returns its row and the lanes the next commit sees.
 * The commit's first parent continues its lane; other parents join the lane
 * they already have, or open a free one.
 */
function layoutRow(before: Lanes, commit: GraphCommit): { row: GraphRow; after: Lanes } {
  const column = placeCommit(before, commit.id);
  const segments: GraphSegment[] = [];
  const after: Lanes = [...before];

  // Lanes that were waiting for this commit converge on it. The commit's own lane gets an
  // 'in' too: without it the line from the row above never reaches the node, and a
  // straight history draws only stubs below each dot.
  for (let lane = 0; lane < before.length; lane += 1) {
    if (before[lane] === commit.id) {
      after[lane] = null;
      segments.push({ kind: 'in', from: lane, to: column });
    } else if (before[lane] !== null) {
      segments.push({ kind: 'pass', from: lane, to: lane });
    }
  }

  // The first parent keeps this lane unless another lane already waits for it.
  const [firstParent, ...otherParents] = commit.parents;
  if (firstParent !== undefined) {
    const waiting = after.indexOf(firstParent);
    if (waiting === -1) {
      after[column] = firstParent;
      segments.push({ kind: 'out', from: column, to: column });
    } else {
      segments.push({ kind: 'out', from: column, to: waiting });
    }
  }
  for (const parent of otherParents) {
    const waiting = after.indexOf(parent);
    if (waiting !== -1) {
      segments.push({ kind: 'out', from: column, to: waiting });
      continue;
    }
    const free = after.indexOf(null);
    const lane = free === -1 ? after.length : free;
    after[lane] = parent;
    segments.push({ kind: 'out', from: column, to: lane });
  }

  trimTrailingEmpty(after);
  const width = Math.max(before.length, after.length, column + 1);
  return { row: { column, width, segments }, after };
}

/** Computes the graph row of every commit, in the order given. */
export function layoutGraph(commits: readonly GraphCommit[]): GraphRow[] {
  let lanes: Lanes = [];
  const rows: GraphRow[] = [];
  for (const commit of commits) {
    const { row, after } = layoutRow(lanes, commit);
    rows.push(row);
    lanes = after;
  }
  return rows;
}
