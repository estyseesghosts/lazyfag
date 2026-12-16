/** The keybinding table: reserved keys, collisions, handler coverage, docs sync and the lazygit cross-check. */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FORBIDDEN_KEYS,
  isReservedChord,
  KEY_BINDINGS,
  type KeyBinding,
  SPACE_EXCEPTION_SCOPES,
} from '../../src/web/keybindings.ts';
import { renderKeybindingsMarkdown } from '../../src/web/keybindingsDoc.ts';

const ROOT = join(import.meta.dir, '..', '..');
const KEYS_JS = readFileSync(join(ROOT, 'src', 'web', 'public', 'keys.js'), 'utf8');
const LAZYGIT_CONFIG = join(
  ROOT,
  'private-gitignore',
  'lazygit',
  'pkg',
  'config',
  'user_config.go',
);

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

describe('keybinding table', () => {
  test('no binding uses a key the browser or host reserves, except plain Space in its one scope', () => {
    for (const binding of KEY_BINDINGS) {
      for (const key of binding.keys) {
        if (key === 'Space') {
          expect(SPACE_EXCEPTION_SCOPES).toContain(binding.scope);
          continue;
        }
        expect(FORBIDDEN_KEYS).not.toContain(key);
        expect(isReservedChord(key)).toBe(false);
      }
    }
  });

  test('the reserved-chord check rejects browser chords and allows the others', () => {
    for (const reserved of [
      'Ctrl+t',
      'Ctrl+W',
      'Meta+l',
      'Ctrl+Tab',
      'Alt+ArrowLeft',
      'Alt+Right',
    ]) {
      expect(isReservedChord(reserved)).toBe(true);
    }
    for (const allowed of ['Ctrl+Enter', 'Ctrl+j', 'Alt+x', 'Ctrl+Shift+Enter', 'a', 'Space']) {
      expect(isReservedChord(allowed)).toBe(false);
    }
  });

  test('two bindings in one scope never share a key, and global keys never clash with a scope', () => {
    const seen = new Map<string, KeyBinding>();
    for (const binding of KEY_BINDINGS) {
      for (const key of binding.keys) {
        const scopeKey = `${binding.scope}:${key}`;
        expect(seen.has(scopeKey)).toBe(false);
        seen.set(scopeKey, binding);
        if (binding.scope !== 'global') {
          expect(seen.has(`global:${key}`)).toBe(false);
        }
      }
    }
  });

  test('each binding has a description and a reference', () => {
    for (const binding of KEY_BINDINGS) {
      expect(binding.description.length).toBeGreaterThan(0);
      expect(binding.reference.length).toBeGreaterThan(0);
      expect(binding.keys.length).toBeGreaterThan(0);
    }
  });

  test('every key in the table is handled by keys.js', () => {
    for (const binding of KEY_BINDINGS) {
      for (const key of binding.keys) {
        expect(KEYS_JS).toContain(`'${key}'`);
      }
    }
  });

  test('docs/keybindings.md is the generated output of the table', () => {
    const file = readFileSync(join(ROOT, 'docs', 'keybindings.md'), 'utf8');
    expect(file).toBe(renderKeybindingsMarkdown());
  });

  const lazygitAvailable = existsSync(LAZYGIT_CONFIG);
  test.skipIf(!lazygitAvailable)(
    'every lazygit default cited in the table matches user_config.go',
    () => {
      const config = readFileSync(LAZYGIT_CONFIG, 'utf8');
      for (const binding of KEY_BINDINGS) {
        if (!binding.reference.includes('lazygit')) {
          continue;
        }
        for (const match of binding.reference.matchAll(/(\w+) "([^"]*)"/g)) {
          const [, name = '', key = ''] = match;
          const pattern = new RegExp(`\\b${name}:\\s+Keybinding\\{"${escapeRegex(key)}"\\}`);
          expect(pattern.test(config)).toBe(true);
        }
      }
    },
  );
});
