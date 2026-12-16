/** The appearance preference: parsing, the cookie it is stored in, and the System default. */
import { describe, expect, test } from 'bun:test';
import {
  appearanceFromCookieHeader,
  appearanceSetCookie,
  parseAppearance,
} from '../../src/web/appearance.ts';

describe('parseAppearance', () => {
  test('accepts the three values and nothing else', () => {
    expect(parseAppearance('system')).toBe('system');
    expect(parseAppearance('light')).toBe('light');
    expect(parseAppearance('dark')).toBe('dark');
    expect(parseAppearance('Dark')).toBeNull();
    expect(parseAppearance('')).toBeNull();
    expect(parseAppearance(undefined)).toBeNull();
    expect(parseAppearance(3)).toBeNull();
  });
});

describe('appearanceFromCookieHeader', () => {
  test('reads the stored value among other cookies', () => {
    expect(appearanceFromCookieHeader('a=1; lazyfag-appearance=dark; b=2')).toBe('dark');
    expect(appearanceFromCookieHeader('lazyfag-appearance=light')).toBe('light');
  });

  test('falls back to System with no cookie, an unknown value or a similar name', () => {
    expect(appearanceFromCookieHeader(null)).toBe('system');
    expect(appearanceFromCookieHeader('a=1')).toBe('system');
    expect(appearanceFromCookieHeader('lazyfag-appearance=purple')).toBe('system');
    expect(appearanceFromCookieHeader('x-lazyfag-appearance=dark')).toBe('system');
    expect(appearanceFromCookieHeader('lazyfag-appearance')).toBe('system');
  });
});

describe('appearanceSetCookie', () => {
  test('stores the value for a year on this site only', () => {
    const cookie = appearanceSetCookie('dark');
    expect(cookie.startsWith('lazyfag-appearance=dark;')).toBe(true);
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=31536000');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('HttpOnly');
  });
});
