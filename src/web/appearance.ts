/**
 * The appearance preference: System, Light or Dark. It lives in a cookie, so
 * the server can render data-appearance on the first paint with no flash.
 * System, the default, follows prefers-color-scheme. Pure functions only; the
 * route that sets the cookie is in src/server/writeRoutes.ts.
 */

/** The three values the Appearance control offers, in the order it shows them. */
export const APPEARANCES = ['system', 'light', 'dark'] as const;

/** One appearance value. */
export type Appearance = (typeof APPEARANCES)[number];

/** Name of the cookie that stores the choice. */
export const APPEARANCE_COOKIE = 'lazyfag-appearance';

/** Lifetime of the cookie, in seconds: one year. */
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** Reads a value from a request, returning null for anything that is not one of the three. */
export function parseAppearance(value: unknown): Appearance | null {
  return APPEARANCES.find((item) => item === value) ?? null;
}

/** The appearance a Cookie header holds, or System when it holds none or an unknown value. */
export function appearanceFromCookieHeader(header: string | null): Appearance {
  if (header === null) {
    return 'system';
  }
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1) {
      continue;
    }
    if (pair.slice(0, separator).trim() === APPEARANCE_COOKIE) {
      return parseAppearance(pair.slice(separator + 1).trim()) ?? 'system';
    }
  }
  return 'system';
}

/** The Set-Cookie value that stores one appearance for a year, for this site only. */
export function appearanceSetCookie(appearance: Appearance): string {
  return `${APPEARANCE_COOKIE}=${appearance}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Strict; HttpOnly`;
}
