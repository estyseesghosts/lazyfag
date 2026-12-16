# lazyfag web client: Geist Phosphor design proposal

Status: proposal. Nothing here is shipped or approved. Per the project rules, no UI goes into the repo until you confirm it.

Companion file: `docs/design/mockups.html` (7 screens, each in Geist Dark and Geist Light, static, no external requests).

## Sources and how they were used

Visual values come from `/home/terezi/Downloads/geist-design.md` (the spec, cited as "spec N.N") and `/home/terezi/Downloads/geist-phosphor-implementation-plan.md` (the plan, cited as "plan TNN"). Both are written for a Rust toolkit, so I translated the tokens to CSS custom properties and dropped the Rust-only parts: `paint::snap_edge`, GPUI flex terms and the Aqua goldens. Layout and hierarchy come from the HIG 2009 chapters in `/home/terezi/workdir/hig-09`, cited as "HIG p.N" with the page numbers the wiki records.

The starting point for the tokens is faggit, `/home/terezi/workdir/lazyfag/private-gitignore/faggit/src/public/app.css`. I read it read-only. Its Geist values match the spec, so the token table below is the same set faggit already uses. What I changed is how those tokens are applied, because that is where faggit reads as garish. Section 2 lists the specifics.

The style guides were read for the parts that apply: `~/workdir/style-guides/html-style-guide.md` for lowercase values, hyphenated class names, no ID selectors, no element-qualified classes, alphabetical declarations, and 2-space indentation. The mockup follows those rules.

## 1. Token mapping

Every value is in px at 100% scale, as the spec states. The web uses the same numbers and lets browser zoom scale them. All values are taken directly from the spec. I checked every contrast ratio the spec claims with a script, and each one matched to within 0.1.

