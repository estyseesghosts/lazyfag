/** Plain-text formatting for the dashboard's scan line and cells. */
import { describe, expect, test } from 'bun:test';
import { formatSince } from '../../src/web/format.ts';

const MINUTE = 60_000;
const NOW = 1_000_000_000_000;

describe('formatSince', () => {
  test('reads minutes and hours, then falls back to days', () => {
    expect(formatSince(NOW - 10_000, NOW)).toBe('just now');
    expect(formatSince(NOW + 5_000, NOW)).toBe('just now');
    expect(formatSince(NOW - 3 * MINUTE, NOW)).toBe('3 min ago');
    expect(formatSince(NOW - 125 * MINUTE, NOW)).toBe('2 h ago');
    expect(formatSince(NOW - 3 * 24 * 60 * MINUTE, NOW)).toBe('3 days ago');
  });
});
