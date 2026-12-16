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

/**
 * Where a binding applies. "global" bindings work on every page. "jj" is the jj working copy's
 * path list in the status view, where the git staging keys do not apply.
 */
export type KeyScope =
  'global' | 'dashboard' | 'window' | 'changes' | 'jj' | 'refs' | 'log' | 'diff';

/** The repository kind a binding acts on. A binding without one works in both. */
export type KeyVcs = 'git' | 'jj';

/** One binding. `keys` are DOM KeyboardEvent.key values; `action` is the id keys.js dispatches on. */
export interface KeyBinding {
  readonly scope: KeyScope;
  readonly keys: readonly string[];
  readonly action: string;
  readonly description: string;
  /** Where the binding comes from: a lazygit or lazyjj default, or the design. */
  readonly reference: string;
  /** Only in repositories of this kind. A binding with no kind works in git and jj repositories alike. */
  readonly vcs?: KeyVcs;
}

/** Scope headings, in the order the help panel and the docs use them. */
export const SCOPE_TITLES: Readonly<Record<KeyScope, string>> = {
  global: 'Everywhere',
  dashboard: 'Dashboard',
  window: 'Repository window',
  log: 'Log',
  diff: 'Diff',
  changes: 'Changes',
  jj: 'jj working copy',
  refs: 'Refs, branches and stashes',
};