| Role                                                      | Geist Dark                                                 | Geist Light                          | CSS variable                                          | Spec      |
| --------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------- | --------- |
| Content, sidebar, inspector, floating                     | `#000000`                                                  | `#FFFFFF`                            | `--content`, `--sidebar`, `--inspector`, `--floating` | 3.1, 4.1  |
| Frame (title, toolbar, status, table header, tab strip)   | `#0C0C10`                                                  | `#F1F1F4`                            | `--frame`                                             | 3.1, 4.2  |
| Frame scan line                                           | `#FFFFFF` at 3%                                            | `#000000` at 3.5%                    | `--frame-scan`                                        | 3.1, 4.2  |
| Structure line                                            | `#34343E`                                                  | `#D6D6DE`                            | `--structure`                                         | 3.1, 4.3  |
| Control outline                                           | `#6A6A78`                                                  | `#8A8A96`                            | `--control-outline`                                   | 3.1, 4.4  |
| Control outline, hover                                    | `#A8A8B4`                                                  | `#55555F`                            | `--control-outline-hover`                             | 3.1       |
| Floating outline                                          | `#8A8A98`                                                  | `#55555F`                            | `--floating-outline`                                  | 3.1, 4.5  |
| Window outline                                            | `#4A4A56`                                                  | `#B4B4BE`                            | `--window-outline`                                    | 9.1       |
| Hover fill                                                | `#16161C`                                                  | `#ECECF0`                            | `--hover-fill`                                        | 3.1       |
| Pressed fill                                              | `#1A1A20`                                                  | `#E2E2E8`                            | `--pressed-fill`                                      | 3.1       |
| Alternate row (opt-in only)                               | `#0E0D11`                                                  | `#F7F7F9`                            | `--alt-row`                                           | 3.1, 10.3 |
| Ink                                                       | `#FFFFFF`                                                  | `#0A0A0E`                            | `--ink`                                               | 3.1       |
| Muted ink                                                 | `#A8A8B4`                                                  | `#55555F`                            | `--ink-muted`                                         | 3.1       |
| Dim ink                                                   | `#7C7C88`                                                  | `#6E6E7A`                            | `--ink-dim`                                           | 3.1       |
| Disabled ink (exempt from contrast)                       | `#5A5A66`                                                  | `#A0A0AA`                            | `--ink-disabled`                                      | 3.1       |
| Scrim                                                     | `#000000` at 60%                                           | `#000000` at 35%                     | `--scrim`                                             | 3.1, 12.2 |
| Action gradient (primary, checked box, switch on, slider) | `#FF5A8D` to `#FF447E`                                     | same                                 | `--action-from`, `--action-to`                        | 3.2, 5    |
| Action hover                                              | `#FF7099` to `#FF5A8D`                                     | `#FF6E98` to `#FF5A8D`               | `--action-hover-from`, `--action-hover-to`            | 3.2, 5    |
| Action pressed                                            | `#E8457A` to `#E0336D`                                     | same                                 | `--action-pressed-from`, `--action-pressed-to`        | 3.2, 5    |
| Action ink                                                | `#000000`, weight 700                                      | same                                 | `--action-ink`                                        | 3.2       |
| Focused selection gradient                                | `#FF4F86` to `#F23C7B`                                     | same                                 | `--selection-from`, `--selection-to`                  | 3.2, 5    |
| Focused selection ink                                     | `#000000`, weight 600                                      | same                                 | `--selection-ink`                                     | 3.2, 10.1 |
| Unfocused selection                                       | 1px `#6A6A78` outline, ink `#FFFFFF`                       | 1px `#8A8A96` outline, ink `#0A0A0E` | `--unfocused-outline`, `--unfocused-ink`              | 3.2       |
| Inactive-window selection                                 | 1px `#34343E` outline, ink `#A8A8B4`                       | 1px `#D6D6DE` outline, ink `#55555F` | `--inactive-outline`, `--inactive-ink`                | 3.2, 9.4  |
| Chosen segment or tab                                     | fill `#FFFFFF`, ink `#000000`                              | fill `#0A0A0E`, ink `#FFFFFF`        | `--chosen-fill`, `--chosen-ink`                       | 3.2, 8.3  |
| Tooltip                                                   | fill `#FFFFFF`, ink `#000000`                              | fill `#0A0A0E`, ink `#FFFFFF`        | `--tooltip-fill`, `--tooltip-ink`                     | 3.2, 8.10 |
| Signature rose (identity default, focus source)           | `#FF4F86`                                                  | `#FF4F86`                            | `--rose`                                              | 3.2, 3.4  |
| Focus ring                                                | `#FF4F86`, 1px, with glow                                  | `#E0336D`, 2px outside, no glow      | `--focus`, `--focus-glow`                             | 3.2, 8.6  |
| Link and accent text                                      | `#FF6F9C`                                                  | `#C21F5C`                            | `--link`                                              | 3.2       |
| Running (signal fill; ink for text)                       | `#45E0A8`                                                  | fill `#1FBF85`, text `#0B7A57`       | `--signal-running`, `--signal-running-text`           | 3.3       |
| Paused (needs attention)                                  | `#FFC23D`                                                  | fill `#F2A516`, text `#8A5300`       | `--signal-paused`, `--signal-paused-text`             | 3.3       |
| Failed (destructive, error)                               | `#FF4A3D`                                                  | fill `#F0402F`, text `#C42618`       | `--signal-failed`, `--signal-failed-text`             | 3.3       |
| Info (links to places, paths)                             | `#5BA0FF`                                                  | fill `#3D84F5`, text `#1D5FD0`       | `--signal-info`, `--signal-info-text`                 | 3.3       |
| Debug (breakpoints, traces)                               | `#B68CFF`                                                  | fill `#8C5CF0`, text `#6A3BCF`       | `--signal-debug`, `--signal-debug-text`               | 3.3       |
| Progress fill                                             | `#FFFFFF`                                                  | `#0A0A0E`                            | `--progress-fill`                                     | 8.8       |
| Identity beam (lazyfag default)                           | `#FF4F86`                                                  | `#FF4F86`                            | `--identity`                                          | 3.4, 9.2  |
| Glow: focused selection                                   | blur 10, rose 22%                                          | none                                 | `--glow-selection`                                    | 4.6       |
| Glow: primary action                                      | blur 12, rose 28%                                          | none                                 | `--glow-action`                                       | 4.6       |
| Glow: focus                                               | blur 10, rose 35%                                          | none                                 | `--focus-glow`                                        | 4.6       |
| Glow: running or failed light                             | two shadows, 6 and 12                                      | none, ring 1.5px at 25%              | `--glow-running`, `--glow-failed`, `--light-ring`     | 4.6, 8.11 |
| Glow: destructive confirm                                 | blur 14, `#FF4A3D` 35%                                     | none                                 | `--glow-destructive`                                  | 4.6, 12.2 |
| Glow: identity beam                                       | blur 10, identity colour                                   | none                                 | `--glow-beam`                                         | 4.6, 9.2  |
| Floating shadow                                           | `0 20px 50px #000000`                                      | `0 12px 32px` at 18% black           | `--shadow-floating`                                   | 4.5       |
| Corner radius                                             | 0 everywhere, except status lights and radio dots (circle) | same                                 | none, written as `border-radius: 0`                   | 7.1       |
| Font: sans                                                | Geist Sans 400, 500, 600, 700                              | same                                 | `--font-sans`                                         | 6.1       |
| Font: mono                                                | Geist Mono 400, 500, 700 only                              | same                                 | `--font-mono`                                         | 6.1       |

The weight rules are the ones most likely to break in CSS. Geist Mono has no 600, and no 800 or 900 exists in either family. The spec forbids letting the browser synthesize a weight, so a `font-weight: 600` on a mono label is a bug. The mockup uses 500 for control labels and 700 for primary labels only.

Type roles follow spec 6.2 in px. Window title 13/18 at 700. Pane heading 20/24 at 700. Section heading 12/16 at 600. Body and table cells 13/18 at 400. Control labels 12/16 at 500 in mono. Metadata and status line 11/14 in mono. Tooltip 12/16 at 600.

Two more rules from the spec are easy to miss on the web. Sentence case everywhere, and no all-caps. The spec also says the control face is mono by default (6.3), so buttons and toolbar labels are mono.

## 2. What reads as garish in faggit, and what changed

The faggit stylesheet applies Geist values correctly, so the garishness is in the application. The list below is specific to `src/public/app.css`. I did not review the `.claude/worktrees/hig-layout` variant (244 lines), so it may already differ.

