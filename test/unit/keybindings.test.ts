/** The keybinding table: reserved keys, collisions, handler coverage, docs sync and the lazygit cross-check. */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FORBIDDEN_KEYS,
  isReservedChord,
  KEY_BINDINGS,
  type KeyVcs,
  SPACE_EXCEPTION_SCOPES,
} from '../../src/web/keybindings.ts';
import { renderKeybindingsMarkdown } from '../../src/web/keybindingsDoc.ts';

const ROOT = join(import.meta.dir, '..', '..');
const KEYS_JS = readFileSync(join(ROOT, 'src', 'web', 'public', 'keys.js'), 'utf8');
const LAZYJJ_KEYBINDINGS = join(ROOT, 'private-gitignore', 'lazyjj', 'docs', 'keybindings.md');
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

  test('two bindings clash only when they share a scope, a key and a repository kind, and no scope takes a global key', () => {
    // A git binding and a jj binding may use the same key in the same scope, because a repository is one kind or the other.
    const overlaps = (first: KeyVcs | undefined, second: KeyVcs | undefined): boolean =>
      first === undefined || second === undefined || first === second;
    for (const [index, first] of KEY_BINDINGS.entries()) {
      for (const second of KEY_BINDINGS.slice(index + 1)) {
        const sameScope = first.scope === second.scope;
        const globalWithScope = first.scope === 'global' || second.scope === 'global';
        if (!sameScope && !globalWithScope) {
          continue;
        }
        if (!overlaps(first.vcs, second.vcs)) {
          continue;
        }
        const shared = first.keys.filter((key) => second.keys.includes(key));
        expect({ first: first.action, second: second.action, shared }).toEqual({
          first: first.action,
          second: second.action,
          shared: [],
        });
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

  const lazyjjAvailable = existsSync(LAZYJJ_KEYBINDINGS);
  test.skipIf(!lazyjjAvailable)(
    "every lazyjj log-tab key cited in the table matches lazyjj's own defaults",
    () => {
      // lazyjj writes shift+d for D, so a capital letter is compared as shift plus its lower-case letter.
      const toLazyjj = (key: string): string =>
        key.length === 1 && key >= 'A' && key <= 'Z' ? `shift+${key.toLowerCase()}` : key;
      const lazyjjDoc = readFileSync(LAZYJJ_KEYBINDINGS, 'utf8');
      const logTab = lazyjjDoc.slice(lazyjjDoc.indexOf('[lazyjj.keybinds.log_tab]'));
      let checked = 0;
      for (const binding of KEY_BINDINGS) {
        const cited = /lazyjj log tab ([\w-]+) "([^"]*)"/.exec(binding.reference);
        if (cited === null) {
          continue;
        }
        const [, name = '', key = ''] = cited;
        expect(binding.keys).toContain(key);
        const match = new RegExp(`^${escapeRegex(name)} = "([^"]*)"`, 'm').exec(logTab);
        expect(match?.[1]).toBe(toLazyjj(key));
        checked += 1;
      }
      expect(checked).toBeGreaterThan(0);
    },
  );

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
