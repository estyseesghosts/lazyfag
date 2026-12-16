# Keyboard shortcuts

Generated from `src/web/keybindings.ts` by `bun run docs:keys`. Edit the
table there, then regenerate. A test fails when this file is out of date.

The help panel, opened with `?`, lists the keys for the screen you are on.

## Keys that work everywhere

Scope: Everywhere.

| Keys          | Action                                    | Reference                                     |
| ------------- | ----------------------------------------- | --------------------------------------------- |
| `?`           | Show or hide the keys for this screen     | lazygit OptionMenu "?"                        |
| `Esc`         | Close the help panel, or clear the filter | lazygit Return "<esc>"                        |
| `j` or `Down` | Move to the next row or item              | lazygit NextItemAlt "j" and NextItem "<down>" |
| `k` or `Up`   | Move to the previous row or item          | lazygit PrevItemAlt "k" and PrevItem "<up>"   |

## Dashboard keys

Scope: Dashboard.

| Keys | Action                 | Reference               |
| ---- | ---------------------- | ----------------------- |
| `/`  | Focus the filter field | lazygit StartSearch "/" |

## Repository window keys

Scope: Repository window.

| Keys | Action                                    | Reference           |
| ---- | ----------------------------------------- | ------------------- |
| `[`  | Show the previous view in the source list | lazygit PrevTab "[" |
| `]`  | Show the next view in the source list     | lazygit NextTab "]" |

## Log keys

Scope: Log.

| Keys | Action                         | Reference            |
| ---- | ------------------------------ | -------------------- |
| `,`  | Show the newer page of commits | lazygit PrevPage "," |
| `.`  | Show the older page of commits | lazygit NextPage "." |

## Diff keys

Scope: Diff.

| Keys | Action                    | Reference                                         |
| ---- | ------------------------- | ------------------------------------------------- |
| `n`  | Move to the next hunk     | design section 6; lazygit NextMatch "n" is search |
| `p`  | Move to the previous hunk | design section 6; no lazygit default              |