1. **Rose stripe on every page.** `.topbar` has `border-top: 2px solid var(--rose)`, always. Spec 9.2 puts an identity beam only on the focused window, and glow appears only in Dark. A permanent stripe is decoration. Change: the beam shows only while the page has focus (`.win.is-key`), with the glow in Dark only.
2. **Gradient on every "current" item.** `.sidefilters a.active`, `.treeitem.current` and `.refitem.current` all take `--sel-grad` plus `--glow-selection`. Spec 10.1 reserves the gradient for the focused selection in a focused list. Several sidebars with a current item each show a bright rose bar at once. Change: the current item in an unfocused list gets the 1px unfocused outline. The gradient appears only in the list that has focus.
3. **Tinted diff rows.** `.addline` fills the row with `--add-bg` (green at 12%) and `.delline` with `--del-bg` (red at 12%). The spec has no diff tokens, and rule 3 says colour appears only when something is live or in trouble. Tinted rows make a diff the loudest thing on screen. Change: no row fill. The `+` and `-` glyphs take the Running and Failed text inks. Line text stays ink.
4. **Tinted status cells.** `.status-A`, `.status-D`, `.status-M` fill the table cell, and `.badge.merged` fills green. Each is a colour block that carries a state the cell text already states. Change: state as plain text, with a status light (8px) only when the state is live or failed.
5. **Rose tint on the code selection.** `.coderow.selected` uses `--accent-bg` (rose at 15%) and a 1px rose inset outline. Spec 3.2 has no tinted selection, and the rose stripe in item 1 already uses the colour. Change: the selected code row takes the unfocused outline, with no fill.
6. **Frame material on content surfaces.** `.repoframe`, `.diffhead` and `.hunkhead` all carry the scanned frame. Spec 4.2 lists the frame for the title bar, toolbar, status line, table headers and tab strip only. A diff file header is a pane header, which spec 9.7 paints as content colour with a structure line. Change: the file header becomes a pane header, and hunk headers become 26px muted mono rows on the content surface.
7. **Six-hue syntax palette.** The `--hl-*` tokens are a GitHub-style set (`#FF7B72`, `#A5D6FF`, `#79C0FF`, `#D2A8FF`, `#FFA657`, `#7EE787`) on black. Spec 14.3 allows syntax colours as application content, but Geist defines none, so this palette was taken from elsewhere, and six hues compete with the status signals. Change (proposal, not in the spec): keywords use weight 600 in ink, comments use muted ink, strings and numbers stay ink. No hue is used for code.
8. **Tab underline in rose.** `.tab.active` draws `box-shadow: inset 0 -2px 0 var(--rose)`. Spec 3.2 gives a chosen tab the chosen-segment fill (white on Dark, black on Light), and spec 9.5 reserves the 2px underline for the identity colour in the title-bar tabs. Change: chosen tabs take the chosen fill and inverted ink, with no underline.
9. **Rose text selection.** `::selection` is rose with black text. Geist does not define text selection. This is an invented decision; calmer choice is the structure colour with ink. Listed as invented in section 6.
10. **Primary-button count.** Faggit uses `.btn.primary` in several places. Spec 8.1 and 3.2 say one primary action per window or dialog. I did not audit every template, so this needs a check in the render code, not in the CSS.

The mockup applies items 1 to 6 and 8. Item 7 is a proposal, so the mockup uses ink only for code. Item 9 is in the mockup as a structure-coloured selection. Item 10 stays a check for implementation.

## 3. Shared rules that apply to every screen

Four principles from the sources govern the screens. Each is cited to where it comes from.

Black is the work, and lines are the structure. Regions are separated by 1px structure lines and the frame band, never by grey fills (spec rule 1). HIG p.208 describes the source list as a region "usually set off by a movable splitter," which maps to the structure line.

Filled means on. A resting control is an outline or plain text, and a chosen item is filled (spec rule 2). HIG p.202 asks a mode-switching toolbar item to keep its pressed state, which is the same idea.

Light means live. Only Dark has glow. Running, failed, focused and toggled things glow, and paused or idle things do not (spec rule 3). An inactive window drops every glow (spec 9.4).

One primary action per window. The primary is the rose gradient. Destructive actions never use it (spec 8.1 and HIG p.241, A11Y-25).

## 4. Screens

Each screen below states the layout, the hierarchy, the keyboard behaviour and the HIG section that justifies it. Mockup titles match the headings in `mockups.html`.

### 4.1 Dashboard (repository list)

Layout. A window with the frame band on top (title row and toolbar). The body is a source list on the left, 220px wide, and a single table on the right. The source list holds the ownership filters (All, Mine, Shared, Not mine, Unknown) and a Kind section (Git, Jujutsu). The table has six columns: Repository, Remote, Ownership, Size, Build dirs and Activity. The status line closes the window.

```text
+-----------------------------------------------------------------------+
| Repositories — lazyfag                                                |  title row, 32
| [Rescan] Measure sizes  Build dirs            [Filter by name      ]  |  toolbar, 36
+-----------------+-----------------------------------------------------+
| Ownership       | Repository   Remote      Ownership   Size  Build  Act |  table header, 28
| > All      6    | example-tool  owner/...  mine 12/3   n/s   n/s  4 ch |
| Mine       3    |   └ example-tool-fix     mine        n/s   n/s  clean|
| Shared     1    | lazyfag       owner/...  mine 48     n/s   n/s  ...   |
| Not mine   1    | ...                                                  |
| Unknown    1    |                                                      |
| Kind            |                                                      |
| Git 5, Jj 1     |                                                      |
+-----------------+-----------------------------------------------------+
| 1 unknown owner | 6 repositories | root ~/workdir | scanned 3 min ago  |  status, 26
+-----------------------------------------------------------------------+
```

