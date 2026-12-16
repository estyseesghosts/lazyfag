/**
 * Turns the stderr of a refused git or jj command into a short, safe sentence
 * for the notice and the journal. The reason may carry a remote URL with
 * credentials, so URLs go through the same redaction the remote list uses,
 * and token-shaped strings are masked before anything else.
 */
import { redactUrl } from '../vcs/remote.ts';

/** Longest reason shown to the user, in characters. Longer output is cut with an ellipsis. */
export const MAX_REASON_CHARS = 400;

/** A terminal colour or cursor sequence: ESC, a bracket, parameters, then a final byte. */
const ESCAPE_SEQUENCE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
const URL_PATTERN = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"<>]+/g;
const TOKEN_PATTERN = /\b(?:gh[pousr]_|github_pat_|glpat-)[A-Za-z0-9_]{12,}/g;

/** Keeps printable characters and line feeds; drops every other control character. */
function isPrintableOrNewline(character: string): boolean {
  const code = character.charCodeAt(0);
  return character === '\n' || (code > 0x1f && code !== 0x7f);
}

/**
 * Returns one line of text that is safe to show. Terminal colour codes and
 * control characters are removed, every URL loses its userinfo, tokens are
 * masked, and the result is capped at MAX_REASON_CHARS.
 */
export function sanitizeFailureReason(text: string): string {
  const plain = Array.from(text.replace(ESCAPE_SEQUENCE, ''))
    .filter((character) => isPrintableOrNewline(character))
    .join('');
  const redacted = plain
    .replace(URL_PATTERN, (url) => redactUrl(url))
    .replace(TOKEN_PATTERN, '[redacted]');
  const oneLine = redacted
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ');
  if (oneLine.length <= MAX_REASON_CHARS) {
    return oneLine;
  }
  return `${oneLine.slice(0, MAX_REASON_CHARS - 3)}...`;
}
