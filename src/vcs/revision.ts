/**
 * Validation of revision ids before they reach a command line. A value that
 * fails is never passed on, so a id cannot be read as an option or a revset.
 */

/** A git object id, abbreviated or full: lowercase hex, 4 to 64 characters. */
export function isGitObjectId(value: string): boolean {
  return /^[0-9a-f]{4,64}$/.test(value);
}

/** A jj commit id, abbreviated or full: lowercase hex, 8 to 128 characters. */
export function isJjCommitId(value: string): boolean {
  return /^[0-9a-f]{8,128}$/.test(value);
}

/** A jj change id, abbreviated or full: the letters k to z, 8 to 128 characters. */
export function isJjChangeId(value: string): boolean {
  return /^[k-z]{8,128}$/.test(value);
}