Hierarchy. The current filter is the one focused selection on the page. The table rows have no separators (spec 10.3), so the repository name in bold and the path in dim mono do the grouping. The ownership verdict is text, not colour, with the evidence beside it. An `unknown` verdict gets a Paused light, because it needs a decision, and nothing else gets a light. The Size, Build dirs and Activity columns are filled by the M2 monitoring jobs. A cell shows "not scanned" only until its first figure is computed, and the figures update live afterwards.

Keyboard. Tab moves into the source list, and Up and Down change the filter (HIG A11Y-14, p.111). Tab then moves to the table and Up and Down move rows. Return opens the repository. Space has no action on a row. The filter field takes focus on `/` (invented, see section 6). Esc clears the filter. Sorting by clicking a header is my addition (section 6). Spec 10.3 gives a sorted column a bold label and an arrow.

Why these choices. The source list comes from HIG p.208 to 212: it navigates a collection, and it has at most two levels (p.211, the Kind section is one level). The table follows spec 10.3. HIG p.210 says a source list does not get column headers, which is why the filters sit in the source list and not in the table header.

### 4.2 Repository window: source list and content split

Every repository opens in a window with the same structure. Frame band with the title, the toolbar, then a body split into a source list (220px) and a content area. The content area is itself split by a 1px structure line into a file or item list and a detail pane, following HIG p.336 to 337 and spec 9.7.

Source list sections, in order: Repository (Status, Log, Diff, Refs, Worktrees, and Operations for jj), Branches (or bookmarks for jj), and Remotes. The source list holds navigation only, so selecting an entry changes the view and never changes the repository (HIG p.208). Hierarchy stays at two levels at most (p.211).

Toolbar. Fetch, Pull and Push are tertiary items, because they are immediate actions (HIG p.202). The primary action on the right is named for what it does. Every toolbar item also has a menu command, which the HIG requires (p.200), but a browser page has no menu bar, so this is an open decision (section 6).

Split view. The divider is 1px, with a 2px hot zone on each side, which matches the HIG zero-width splitter (p.337). Keyboard resizing is not in the HIG, so the divider is not keyboard-resizable in this proposal.

Focus. Exactly one pane per window has keyboard focus, and it gets the 1px rose line on its header (spec 9.7). The focused selection gradient appears in that pane only.

Keyboard. Tab cycles the source list, the toolbar and the content in reading order (A11Y-12, HIG p.110). Arrow keys stay inside a control (A11Y-14). The window itself has no shortcut for switching views in this proposal; the source list is the switch.

### 4.3 Status and staging (git)

Layout. Three columns: the source list, a 300px changes pane, and a wide diff pane. The changes pane has a segmented control in its header, Unstaged and Staged, whose chosen segment uses the inverted fill (spec 8.3). Each file row has a checkbox. The diff pane shows the selected file's hunks, and each hunk has its own checkbox.

Hierarchy. Hunk staging is git-only, because jj has no index. The diff pane header is the file name with the hunk count in dim mono. The status line's first segment is the state: "3 unstaged" in Paused, because the changes need a decision. A notice slides in after a stage action, with an Undo link in mono link colour (spec 12.4). The notice stays out of the toolbar area (spec 12.4).

Keyboard. Space toggles the focused file or hunk checkbox (A11Y-17). Tab moves between the segmented control, the file list and the diff. Ctrl and Enter commit when focus is in the composer (see 4.10). The notice's Undo is reachable with Tab and fires with Return (HIG p.241 default-button rule for non-destructive action).

Why. Hunk-level staging is in the operation matrix for git only. The HIG source for choosing between list and detail comes from the split view (p.336). Spec 8.3 governs the segmented control. The Paused state follows spec 3.3's "needs attention" meaning.

### 4.4 Log and graph

Layout. The source list, a wide table, and a 280px inspector on the right. The table has five columns: a graph column of 64px, the subject, the author, the commit, and the age. The author cell shows the real name, and the owner's own commits carry a quiet "you" after it (owner decision, 2026-12-15). The commit cell shows the short id, or the change id in jj, with any state after it in muted text: "not pushed" for a commit that has not been pushed, and "conflict" for a conflicted commit. The conflict marker is folded into this column, as the owner asked on 2026-12-15. Age is relative, as it is in the other lists. A single-line row is 26px (spec 7.2). A row whose subject wraps grows to fit, up to two lines. A subject longer than that ends in an ellipsis, and its full text is in the title attribute.

Hierarchy. The graph is drawn in muted ink, and the selected row's graph turns black on the focused selection gradient. Commits that have not been pushed are marked in the commit column with a dim "not pushed" label, not with colour. The inspector shows the selected commit's body and its actions. Cherry-pick and Revert are secondary, because they change the branch. Reset soft, Reset mixed and Reset hard each take the sheet in 4.8. Only hard is destructive.

Keyboard. Up and Down move the selection through the table (A11Y-14). Right moves focus into the inspector. Enter opens the commit's diff in 4.5. Esc returns focus to the table.

