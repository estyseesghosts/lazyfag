/** Lane layout for the log graph, checked on the shapes that matter: a line, a merge and a fork that rejoins. */
import { describe, expect, test } from 'bun:test';
import { type GraphCommit, layoutGraph } from '../../src/domain/graph.ts';

function commit(id: string, ...parents: string[]): GraphCommit {
  return { id, parents };
}

describe('layoutGraph', () => {
  test('a straight history stays in one lane', () => {
    const rows = layoutGraph([commit('c', 'b'), commit('b', 'a'), commit('a')]);
    expect(rows.map((row) => row.column)).toEqual([0, 0, 0]);
    expect(rows.map((row) => row.width)).toEqual([1, 1, 1]);
    // Each row draws the line from the row above into its node, then the line down to its parent.
    expect(rows[0]?.segments).toEqual([{ kind: 'out', from: 0, to: 0 }]);
    expect(rows[1]?.segments).toEqual([
      { kind: 'in', from: 0, to: 0 },
      { kind: 'out', from: 0, to: 0 },
    ]);
    expect(rows[2]?.segments).toEqual([{ kind: 'in', from: 0, to: 0 }]);
  });

  test('a merge opens a second lane for its second parent and joins it back', () => {
    // m merges b into a; both parents lead to the root r.
    const rows = layoutGraph([
      commit('m', 'a', 'b'),
      commit('a', 'r'),
      commit('b', 'r'),
      commit('r'),
    ]);
    expect(rows.map((row) => row.column)).toEqual([0, 0, 1, 0]);
    expect(rows[0]?.segments).toEqual([
      { kind: 'out', from: 0, to: 0 },
      { kind: 'out', from: 0, to: 1 },
    ]);
    // While a is drawn, lane 1 is still waiting for b and passes straight down.
    expect(rows[1]?.segments).toEqual([
      { kind: 'in', from: 0, to: 0 },
      { kind: 'pass', from: 1, to: 1 },
      { kind: 'out', from: 0, to: 0 },
    ]);
    // b rejoins the lane that already waits for the root.
    expect(rows[2]?.segments).toEqual([
      { kind: 'pass', from: 0, to: 0 },
      { kind: 'in', from: 1, to: 1 },
      { kind: 'out', from: 1, to: 0 },
    ]);
    expect(rows[3]?.segments).toEqual([{ kind: 'in', from: 0, to: 0 }]);
  });

  test('a history with no shared ancestor opens a second lane for its tip', () => {
    // x's lane still waits for base, so the unrelated tip y takes lane 1.
    const rows = layoutGraph([commit('x', 'base'), commit('y')]);
    expect(rows.map((row) => row.column)).toEqual([0, 1]);
    expect(rows.map((row) => row.width)).toEqual([1, 2]);
  });

  test('an empty history produces no rows', () => {
    expect(layoutGraph([])).toEqual([]);
  });
});
