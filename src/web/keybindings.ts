/**
 * The keybinding table: the single source of truth for every key the web UI
 * handles. The help panel and docs/keybindings.md are both generated from it,
 * and public/keys.js dispatches on its action ids. Only bindings the UI
 * implements belong here.
 *
 * Vocabulary follows lazygit (private-gitignore/lazygit,
 * pkg/config/user_config.go, GetDefaultConfig) and lazyjj
 * (private-gitignore/lazyjj/docs/keybindings.md) where it is sane. Keys that
 * browsers reserve are never used; see FORBIDDEN_KEYS.
 */

/** Where a binding applies. "global" bindings work on every page. */
export type KeyScope = 'global' | 'dashboard' | 'window' | 'changes' | 'refs' | 'log' | 'diff';

/** One binding. `keys` are DOM KeyboardEvent.key values; `action` is the id keys.js dispatches on. */
export interface KeyBinding {
  readonly scope: KeyScope;
  readonly keys: readonly string[];
  readonly action: string;
  readonly description: string;
  /** Where the binding comes from: a lazygit or lazyjj default, or the design. */
  readonly reference: string;
}

/** Scope headings, in the order the help panel and the docs use them. */
export const SCOPE_TITLES: Readonly<Record<KeyScope, string>> = {
  global: 'Everywhere',
  dashboard: 'Dashboard',
  window: 'Repository window',
  log: 'Log',
  diff: 'Diff',
  changes: 'Changes',
  refs: 'Refs, branches and stashes',
};

/** Scopes in display order. */
export const SCOPE_ORDER: readonly KeyScope[] = [
  'global',
  'dashboard',
  'window',
  'changes',
  'refs',
  'log',
  'diff',
];

/** The table. Keep it sorted by scope, then by the order a reader scans it. */
export const KEY_BINDINGS: readonly KeyBinding[] = [
  {
    scope: 'global',
    keys: ['?'],
    action: 'help.toggle',
    description: 'Show or hide the keys for this screen',
    reference: 'lazygit OptionMenu "?"',
  },
  {
    scope: 'global',
    keys: ['Escape'],
    action: 'help.close',
    description: 'Close the help panel, or clear the filter',
    reference: 'lazygit Return "<esc>"',
  },
  {
    scope: 'global',
    keys: ['j', 'ArrowDown'],
    action: 'list.next',
    description: 'Move to the next row or item',
    reference: 'lazygit NextItemAlt "j" and NextItem "<down>"',
  },
  {
    scope: 'global',
    keys: ['k', 'ArrowUp'],
    action: 'list.previous',
    description: 'Move to the previous row or item',
    reference: 'lazygit PrevItemAlt "k" and PrevItem "<up>"',
  },
  {
    scope: 'dashboard',
    keys: ['/'],
    action: 'filter.focus',
    description: 'Focus the filter field',
    reference: 'lazygit StartSearch "/"',
  },
  {
    scope: 'window',
    keys: ['['],
    action: 'window.previousView',
    description: 'Show the previous view in the source list',
    reference: 'lazygit PrevTab "["',
  },
  {
    scope: 'window',
    keys: [']'],
    action: 'window.nextView',
    description: 'Show the next view in the source list',
    reference: 'lazygit NextTab "]"',
  },
  {
    scope: 'log',
    keys: [','],
    action: 'log.newerPage',
    description: 'Show the newer page of commits',
    reference: 'lazygit PrevPage ","',
  },
  {
    scope: 'log',
    keys: ['v'],
    action: 'log.evolution',
    description: 'Move to the Evolution list of the selected change, to open an earlier version',
    reference: 'no lazyjj or lazygit key for evolog; jj evolog is the source',
  },
  {
    scope: 'log',
    keys: ['g'],
    action: 'log.reset',
    description: 'Move to the reset buttons of the selected commit',
    reference: 'lazygit Commits ViewResetOptions "g"',
  },
  {
    scope: 'log',
    keys: ['.'],
    action: 'log.olderPage',
    description: 'Show the older page of commits',
    reference: 'lazygit NextPage "."',
  },
  {
    scope: 'diff',
    keys: ['n'],
    action: 'diff.nextHunk',
    description: 'Move to the next hunk',
    reference: 'design section 6; lazygit NextMatch "n" is search',
  },
  {
    scope: 'diff',
    keys: ['p'],
    action: 'diff.previousHunk',
    description: 'Move to the previous hunk',
    reference: 'design section 6; no lazygit default',
  },
  {
    scope: 'window',
    keys: ['c'],
    action: 'window.commit',
    description: 'Open the commit message for the staged changes',
    reference: 'lazygit Files CommitChanges "c"',
  },
  {
    scope: 'window',
    keys: ['A'],
    action: 'window.amend',
    description: 'Open the message of HEAD to amend it',
    reference: 'lazygit Files AmendLastCommit "A"',
  },
  {
    scope: 'window',
    keys: ['r'],
    action: 'window.reword',
    description: 'Open the message of HEAD to reword it',
    reference: 'lazygit Commits RenameCommit "r"',
  },
  {
    scope: 'window',
    keys: ['z'],
    action: 'writes.undo',
    description: 'Undo the last operation of this repository',
    reference: 'lazygit Universal Undo "z"',
  },
  {
    scope: 'window',
    keys: ['Ctrl+Enter'],
    action: 'composer.submit',
    description: 'Commit or save the message in the composer',
    reference: 'design section 4.10; lazygit Universal Confirm "<enter>" in commit panel',
  },
  {
    scope: 'changes',
    keys: ['Space'],
    action: 'changes.toggle',
    description: 'Stage or unstage the focused file or hunk',
    reference: 'lazygit Universal Select "<space>"',
  },
  {
    scope: 'changes',
    keys: ['a'],
    action: 'changes.toggleAll',
    description: 'Stage all changes, or unstage them when all are staged',
    reference: 'lazygit Files ToggleStagedAll "a"',
  },
  {
    scope: 'changes',
    keys: ['d'],
    action: 'changes.discard',
    description: 'Discard the focused hunk, or the file, after confirming',
    reference: 'lazygit Universal Remove "d"',
  },
  {
    scope: 'refs',
    keys: ['n'],
    action: 'refs.newBranch',
    description: 'Move to the field that names a new branch at HEAD',
    reference: 'lazygit Universal New "n"',
  },
  {
    scope: 'refs',
    keys: ['Enter', 'Space'],
    action: 'refs.activate',
    description: 'Switch to the focused branch, or apply the focused stash',
    reference:
      'lazygit Universal Select "<space>"; Return opens the row, as design section 4.6 says',
  },
  {
    scope: 'refs',
    keys: ['d'],
    action: 'refs.delete',
    description: 'Delete the focused branch, or drop the focused stash, after confirming',
    reference: 'lazygit Universal Remove "d"',
  },
  {
    scope: 'refs',
    keys: ['g'],
    action: 'refs.pop',
    description: 'Pop the focused stash: apply it and remove it from the list',
    reference: 'lazygit Stash PopStash "g"',
  },
  {
    scope: 'changes',
    keys: ['s'],
    action: 'changes.stash',
    description: 'Stash the tracked changes, leaving the working tree clean',
    reference: 'lazygit Files StashAllChanges "s"',
  },
];

