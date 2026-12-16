/** Renders docs/keybindings.md from the keybinding table. Pure: the sync test compares its output with the file. */
import {
  KEY_BINDINGS,
  type KeyBinding,
  type KeyScope,
  keyLabel,
  SCOPE_ORDER,
  SCOPE_TITLES,
} from './keybindings.ts';

/** Heading names are unique, so anchors never collide. */
const HEADINGS: Readonly<Record<KeyScope, string>> = {
  global: 'Keys that work everywhere',
  dashboard: 'Dashboard keys',
  window: 'Repository window keys',
  log: 'Log keys',
  diff: 'Diff keys',
  changes: 'Changes keys',
  jj: 'jj working copy keys',
  refs: 'Refs, branch and stash keys',
};

/** Which repository kind a binding is live in. */
function repositoryCell(binding: KeyBinding): string {
  if (binding.vcs === undefined) {
    return 'Both';
  }
  return binding.vcs === 'git' ? 'Git' : 'jj';
}

function keysCell(binding: KeyBinding): string {
  return binding.keys.map((key) => `\`${keyLabel(key)}\``).join(' or ');
}

/** A Markdown table with every column padded to its widest cell, as the formatter writes it. */
function table(bindings: readonly KeyBinding[]): string {
  const header = ['Keys', 'Action', 'Repository', 'Reference'];
  const body = bindings.map((binding) => [
    keysCell(binding),
    binding.description,
    repositoryCell(binding),
    binding.reference,
  ]);
  const widths = header.map((title, column) =>
    Math.max(title.length, ...body.map((row) => (row[column] ?? '').length)),
  );
  const line = (cells: readonly string[]): string =>
    `| ${cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join(' | ')} |`;
  const rule = `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`;
  return [line(header), rule, ...body.map((row) => line(row))].join('\n');
}

/** The whole document, ending in a single newline. */
export function renderKeybindingsMarkdown(): string {
  const sections = SCOPE_ORDER.map((scope) => {
    const bindings = KEY_BINDINGS.filter((binding) => binding.scope === scope);
    return [
      `## ${HEADINGS[scope]}`,
      '',
      `Scope: ${SCOPE_TITLES[scope]}.`,
      '',
      table(bindings),
    ].join('\n');
  });
  return [
    '# Keyboard shortcuts',
    '',
    'Generated from `src/web/keybindings.ts` by `bun run docs:keys`. Edit the',
    'table there, then regenerate. A test fails when this file is out of date.',
    '',
    'The help panel, opened with `?`, lists the keys for the screen you are on.',
    '',
    ...sections.flatMap((section) => [section, '']),
  ]
    .join('\n')
    .replace(/\n+$/, '\n');
}