/** Scopes in display order. */
export const SCOPE_ORDER: readonly KeyScope[] = [
  'global',
  'dashboard',
  'window',
  'changes',
  'jj',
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
    scope: 'dashboard',
    keys: ['ArrowRight'],
    action: 'list.expand',
    description: 'Expand a repository with related rows, or move into them',
    reference: 'HIG outline view disclosure triangle (no lazygit counterpart)',
  },
  {
    scope: 'dashboard',
    keys: ['ArrowLeft'],
    action: 'list.collapse',
    description: 'Collapse a repository, or move from a related row to its parent',
    reference: 'HIG outline view disclosure triangle (no lazygit counterpart)',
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
    vcs: 'jj',
    description: 'Move to the Evolution list of the selected change, to open an earlier version',
    reference: 'no lazyjj or lazygit key for evolog; jj evolog is the source',
  },
  {
    scope: 'log',
    keys: ['g'],
    action: 'log.reset',
    vcs: 'git',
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
    vcs: 'git',
    description: 'Open the commit message for the staged changes',
    reference: 'lazygit Files CommitChanges "c"',
  },
  {
    scope: 'window',
    keys: ['A'],
    action: 'window.amend',
    vcs: 'git',
    description: 'Open the message of HEAD to amend it',
    reference: 'lazygit Files AmendLastCommit "A"',
  },
  {
    scope: 'window',
    keys: ['r'],
    action: 'window.reword',
    vcs: 'git',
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
    vcs: 'git',
    description: 'Stage or unstage the focused file or hunk',
    reference: 'lazygit Universal Select "<space>"',
  },
  {
    scope: 'changes',
    keys: ['a'],
    action: 'changes.toggleAll',
    vcs: 'git',
    description: 'Stage all changes, or unstage them when all are staged',
    reference: 'lazygit Files ToggleStagedAll "a"',
  },
  {
    scope: 'changes',
    keys: ['d'],
    action: 'changes.discard',
    vcs: 'git',
    description: 'Discard the focused hunk, or the file, after confirming',
    reference: 'lazygit Universal Remove "d"',
  },
  {
    scope: 'refs',
    keys: ['n'],
    action: 'refs.newBranch',
    vcs: 'git',
    description: 'Move to the field that names a new branch at HEAD',
    reference: 'lazygit Universal New "n"',
  },
  {
    scope: 'refs',
    keys: ['Enter', 'Space'],
    action: 'refs.activate',
    vcs: 'git',
    description: 'Switch to the focused branch, or apply the focused stash',
    reference:
      'lazygit Universal Select "<space>"; Return opens the row, as design section 4.6 says',
  },
  {
    scope: 'refs',
    keys: ['d'],
    action: 'refs.delete',
    vcs: 'git',
    description: 'Delete the focused branch, or drop the focused stash, after confirming',
    reference: 'lazygit Universal Remove "d"',
  },
  {
    scope: 'refs',
    keys: ['g'],
    action: 'refs.pop',
    vcs: 'git',
    description: 'Pop the focused stash: apply it and remove it from the list',
    reference: 'lazygit Stash PopStash "g"',
  },
  {
    scope: 'changes',
    keys: ['s'],
    action: 'changes.stash',
    vcs: 'git',
    description: 'Stash the tracked changes, leaving the working tree clean',
    reference: 'lazygit Files StashAllChanges "s"',
  },
  {
    scope: 'log',
    keys: ['n'],
    action: 'jj.log.new',
    vcs: 'jj',
    description: 'Start an empty change on the selected change, from the inspector',
    reference: 'lazyjj log tab create-new "n"',
  },
  {
    scope: 'log',
    keys: ['d'],
    action: 'jj.log.describe',
    vcs: 'jj',
    description: 'Open the composer to describe the selected change',
    reference: 'lazyjj log tab describe "d"',
  },
  {
    scope: 'log',
    keys: ['D'],
    action: 'jj.log.duplicate',
    vcs: 'jj',
    description: 'Duplicate the selected change',
    reference: 'lazyjj log tab duplicate "D", which is shift+d there',
  },
  {
    scope: 'log',
    keys: ['s'],
    action: 'jj.log.squash',
    vcs: 'jj',
    description:
      'Squash the selected change into its parent, then undo it from the notice if needed',
    reference: 'lazyjj log tab squash "s"',
  },
  {
    scope: 'log',
    keys: ['a'],
    action: 'jj.log.abandon',
    vcs: 'jj',
    description: 'Abandon the selected change, after confirming',
    reference: 'lazyjj log tab abandon "a"',
  },
  {
    scope: 'log',
    keys: ['r'],
    action: 'jj.log.rebase',
    vcs: 'jj',
    description: 'Move to the rebase destination of the selected change',
    reference: 'jj rebase; lazyjj uses r to edit its revset, which lazyfag does not offer',
  },
  {
    scope: 'refs',
    keys: ['n'],
    action: 'refs.jj.newBookmark',
    vcs: 'jj',
    description: 'Move to the field that names a new bookmark',
    reference: 'lazygit Universal New "n"',
  },
  {
    scope: 'refs',
    keys: ['b'],
    action: 'refs.jj.move',
    vcs: 'jj',
    description: 'Move the focused bookmark to the change in the At change field',
    reference: 'lazyjj log tab set-bookmark "b"',
  },
  {
    scope: 'refs',
    keys: ['d'],
    action: 'refs.jj.delete',
    vcs: 'jj',
    description: 'Delete the focused bookmark, after confirming',
    reference: 'lazygit Universal Remove "d"',
  },
  {
    scope: 'jj',
    keys: ['d'],
    action: 'jj.describe',
    description: 'Open the composer to describe the working copy',
    reference: 'lazyjj log tab describe "d"',
    vcs: 'jj',
  },
  {
    scope: 'jj',
    keys: ['c'],
    action: 'jj.commit',
    description: 'Open the composer to commit the working copy and start an empty change above it',
    reference: 'lazygit Files CommitChanges "c", as jj commit has no lazyjj key',
    vcs: 'jj',
  },
  {
    scope: 'jj',
    keys: ['n'],
    action: 'jj.new',
    description:
      'Open the composer to start an empty change above the working copy, with a message',
    reference: 'lazyjj log tab create-new "n"',
    vcs: 'jj',
  },
  {
    scope: 'jj',
    keys: ['s'],
    action: 'jj.squash',
    description: 'Squash the focused path into the parent, then undo it from the notice if needed',
    reference: 'lazyjj log tab squash "s"',
    vcs: 'jj',
  },
  {
    scope: 'jj',
    keys: ['S'],
    action: 'jj.split',
    description: 'Split the focused path out into a new change, with the message above the list',
    reference:
      'lazyjj uses shift+s for squash of immutable commits, so split takes S; jj split has no lazyjj key',
    vcs: 'jj',
  },
  {
    scope: 'jj',
    keys: ['r'],
    action: 'jj.restore',
    description: 'Restore the focused path from the parent, after confirming',
    reference: 'no lazyjj restore key (its r edits the revset); jj restore --from @-',
    vcs: 'jj',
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

/**
 * True when a binding is live in a repository of this kind. A binding with no kind is live everywhere.
 * On a page with no repository, such as the dashboard, only the bindings with no kind are live.
 */
export function bindingApplies(binding: KeyBinding, vcs: KeyVcs | null): boolean {
  return binding.vcs === undefined || binding.vcs === vcs;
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
