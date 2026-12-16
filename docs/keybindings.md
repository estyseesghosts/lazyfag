# Keyboard shortcuts

Generated from `src/web/keybindings.ts` by `bun run docs:keys`. Edit the
table there, then regenerate. A test fails when this file is out of date.

The help panel, opened with `?`, lists the keys for the screen you are on.

## Keys that work everywhere

Scope: Everywhere.

| Keys          | Action                                    | Repository | Reference                                     |
| ------------- | ----------------------------------------- | ---------- | --------------------------------------------- |
| `?`           | Show or hide the keys for this screen     | Both       | lazygit OptionMenu "?"                        |
| `Esc`         | Close the help panel, or clear the filter | Both       | lazygit Return "<esc>"                        |
| `j` or `Down` | Move to the next row or item              | Both       | lazygit NextItemAlt "j" and NextItem "<down>" |
| `k` or `Up`   | Move to the previous row or item          | Both       | lazygit PrevItemAlt "k" and PrevItem "<up>"   |

## Dashboard keys

Scope: Dashboard.

| Keys         | Action                                                          | Repository | Reference                                                     |
| ------------ | --------------------------------------------------------------- | ---------- | ------------------------------------------------------------- |
| `/`          | Focus the filter field                                          | Both       | lazygit StartSearch "/"                                       |
| `ArrowRight` | Expand a repository with related rows, or move into them        | Both       | HIG outline view disclosure triangle (no lazygit counterpart) |
| `ArrowLeft`  | Collapse a repository, or move from a related row to its parent | Both       | HIG outline view disclosure triangle (no lazygit counterpart) |

## Repository window keys

Scope: Repository window.

| Keys         | Action                                         | Repository | Reference                                                                |
| ------------ | ---------------------------------------------- | ---------- | ------------------------------------------------------------------------ |
| `[`          | Show the previous view in the source list      | Both       | lazygit PrevTab "["                                                      |
| `]`          | Show the next view in the source list          | Both       | lazygit NextTab "]"                                                      |
| `c`          | Open the commit message for the staged changes | Git        | lazygit Files CommitChanges "c"                                          |
| `A`          | Open the message of HEAD to amend it           | Git        | lazygit Files AmendLastCommit "A"                                        |
| `r`          | Open the message of HEAD to reword it          | Git        | lazygit Commits RenameCommit "r"                                         |
| `z`          | Undo the last operation of this repository     | Both       | lazygit Universal Undo "z"                                               |
| `Ctrl+Enter` | Commit or save the message in the composer     | Both       | design section 4.10; lazygit Universal Confirm "<enter>" in commit panel |

## Changes keys

Scope: Changes.

| Keys    | Action                                                    | Repository | Reference                          |
| ------- | --------------------------------------------------------- | ---------- | ---------------------------------- |
| `Space` | Stage or unstage the focused file or hunk                 | Git        | lazygit Universal Select "<space>" |
| `a`     | Stage all changes, or unstage them when all are staged    | Git        | lazygit Files ToggleStagedAll "a"  |
| `d`     | Discard the focused hunk, or the file, after confirming   | Git        | lazygit Universal Remove "d"       |
| `s`     | Stash the tracked changes, leaving the working tree clean | Git        | lazygit Files StashAllChanges "s"  |

## jj working copy keys

Scope: jj working copy.

| Keys | Action                                                                            | Repository | Reference                                                                                         |
| ---- | --------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `d`  | Open the composer to describe the working copy                                    | jj         | lazyjj log tab describe "d"                                                                       |
| `c`  | Open the composer to commit the working copy and start an empty change above it   | jj         | lazygit Files CommitChanges "c", as jj commit has no lazyjj key                                   |
| `n`  | Open the composer to start an empty change above the working copy, with a message | jj         | lazyjj log tab create-new "n"                                                                     |
| `s`  | Squash the focused path into the parent, then undo it from the notice if needed   | jj         | lazyjj log tab squash "s"                                                                         |
| `S`  | Split the focused path out into a new change, with the message above the list     | jj         | lazyjj uses shift+s for squash of immutable commits, so split takes S; jj split has no lazyjj key |
| `r`  | Restore the focused path from the parent, after confirming                        | jj         | no lazyjj restore key (its r edits the revset); jj restore --from @-                              |

## Refs, branch and stash keys

Scope: Refs, branches and stashes.

| Keys               | Action                                                                 | Repository | Reference                                                                            |
| ------------------ | ---------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------ |
| `n`                | Move to the field that names a new branch at HEAD                      | Git        | lazygit Universal New "n"                                                            |
| `Enter` or `Space` | Switch to the focused branch, or apply the focused stash               | Git        | lazygit Universal Select "<space>"; Return opens the row, as design section 4.6 says |
| `d`                | Delete the focused branch, or drop the focused stash, after confirming | Git        | lazygit Universal Remove "d"                                                         |
| `g`                | Pop the focused stash: apply it and remove it from the list            | Git        | lazygit Stash PopStash "g"                                                           |
| `n`                | Move to the field that names a new bookmark                            | jj         | lazygit Universal New "n"                                                            |
| `b`                | Move the focused bookmark to the change in the At change field         | jj         | lazyjj log tab set-bookmark "b"                                                      |
| `d`                | Delete the focused bookmark, after confirming                          | jj         | lazygit Universal Remove "d"                                                         |

## Log keys

Scope: Log.

| Keys | Action                                                                             | Repository | Reference                                                                 |
| ---- | ---------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------- |
| `,`  | Show the newer page of commits                                                     | Both       | lazygit PrevPage ","                                                      |
| `v`  | Move to the Evolution list of the selected change, to open an earlier version      | jj         | no lazyjj or lazygit key for evolog; jj evolog is the source              |
| `g`  | Move to the reset buttons of the selected commit                                   | Git        | lazygit Commits ViewResetOptions "g"                                      |
| `.`  | Show the older page of commits                                                     | Both       | lazygit NextPage "."                                                      |
| `n`  | Start an empty change on the selected change, from the inspector                   | jj         | lazyjj log tab create-new "n"                                             |
| `d`  | Open the composer to describe the selected change                                  | jj         | lazyjj log tab describe "d"                                               |
| `D`  | Duplicate the selected change                                                      | jj         | lazyjj log tab duplicate "D", which is shift+d there                      |
| `s`  | Squash the selected change into its parent, then undo it from the notice if needed | jj         | lazyjj log tab squash "s"                                                 |
| `a`  | Abandon the selected change, after confirming                                      | jj         | lazyjj log tab abandon "a"                                                |
| `r`  | Move to the rebase destination of the selected change                              | jj         | jj rebase; lazyjj uses r to edit its revset, which lazyfag does not offer |

## Diff keys

Scope: Diff.

| Keys | Action                    | Repository | Reference                                         |
| ---- | ------------------------- | ---------- | ------------------------------------------------- |
| `n`  | Move to the next hunk     | Both       | design section 6; lazygit NextMatch "n" is search |
| `p`  | Move to the previous hunk | Both       | design section 6; no lazygit default              |