Why. HIG p.208 places a navigable collection in the source list, and p.336 places the detail beside it in a split view. The table has no row separators because spec 10.3 says rows are separated by nothing. Dense log tables may need alt-row striping (spec 10.3 allows it only for tables wider than six columns, and this table has five), so this is a test item, not a decision.

### 4.5 Diff

Layout. A file list (300px) on the left, the diff on the right. The toolbar holds a segmented control for the diff source (Working copy, Commit, Range), a toggle for ignoring whitespace, and a toggle for wrapping. Each file in the diff has a header, which is a pane header, and each hunk has a mono row above its lines.

Hierarchy. The diff is ink on content colour. Added and removed lines show only their `+` and `-` glyphs in colour: Running text ink for added, Failed text ink for removed. The line numbers are dim mono. No row is filled. This is item 3 in section 2.

Keyboard. Up and Down move between files in the list. Page Down and Page Up scroll the diff, and `n` and `p` move to the next and previous hunk (invented, see section 6). Space toggles the ignore-whitespace toggle when it has focus.

Why. The diff's colour rule comes from spec rule 3, which limits colour to live or trouble state. The toggles are plain controls, so spec 8.2 applies. The header uses the pane header from spec 9.7.

### 4.6 Refs and worktrees

Layout. The same window frame. The table has four columns: name, kind, target and ahead or behind. Toolbar: New branch as a secondary button, Delete as an item that opens the sheet in 4.8 (Delete is destructive, so it does not get a primary or a filled button).

Hierarchy. The table uses the focused selection on the selected row. Kind and target are dim mono. Ahead and behind are numbers in mono (spec 6.4).

Keyboard. Up and Down move through rows. Delete on a selected row opens the confirmation sheet. Return on a row checks it out.

### 4.7 Operation log (jj)

Layout. The same window with Operations under the Repository heading of the source list. The table holds the operation id, the time, and the description of each operation, newest first. The current operation carries a Running light, the only live thing on the screen.

Keyboard. Up and Down move. The restore action sits in the toolbar as a secondary button and opens the sheet in 4.8, because restoring an operation rewrites the working copy. Restoring is the same class of operation as jj op restore and gets the same confirmation.

Why. The op log is jj's undo surface. HIG p.241 covers confirmation for changes that cannot be reversed. Op restore is one of the operations the owner listed as asking first (section 4.8), so it opens a confirmation sheet in the red destructive style. It is red because restoring an operation can discard every operation after it.

### 4.8 Write confirmations (sheets)

Rule. Only destructive or history-rewriting writes get a confirmation sheet. These are reset (all three modes), discard of files or hunks, branch and bookmark delete, abandon, rebase, stash drop, op restore, workspace forget, jj restore-paths, and similar operations that remove or rewrite existing work. Everyday writes run immediately and show a notice with an Undo link. These are stage and unstage, commit, describe, new, stash push, and bookmark create and set (owner decision, 2026-12-15).

The owner made two explicit jj exceptions, also on 2026-12-15. First, squash, split and duplicate run at once and show a notice with an Undo link, even though squash and split rewrite history. They are everyday jj writes, not sheets. Second, restore-paths is destructive, because it discards the working-copy edits in the paths named, so it gets a red sheet in the destructive style. Push is outward-facing and keeps its dry-run sheet, as section 4.9 says. Op restore is a red sheet as well (section 4.7). A sheet is attached below the frame band and centred, as HIG p.236 and 237 describe, because lazyfag has one window per repository.

Structure of a sheet. A bold message, written as a complete sentence (HIG p.238, "often presented as a question"), then informative text that states the consequence and any way out (HIG p.238). Below that, two labelled blocks. "Command to run" shows the exact command, and "Affected" lists the revisions or refs it touches. Then the buttons. Cancel is tertiary on the left. The action button on the right names the action (HIG p.241, spec 12.2), for example "Delete branch", never "OK".

Destructive sheets. The sheet outline takes the Failed colour with the destructive glow on Dark (spec 12.2), and the action button takes the Destructive confirmation style: Failed fill, black 700 label (spec 8.1). Cancel is the default button. Return cancels. This follows HIG A11Y-25, which says a dangerous action should not be the default.

Non-destructive writes. Everyday writes take no sheet. They run at once and report through the notice with its Undo link. A commit, a describe, a stage, or a jj squash, split or duplicate is one of these. Where a write is outward-facing, such as a push, section 4.9 governs it, and it is not covered by this rule.

Keyboard. Focus moves into the sheet when it opens (A11Y-12) and returns to the invoking control on close (HIG sheet spec). Return activates the default button, which is Cancel on a destructive sheet and the primary otherwise (A11Y-23). Esc cancels (A11Y-24). Tab cycles the buttons and the command block. The command block is selectable text (A11Y-30), so a user can copy the command.

Position. The HIG puts a sheet emerging from the title bar. The spec puts it at the bottom of the toolbar (spec 12.3). Both are above the content. This proposal attaches the sheet to the bottom edge of the frame band, which contains the title row and the toolbar. This choice is listed as a conflict in section 5.

Mockup. Confirm delete (the branch delete sheet) and Push review both show this structure.

### 4.9 Push dry-run review

Layout. A sheet with a bold message ("Push 1 branch to origin?"), an informative paragraph, and a table. The table's rows are the refs to push. Each has a checkbox, the branch name, the local to remote change and the dry-run result. Below the table is the exact command that the dry run ran.

