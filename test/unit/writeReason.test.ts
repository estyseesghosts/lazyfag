/** Sanitizing a git or jj refusal reason before it reaches a notice or the journal. */
import { describe, expect, test } from 'bun:test';
import { MAX_REASON_CHARS, sanitizeFailureReason } from '../../src/writes/reason.ts';

describe('sanitizeFailureReason', () => {
  test('keeps a plain git reason as one line', () => {
    expect(sanitizeFailureReason("fatal: a branch named 'main' already exists\n")).toBe(
      "fatal: a branch named 'main' already exists",
    );
  });

  test('joins multi-line output and drops blank lines', () => {
    expect(sanitizeFailureReason('error: one\n\n  hint: two  \n')).toBe('error: one hint: two');
  });

  test('removes terminal colour codes and control characters', () => {
    expect(sanitizeFailureReason('\u001b[31merror:\u001b[0m bad\u0007 thing')).toBe(
      'error: bad thing',
    );
  });

  test('strips userinfo from every URL, using the remote redaction', () => {
    const text = sanitizeFailureReason(
      'fatal: unable to access https://octo:s3cret@github.com/owner/repo.git/',
    );
    expect(text).not.toContain('s3cret');
    expect(text).not.toContain('octo:');
    expect(text).toContain('github.com/owner/repo.git');
  });

  test('masks token-shaped strings', () => {
    const text = sanitizeFailureReason('remote: token ghp_abcdefghijklmnop1234 rejected');
    expect(text).not.toContain('ghp_abcdefghijklmnop1234');
    expect(text).toContain('[redacted]');
  });

  test('caps long output with an ellipsis and never exceeds the limit', () => {
    const text = sanitizeFailureReason('x'.repeat(5000));
    expect(text.length).toBe(MAX_REASON_CHARS);
    expect(text.endsWith('...')).toBe(true);
  });

  test('redacts a URL before the cap can cut it, so no userinfo survives truncation', () => {
    const filler = 'y'.repeat(MAX_REASON_CHARS - 10);
    const text = sanitizeFailureReason(`${filler} https://user:pw@host.example/path`);
    expect(text).not.toContain('pw@');
  });

  test('empty output gives an empty reason', () => {
    expect(sanitizeFailureReason('   \n  ')).toBe('');
  });
});