/**
 * Keys no binding may use, because the browser or the host system reserves
 * them: Ctrl or Cmd with T, W, L, R, F, P, D, N, K, S, U, Tab; F5, F6, F11,
 * F12; Alt with Left or Right; Backspace; and plain Space, which scrolls.
 * Any Ctrl, Meta or Alt chord is rejected by the sync test. Plain Space is
 * allowed in exactly one scope; see SPACE_EXCEPTION_SCOPE.
 */
export const FORBIDDEN_KEYS: readonly string[] = ['Space', 'Backspace', 'F5', 'F6', 'F11', 'F12'];

/**
 * Letters (and Tab) that Ctrl or Cmd reserves in the browser or the host:
 * T, W, L, R, F, P, D, N, K, S, U and Tab. A binding may not use these with
 * Ctrl or Meta. Ctrl+Enter is not reserved, so the composer may use it.
 */
export const RESERVED_CHORD_KEYS: readonly string[] = [
  't',
  'w',
  'l',
  'r',
  'f',
  'p',
  'd',
  'n',
  'k',
  's',
  'u',
  'tab',
];

/** Alt chords the browser reserves for navigation. */
export const RESERVED_ALT_CHORDS: readonly string[] = [
  'Alt+ArrowLeft',
  'Alt+ArrowRight',
  'Alt+Left',
  'Alt+Right',
];

/**
 * True when a binding key is a chord the browser or host reserves. Only the
 * chords listed above count; other Ctrl, Meta or Alt chords are allowed.
 * Keys are written as "Ctrl+Enter", "Meta+t" or "Alt+ArrowLeft".
 */
export function isReservedChord(key: string): boolean {
  const parts = key.split('+');
  const name = (parts[parts.length - 1] ?? '').toLowerCase();
  const modifiers = parts.slice(0, -1);
  if (
    modifiers.some((modifier) => modifier === 'Ctrl' || modifier === 'Meta') &&
    RESERVED_CHORD_KEYS.includes(name)
  ) {
    return true;
  }
  return RESERVED_ALT_CHORDS.includes(key);
}

/** Bindings that apply on one page: the global ones plus the page's own scope. */
export function bindingsFor(scope: KeyScope): readonly KeyBinding[] {
  return KEY_BINDINGS.filter((binding) => binding.scope === 'global' || binding.scope === scope);
}

/** Readable label for one key, as shown to people. */
export function keyLabel(key: string): string {
  switch (key) {
    case 'ArrowDown':
      return 'Down';
    case 'ArrowUp':
      return 'Up';
    case 'Escape':
      return 'Esc';
    default:
      return key;
  }
}

/**
 * The scopes where plain Space may be bound: toggling a file or hunk row in
 * the staging view, and acting on a branch row in the Refs view. keys.js acts
 * on Space only while a list row has focus, and leaves it to the browser
 * (scrolling) everywhere else.
 */
export const SPACE_EXCEPTION_SCOPES: readonly KeyScope[] = ['changes', 'refs'];