Hierarchy and rule. Push always runs a dry run first, as the operation matrix says. The dry-run result is shown, nothing is sent until the user confirms, and a rejected ref is listed with its reason in Failed text. A rejected ref cannot be checked. The action button names only the refs that will be pushed ("Push 1 branch"), and it is primary because a normal push is not destructive. If the user wants a force push, that is a separate destructive sheet with the Destructive confirmation style, not a checkbox here.

Keyboard. Tab moves through the checkboxes and buttons. Space toggles a checkbox. Ctrl and Enter push the checked refs. Esc cancels. Run dry run again is secondary, and it refreshes the table in place.

Why. The sheet form is required by HIG p.236 and 237 because the push is specific to one repository. The table has a header row. HIG p.210 says source lists have no headers, but this is a checklist, not a source list, so the header is my choice.

### 4.10 Composer (commit message and release notes)

Layout. The source list has a Write section holding Commit message and Release notes. The wide pane holds a Subject field, a Body field, and a help line. A 280px inspector holds a preview of the message as it will look in the log. A segmented control in the toolbar switches between the two composers, and the chosen segment is filled (spec 8.3).

Hierarchy. The Subject is a field with a live readout, for example "36 / 72", in dim mono, so the length is visible without a warning colour. The readout stays dim until the limit is passed. The Body is a textarea in mono (spec 6.1 gives fields mono by default). The primary button names the commit ("Commit staged changes") and shows its shortcut inside the button in dim mono.

Keyboard. Tab moves from Subject to Body to the buttons. Ctrl and Enter commits from anywhere in the composer. Esc cancels the composer and returns focus to the source list. Release notes uses the same fields and the same commands, and its primary action is "Create release", which is a remote write and so opens the sheet pattern in 4.8.

Why. Spec 8.6 covers fields, 8.1 the primary button, and 9.7 the pane header. The composer is a form, so HIG p.347 to 350 governs label and control alignment: labels share one left edge and controls share one left edge. The HIG's "Preferences window" example (p.347) is the closest pattern to a form with a stack of fields.

## 5. Conflicts between the sources

These need your decision before implementation. I stopped on each one and chose a reading only so the mockups could be drawn. You said to tell you about inconsistencies, so this is that list.

1. Progress fill. Plan T17 sets `progress.fill` to `#F2F2F7`. Spec 8.8 says white (`#FFFFFF`) on Dark and `#0A0A0E` on Light. Spec 3.1 says "do not replace `#FFFFFF` with an off-white." The mockup uses `#FFFFFF`, following the spec. The plan needs to be corrected or the rule needs an exception.
2. Sheet position. HIG p.236 says a sheet emerges from the title bar. Spec 12.3 says it attaches to the bottom edge of the toolbar. The mockup attaches it to the bottom of the frame band. If you want the HIG version, the sheet would sit on the title row and cover the toolbar.
3. Dialog title. HIG p.238 says an alert has no title. Spec 12.2 gives dialogs a 17/700 title. This proposal uses sheets, which have no title in the HIG, and it draws the bold message in the title slot. Modal app-level dialogs, if any are added later, would need the spec's title.
4. Menu commands. HIG p.200 says every toolbar item must also be a menu command. A browser page has no menu bar. This proposal has no equivalent. A command palette would fill the gap, but it is new UI, so it needs your approval.
5. Focus ring position. Spec 3.2 says the Dark focus ring is "1 px inside." Spec 8.1 says the focus ring is "drawn outside the layout bounds." These can both be true if the ring is 1px inside its box and the box is outside layout, but the spec does not say so. The mockup draws it as a 1px inner ring plus the glow.
6. Chosen-segment black. Spec 8.3 says chosen segments are "black in Light." Spec 3.2 uses `#0A0A0E` for the chosen fill and the Light ink. The mockup uses `#0A0A0E`, which follows the palette. The spec's own rule against near-black would say `#000000`, so this needs one answer.
7. Dark focus ring and inactive-window glow are described in the spec for a native toolkit. The web needs to decide what "window inactive" means for a browser tab. The mockup treats the window as inactive when the page loses focus, which is not in the spec.

I also checked the spec's contrast claims with a script. All checked pairs passed their stated ratios, so no contrast conflict was found.

## 6. Invented or uncovered decisions

The list below is everything I had to decide that neither source covers. Each one is a proposal.

