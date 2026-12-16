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

| Keys         | Action                                         | Reference                                                                |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------ |
| `[`          | Show the previous view in the source list      | lazygit PrevTab "["                                                      |
| `]`          | Show the next view in the source list          | lazygit NextTab "]"                                                      |
| `c`          | Open the commit message for the staged changes | lazygit Files CommitChanges "c"                                          |
| `A`          | Open the message of HEAD to amend it           | lazygit Files AmendLastCommit "A"                                        |
| `r`          | Open the message of HEAD to reword it          | lazygit Commits RenameCommit "r"                                         |
| `z`          | Undo the last operation of this repository     | lazygit Universal Undo "z"                                               |
| `Ctrl+Enter` | Commit or save the message in the composer     | design section 4.10; lazygit Universal Confirm "<enter>" in commit panel |

## Changes keys

Scope: Changes.

| Keys    | Action                                                    | Reference                          |
| ------- | --------------------------------------------------------- | ---------------------------------- |
| `Space` | Stage or unstage the focused file or hunk                 | lazygit Universal Select "<space>" |
| `a`     | Stage all changes, or unstage them when all are staged    | lazygit Files ToggleStagedAll "a"  |
| `d`     | Discard the focused hunk, or the file, after confirming   | lazygit Universal Remove "d"       |
| `s`     | Stash the tracked changes, leaving the working tree clean | lazygit Files StashAllChanges "s"  |

## Refs, branch and stash keys

Scope: Refs, branches and stashes.

| Keys               | Action                                                                 | Reference                                                                            |
| ------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `n`                | Move to the field that names a new branch at HEAD                      | lazygit Universal New "n"                                                            |
| `Enter` or `Space` | Switch to the focused branch, or apply the focused stash               | lazygit Universal Select "<space>"; Return opens the row, as design section 4.6 says |
| `d`                | Delete the focused branch, or drop the focused stash, after confirming | lazygit Universal Remove "d"                                                         |
| `g`                | Pop the focused stash: apply it and remove it from the list            | lazygit Stash PopStash "g"                                                           |

## Log keys

Scope: Log.

| Keys | Action                                                                        | Reference                                                    |
| ---- | ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `,`  | Show the newer page of commits                                                | lazygit PrevPage ","                                         |
| `v`  | Move to the Evolution list of the selected change, to open an earlier version | no lazyjj or lazygit key for evolog; jj evolog is the source |
| `g`  | Move to the reset buttons of the selected commit                              | lazygit Commits ViewResetOptions "g"                         |
| `.`  | Show the older page of commits                                                | lazygit NextPage "."                                         |

## Diff keys

Scope: Diff.

| Keys | Action                    | Reference                                         |
| ---- | ------------------------- | ------------------------------------------------- |
| `n`  | Move to the next hunk     | design section 6; lazygit NextMatch "n" is search |
| `p`  | Move to the previous hunk | design section 6; no lazygit default              |
