/** Writes docs/keybindings.md from the keybinding table. Run with `bun run docs:keys`. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderKeybindingsMarkdown } from '../src/web/keybindingsDoc.ts';

const target = join(import.meta.dir, '..', 'docs', 'keybindings.md');
await writeFile(target, renderKeybindingsMarkdown());
console.log(`wrote ${target}`);