1. Web translations of the native window model: repo as a browser page at a URL, tab-per-repo or a new window, and how "window is key" maps to page focus.
2. Fonts. **Resolved.** The owner confirmed that Geist is open-licensed. lazyfag vendors the Geist and Geist Mono variable fonts in `src/web/public/fonts/` (`Geist-VariableFont_wght.ttf`, `GeistMono-VariableFont_wght.ttf`) with the SIL Open Font License text in `OFL.txt` beside them. faggit's `/_/static/` paths are not used. The mockup still falls back to system fonts, and its screenshot reflects that.
3. Dashboard columns Size, Build dirs and Activity are shown as "not scanned" until M2. The Activity column's content (changed files, behind counts) is my choice of summary.
4. Ownership verdict colours. Verdicts are text. Only `unknown` gets a Paused light. Using a signal for "mine" or "not mine" would invent meaning, so I did not.
5. Mapping of "unknown" to Paused. Spec 3.3 defines Paused as "needs attention," which I read as a decision the user must make. That reading is mine.
6. Remote-write confirmations. Fetch and pull are not destructive and use no sheet. A non-forced push uses a sheet because it is remote and visible. The spec says nothing about remote-write sheets.
7. Jj op restore and jj restore-paths use the red destructive sheet (sections 4.7 and 4.8). The owner decided this on 2026-12-15, replacing the plain-confirmation reading I first drew.
8. Diff colouring: no row fills, glyph colour only. Geist defines no diff tokens. This is my interpretation of rule 3.
9. Syntax highlighting: no hue, weight and ink-muted only. Spec 14.3 allows syntax colours but defines none, so this is a proposal.
10. Text selection colour: structure-coloured selection with ink. Geist defines none.
11. Keyboard shortcuts: `/` focuses the filter, `n` and `p` move between hunks, Ctrl and Enter commits or pushes. The HIG gives Tab, arrows, Return, Esc, Space and Command-period (A11Y-12 to 25). Those are used where the HIG applies. The others are new. Browser-reserved keys (Ctrl+W, Ctrl+T, Ctrl+R, Ctrl+L, Ctrl+F, Ctrl+S, Ctrl+P, and their Cmd equivalents on macOS) are avoided, which follows A11Y-19 for the host system.
12. Keyboard resizing of the split view. The HIG does not cover it (p.337), so it is not offered.
13. Notices stack at the bottom right of the window, 340px wide, following spec 12.4. The web uses a notice per action with an Undo link. Notice timeout and stacking limits are mine.
14. Empty states, error states and loading states (no repositories, scan failed, dry run timed out). Spec 17 and A11Y-33 require text, but the wording and layout are mine, and none are in the mockups.
15. Alt-row striping is off by default. Log and refs tables have five and four columns, so spec 10.3's rule for opt-in striping does not apply. Whether dense tables need it is a test, not a decision.
16. Composer limits: a 72-column subject guide and wrapping the body near 72 columns. The 72 is a convention I chose, not a rule from either source.
17. The Commit column in the log marks unpushed commits with a text label. The HIG and spec are silent on marking state in a list without colour, so this is my choice.
18. The identity colour for lazyfag. Spec 3.4 says the app sets its own, and suggests values for other apps only. The mockup uses the rose default, which spec 3.4 says applies when nothing is set.
19. Responsive behaviour at narrow widths. Spec 9.8 has sizes for windows. The web needs to decide at which width the source list collapses. The mockup does not show it.
20. Light and Dark selection rules. Spec 3.2 gives identical focused-selection values in both appearances, so I used them as written.
21. Evidence text in the dashboard truncates at the 1040px mockup width. The fix is to move the evidence onto a second line or into a tooltip. The mockup does not show the fix, so it is an open layout decision.

## 7. Decisions needed from you

1. Approve or change the translation of the native window model to browser pages (section 6, item 1).
2. Resolve the conflicts in section 5, especially the progress colour (item 1), the sheet position (item 2) and the menu-command rule (item 4).
3. Confirm font sourcing and licensing for Geist before any screen ships (section 6, item 2). Resolved: the owner confirmed the licence.
4. Confirm the invented items you want to keep, especially the syntax, diff and keyboard choices (items 8 to 11).

This proposal was written before implementation and approved by the owner, with the decisions in section 8.

## 8. Owner decisions (2026-12-15)

The owner approved this proposal. Conflicts resolve as follows. First, progress fill follows spec 8.8 rather than the plan's off-white: `#FFFFFF` on Dark and `#0A0A0E` on Light, as the token table gives. Second, sheets attach at the bottom of the frame band. Third, alerts and confirmation sheets have no title. Fourth, there is no command palette, and the HIG menu-command rule is waived for the browser. Fifth, the focus ring is drawn 1 px inside the bounds. Sixth, the chosen-segment fill is the palette token #0A0A0E. Seventh, a page without focus counts as an inactive window.

Keybindings are not final until they're cross-checked against lazygit (private-gitignore/lazygit, pkg/config/user_config.go defaults) and lazyjj. Follow their vocabulary where it's sane, and avoid common browser shortcuts such as Ctrl/Cmd+T, W, L, R, F, P, D, N, K, F5, F6, F11, F12, Alt+Left/Right, Ctrl+Tab, Backspace navigation, and Space scrolling outside lists. Record the final table in docs/keybindings.md, generated from one source of truth in code.

The owner also asked for a keybinding help panel, opened with `?` and closed with Esc or `?`. It lists every binding for the current screen grouped by section, is styled as a HIG panel with the approved tokens, is generated from the same keybinding table, and is keyboard- and focus-trap-correct.

## Owner addendum

The owner asked for two features after the proposal was approved. Both are
recorded here with where they sit on the screens. The placements are my
proposal and need the owner's confirmation before they are treated as
approved, because neither appears in the mockups.

### Appearance preference

The owner asked for the appearance to follow the system by default and to be
overridable. The override is a Preferences window, not a control on the
dashboard, because app settings live in a Preferences window (HIG).

- Entry point: a Preferences item in the dashboard toolbar, after the
  Rescan, Measure sizes and Build dirs actions and before the filter field
  (section 4.1). It opens the Preferences window at `/preferences`.
- The window has one setting, Appearance, as a segmented control with System,
  Light and Dark. System is the default. The chosen segment uses the chosen
  segment fill from section 1.
- Storage: the choice is a cookie named `lazyfag-appearance`, for one year,
  for this site only. The server writes it to the root element as
  `data-appearance`, so the first paint has the right colours and nothing
  flashes.
- System keeps the `prefers-color-scheme` rule. Light and Dark override it
  whatever the system says.

### Log table columns (owner decision, 2026-12-15)

The log table has the five columns in section 4.4, not the six it had. The owner asked for real author names with a "you" marker on the owner's own commits, matched by email as ownership is, in place of the "you" and "other" labels. The other flags fold into the commit column, and the age stays relative. The conflict marker now exists: a conflicted commit shows a muted "conflict" label in the commit column, next to its id (section 4.4). Long subjects wrap to two lines, and the row grows to fit. Single-line rows stay 26px.

### jj Evolution list

The owner asked to see how a jj change has been rewritten. The list sits in
the log inspector (section 4.4), which is shown for jj repositories only.

- Placement: an "Evolution" section below the inspector's evidence line. It
  lists earlier versions, newest first, each with its short commit id, how
  long ago its operation finished, and the operation's description (for
  example "describe commit" or "snapshot working copy").
- Keyboard: `v` in the log moves focus to the first version, Tab moves to the
  next, and Enter opens the selected version's interdiff. The key has no
  lazyjj or lazygit counterpart, because neither has an evolog key.
- Interdiff: choosing a version opens the diff view (section 4.5) with a note
  that it is an interdiff from the earlier version to the next newer one. The
  file list and patch then show the change between those two versions.
- Versions that change no file are hidden. A version is hidden when its
  interdiff to the version after it lists no changed files. That covers
  snapshot-only and description-only rewrites, which jj records in the evolog.
  The server applies the rule, so hidden entries cost the browser nothing. Two
  versions always stay: the newest earlier version, so the list starts at the
  last edit, and the oldest, so a change with real edits never shows an empty
  list. The "No changed files." note still appears when the interdiff view is
  opened for a hidden pair by hand.

### Branches, stashes and reset

The branch, stash and reset controls use patterns the design already has,
and each placement needs the owner's confirmation, like the two above. The
Stashes section sits between Branches and Remotes in the source list. It is
read only, as Branches is. Branch work happens in the Refs view (section 4.6).
A field there names a new branch at HEAD, and each local branch row has
Switch and Delete. Stash entries sit below the branches in the same view,
each with Apply, Pop and Drop. Stash push is a Stash button in the status
toolbar, after Unstage all. The log inspector (section 4.4) gives the selected
commit Reset soft, Reset mixed and Reset hard. All three modes ask first, as the owner decided on 2026-12-15. Soft and mixed
use the standard sheet, and hard uses the destructive sheet, which also saves
the tracked changes first. Every reset carries a server confirmation token. The
backend marks only hard as destructive. Soft and mixed still offer Undo in
their notice, because the journal can reverse them.

Keys follow lazygit where it has a counterpart. `n` names a new branch, Return
or Space switches to a branch or applies a stash, `d` deletes or drops, and
`g` pops a stash. `s` stashes from the status view. `g` in the log moves focus
to the reset buttons. Delete takes `d`, not `D`, because lazygit uses `d` to
remove and `D` for its reset menu. A switch that git refuses, such as one
that would overwrite local edits, leaves the tree and HEAD alone. The notice
then shows a generic failure, because the server does not pass git's own
reason through yet.

### Confirmation sheets only for destructive writes (owner decision, 2026-12-15)

The owner decided that a sheet is shown only for a destructive or history-rewriting write. Section 4.8 states the rule. Reset in all three modes, discard, branch and bookmark delete, abandon, rebase, stash drop, op restore and workspace forget get a sheet. Stage, unstage, commit, describe, new, stash push and bookmark create or set run at once and show a notice with Undo. This replaces the earlier reading that every write is a sheet. The jj placements in the log inspector and the Refs and worktrees views follow this rule.

### jj exceptions, op restore and the log conflict marker (owner decisions, 2026-12-15)

The owner settled four points that section 4 now states. Each is recorded here as well.

1. Squash, split and duplicate run at once and show a notice with Undo. This is the explicit jj exception to the sheet rule in section 4.8, even though squash and split rewrite history.
2. Restore-paths gets a red destructive sheet, because it discards the working-copy edits in the paths named.
3. Push keeps its dry-run sheet (section 4.9).
4. Op restore gets a red destructive sheet, not the plain confirmation first drawn in section 4.7. It can discard every operation after the one restored.
5. The log's conflict marker exists. It is a muted "conflict" label in the commit column, as described under "Log table columns" above.
6. Wrapping in the log and the dashboard: a single-line row stays 26px. A row whose primary text wraps grows to fit, up to two lines, and then ends in an ellipsis with the full text in its title. Section 4.4 has the rule for the log.
7. Related repositories on the dashboard (worktrees, workspaces and nested repositories of one project) are collapsed under their parent by default. The parent row has a disclosure triangle and an "N related" count. Right and Left expand and collapse the focused row, and the open state lasts for the browser session.
8. The Files and History screens are specified in `files-history.md`, approved without changes.
