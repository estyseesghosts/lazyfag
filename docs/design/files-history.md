# lazyfag design addendum 2: Files, file view and History

Status: proposal. Nothing here is built, shipped or approved. Per the project
rules, no UI goes into the repository until the owner confirms it. The screens
extend `docs/design/design.md` and reuse its tokens, layout and rules. Where
this addendum conflicts with that file, the conflict is listed in section 7.

Companion file: `files-history-mockups.html` (three screens, each in Geist Dark and Geist
Light, static, no external requests). Screenshots sit beside it as
`mockups2-*.png`. The sample commits, names and counts are invented, and the
chart values are synthetic.

## 1. Summary

Three screens are added to the repository window. Files shows one folder at
one revision, with each entry's latest commit, and renders the README below
the listing. The file view opens one file with line numbers, an optional
blame gutter and a raw link. History summarises the whole commit history as
weekly counts split into yours and others, then filters it and lists the
matching commits. Files and History sit in the source list beside Status and
Log. Log stays the graph, and History does not replace it.

The hard part is the last-commit column. A naive version asks git once per
entry, which is fast for a handful of entries and slow for a large folder.
The design below reads history once and stops early, and it keeps a small
cache so that a repository which has only gained a few commits needs only a
scan of those new commits. Section 4 gives the measurements, and the refresh
cost is not yet measured.

## 2. Files and the file view

### 2.1 Where they sit

The source list keeps its two levels. The Repository heading gains Files
after Status, and History after Log:

Status, Files, Log, History, Diff, Refs (and Operations for jj). Branches and
Remotes stay as they are.

The file view is not a source-list entry. It is a state of Files. Opening a
file keeps the source row Files selected, and the pane header shows the path
as breadcrumbs, each segment linking back to that folder. This follows the
split-view pattern in design section 4.2: the source list changes the view,
and the pane changes what the view shows.

### 2.2 The revision

The toolbar has a revision control, labelled with the ref name, for example
"Revision: main". It defaults to HEAD for git and to `@` for jj. In jj, `@`
is the working-copy change, and reads pass `--ignore-working-copy`, so a
listing shows the last snapshot, not the disk. The status line says which
snapshot it shows. The listing never shows uncommitted disk state, because
that is what Status is for. This keeps Files a pure read of a revision, as
the existing read views already are.

Entries that are symlinks show their target in dim mono and are never
followed, which matches the monitoring rule for sizes. A submodule shows its
pinned id in dim mono. A nested repository known to lazyfag shows a repo
badge and links to its own window, as faggit does (section 6).

### 2.3 The listing

The listing is a table with four columns: Name, Last commit, Commit and Age.
Folders come first and carry a trailing slash, then files. Both groups sort
in natural, case-insensitive order, which is the rule faggit uses and which
suits names like `v2` and `v10`.

The column widths follow from the content, not from a fixed share of the
pane. The current build splits columns equally because its `.table` rule uses
`table-layout: fixed` with no column widths, and its cells use `nowrap` with
an ellipsis. That is the cause of the truncation the owner saw. The fix is
three rules. Commit id, Age and the author column are "fit" columns, sized to
their widest cell and never wrapped. Names are fit columns too, and they never
wrap or truncate, since a name is the one thing a reader must be able to see.
The Last commit subject is the flexible column. It takes the remaining width
and wraps onto up to two lines, then ends with an ellipsis only at the second
line's end. Where a subject is longer than that, the full text sits in the
tooltip and in the commit view.

This last part is the one conflict with the approved design. Design section
4.4 and section 4.1 say rows are 26px, from spec 7.2. A wrapped subject makes
its row taller, and the owner's feedback asks for wrapping. The proposal is
that single-line rows stay 26px and a row grows only when its subject wraps.
This needs the owner's decision (section 7).

### 2.4 Where the latest commit comes from

Section 4 gives the cost. The method is one `git log` pass over the revision,
with `--name-only` and NUL separators, streaming output and stopping as soon
as every child of the folder has an answer. The first commit that touches a
child is that child's latest commit, because the walk goes newest first. The
pass covers reachable commits in date order. For a path that changed only on
a side branch that later merged, the answer is the side-branch commit. I have
not checked what GitHub shows for merges, so the rule here is ours and it is
flagged in section 6.

The result is cached per repository and per folder. The cache stores only the
answers for that folder's current children, which is a few hundred bytes per
entry. It is keyed by the revision's commit id. When the tip moves forward,
the next read scans only the new range, `old..new`, and updates the children
that appear in it. When the tip does not descend from the cached commit, as
after a rebase or an amend, the cache is discarded and the full pass runs
again. Those are the two cases that matter, and the cache follows the same
fingerprint scheme as the monitoring figures in `docs/ARCHITECTURE.md`.

For jj, the equivalent is one `jj log` over the ancestors of the revision,
with a template that prints each commit's id, committer time, first line of
the description and the paths in `self.diff().files()`. The same early stop
applies. I measured the template on the 130-commit lazyjj repository only, at
about 15 ms, and I have not measured it at 24,000 commits. Each commit's diff
is computed, so the jj cost may be far higher than the git cost. That is the
largest unknown in this addendum (section 4).

### 2.5 The README

If the folder has a README.md (or README, README.txt or readme.md, in that
order) at the revision, it renders below the listing, under a pane header that
names the file. A README is the first thing a reader wants after a folder, so
it sits in the same scroll pane, not in a tab.

The renderer supports a fixed subset of Markdown: ATX headings, paragraphs,
emphasis and strong text, inline code, fenced code without highlighting,
bulleted and numbered lists, block quotes, pipe tables, and links. Raw HTML is
escaped and shown as text. Links may use only the http, https and mailto
schemes, or be relative paths within the repository, and a relative link
resolves to the file view at the same revision. An image is shown as its alt
text and a link to its raw file. It is never loaded, which keeps the page free
of remote requests and keeps the existing Content Security Policy as it is.
A README over 512 KB is not rendered, and the pane offers the raw view instead.

I would write the renderer in-house. The subset is small, and a renderer that
can only produce a fixed set of nodes leaves less to sanitise than a general
Markdown library with a filter bolted on. lazyfag has no Markdown dependency
today. faggit uses a `marked`-based parser with a tag allowlist, and that is a
reasonable alternative if the owner prefers the dependency. It is a decision
for the owner, listed in section 6.

### 2.6 The file view

The file view shows one file at one revision. The pane header holds the
breadcrumbs and a meta line with the line count and the revision. The toolbar
holds a segmented control, Code or Blame, where the chosen segment is filled
as design section 3 requires. It also holds Raw, History of file, Copy path,
and a whitespace option for blame.

Code view is a table of line numbers in Geist Mono 12/18, dim, followed by the
code in Geist Mono 12/18, ink. There is no syntax hue, which is the rule from
design section 2 item 7. Keywords take weight 600 in ink, and comments take
muted ink. That is still a proposal, and the owner has not yet approved it.
Long lines do not wrap by default. The line scrolls inside the pane, so
nothing is cut off, and the wrap toggle (key `w`) wraps the lines when a
reader wants that. The wrap toggle matches the one design section 4.5 already
gives the diff view.

Blame view adds a gutter. Each group of consecutive lines from one commit
shows the commit id, the author, the age and the subject once, spanning the
group's rows. The subject wraps within its column, and the group grows to hold
it. Lines that share a commit take a 1px structure line above the group. The
author column carries the same "you" marker as the log, matched by email. The
gutter has no age colour. faggit colours its blame gutter by a ramp of age
buckets, which is a hue used to encode a number, so I did not carry it over.

Blame is computed with `git blame --porcelain` at the revision, or the jj
equivalent, `jj file annotate`. It runs under a time limit of 3 seconds. When
the limit is reached, the view shows the code with a note that blame timed out,
and the Blame segment stays available so the reader can retry. Files larger
than 1 MB are not shown inline, and the pane offers Raw instead. That
threshold is my own (section 6).

## 3. History overview

### 3.1 What it is for, and how it differs from Log

Log answers "what happened around this commit". It draws the graph, pages
100 commits at a time by position, and its inspector holds the actions for
the selected commit. History answers "what does this history look like, and
which commits match". It has no graph, no paging by position and no write
actions. It is a summary above a flat, filterable list. A row in History opens
the commit in Log at that point, using the Log URL that already exists
(`/repos/<id>/log?page=1&commit=<sha>`). So the two views hand off to each
other, and neither copies the other.

I would not let History replace Log's paging. Log is the place to move
through the graph, and the owner's existing key map depends on it. History is
the place where the entire history can be counted and searched without paging.

### 3.2 The activity summary

The summary is a column chart of commits per week, over the last 52 weeks by
default. Each column stacks two series, yours on top and others below, with a
2px surface gap between them. The gap separates the segments without a stroke,
as the dataviz guidance asks. A column is at most 24px wide. Its data end is
rounded by 4px, and its baseline is square.

The range can be 52 weeks, 2 years, or all time. Beyond 104 weeks the chart
switches to monthly columns, so the number of columns stays readable. Every
range keeps the same stacking rule.

Stat tiles above the chart give four numbers for the range: commits, yours,
others and the busiest week. Each has a sentence-case label, a value in the
sans at 22/28 weight 600, and a dim mono note that says what the value counts.
The values are proportional, not tabular, because they are single large
numbers, and only the table view uses tabular figures.

Two series need a legend, so the summary carries one: a square key beside
"You" and a square key beside "Others". Labels sit only on the busiest week
and on the latest week. Each shows one number, the commit count for that
column. Every other value is reachable through the tooltip on each column and
through the Table view, which is the toolbar's second segment. The Table view
is required for every chart, and it holds the same counts per week.

On colour, the Geist tokens have no categorical palette, and the design
deliberately has no data hue. I mapped the series to the Geist ink tokens.
"Yours" is ink, at 100% white in Dark and near-black in Light. "Others" is
the dim ink, a neutral gray. That is an emphasis form in the dataviz terms:
one series is the subject, and the rest are context. I ran the dataviz
validator on the pair. It reports a lightness-band and chroma-floor failure,
because both colours are neutral, and it passes the colour-vision and contrast
checks. The failure is expected for a neutral pair, so it is not a waiver, and
I have not invented a hue to pass it. The alternative is the rose identity
colour for "yours". I rejected that, because design rule 3 keeps colour for
live or troubled state, and rose already marks focus. The owner may still want
it, and it is listed in section 6.

### 3.3 Filters

All filters sit in one row above the chart, as the dataviz guidance asks. They
combine with AND, and every chart, stat tile and result re-renders against the
same slice.

Author is a segmented control: All, Mine and Others. The chosen segment is
filled, as design rule 2 requires. "Mine" is matched by email, including the
GitHub noreply address, as ownership already is. That follows the owner's
decision of 2026-12-15 in the project memory.

Path restricts to commits that touch a path, which is the same as passing
`-- <path>` to git log. It accepts a folder or a file.

Dates is a button that opens a list of presets: last 52 weeks, last 12 months,
this year, and all time, with a custom range behind a hairline in the footer.
The preset list follows the date-picker guidance from the dataviz skill.

Search matches the subject and body (`--grep`, case-insensitive), or the
author name and email (`--author`). It starts after a short pause, not on
every keystroke. The field also accepts a commit id prefix. When the input is
a hexadecimal string of 7 to 40 characters that resolves to a commit, the
result list opens that commit in Log instead. That last rule is my own
addition.

Each filter's cost is in section 4. Search is the most expensive filter, and
it is the only one that can take more than 100 ms on a large repository.

### 3.4 Results

Below the chart is a flat list of the matching commits, paged 100 at a time
like Log. Its columns are Subject, Author, Commit and Date. Subject is the
flexible column and it wraps. Author and Commit are fit columns, and Date is
an ISO date in mono. The Date column uses the calendar date rather than a
relative age. A history search can span years, and a fixed date stays
readable when the same list is opened next week. This is my choice, and it is
listed in section 8.

## 4. Performance

I measured read-only git commands on the azahar checkout in
`~/workdir/nintendo-homebrew`, which has 11,356 commits and a commit-graph.
The machine has 32 cores, so these are optimistic. Each figure is a single
run, timed around the command, except the 17-lookup and early-stop counts,
which are one run each too. I did not measure at 24,000
commits. The budget below extrapolates linearly, and the owner should treat
it as an estimate until it is measured on a repository of that size.

| Operation on 11,356 commits        | Measured                                              | Scaled to 24k (estimate)      |
| ---------------------------------- | ----------------------------------------------------- | ----------------------------- |
| One name-only pass, whole history  | 262 ms                                                | about 0.6 s                   |
| Same pass, stopped early           | 7,270 of 11,356 commits read; time not measured apart | under 0.6 s (the full pass)   |
| 17 per-entry `git log -1` lookups  | 33 ms                                                 | scales with entries, not kept |
| Commit id, author and time, all    | 44 to 51 ms                                           | about 0.1 s                   |
| Search `--grep` (case-insensitive) | 47 ms                                                 | about 0.1 s                   |
| Author filter                      | 48 ms                                                 | about 0.1 s                   |
| Path filter, `src`                 | 81 ms                                                 | about 0.2 s                   |
| Path plus search                   | 117 ms                                                | about 0.25 s                  |
| Date filter, since 2025            | 2 ms                                                  | negligible                    |
| Commit count                       | 4 ms                                                  | negligible                    |
| Log page at offset 9,900           | 3 ms                                                  | negligible                    |
| Blame, 185k-line generated file    | 38 ms                                                 | not representative            |

The early stop is the important number. On azahar, every root entry had a
latest commit after 7,270 of 11,356 commits, so a root listing reads about
two thirds of the history at most. Folders with old entries read further, and
a folder whose entry was last changed at the first commit reads everything.
The 3-second blame limit and a proposed 5-second limit on the walk are both
there so that the worst case cannot hold the page.

The budget I propose is these three numbers. A cold listing of any folder
finishes within 1 second on a 24,000-commit repository. A warm listing, where
the tip has not moved, finishes within 50 ms, because it is a cache read. A
listing after a few new commits finishes within 100 ms, because it scans only
the new range. A search or path filter finishes within 250 ms, and a search
that takes longer shows a spinner in the result list. The chart is computed
from the same cached timestamps, so it costs one pass, which is about 0.1 s
cold.

The jj numbers are not in the table, because I have not measured them at
scale. The lazyjj template took about 15 ms on 130 commits, and jj computes a
diff for each commit it visits. I would not accept the 1-second budget for jj
until it is measured. If it is too slow, the jj listing falls back to one
`files()` revset per child, which is slower per entry but has no per-commit
diff cost on unrelated history.

## 5. Keyboard

The bindings below extend the table in `src/web/keybindings.ts`. The help
panel and `docs/keybindings.md` are generated from that table, so these keys
are not final until they are added there. Design section 8 asks that the
final table be cross-checked against lazygit and lazyjj. I did that, and the
reference column names the source. "Invented" marks a key that neither tool
has in the same role.

| Scope     | Keys    | Action                                          | Reference                                                   |
| --------- | ------- | ----------------------------------------------- | ----------------------------------------------------------- |
| Files     | Enter   | Open the folder, or the file's view             | lazyjj log_tab OpenFiles "enter"                            |
| Files     | u       | Go up one folder                                | invented; lazygit has no folder parent key                  |
| Files     | /       | Filter the names in this folder                 | lazygit StartSearch "/"                                     |
| Files     | @       | Show the revision's current change, HEAD on git | lazyjj log_tab FocusCurrent "@"                             |
| Files     | y       | Copy the path                                   | lazygit Files CopyFileInfoToClipboard "y"                   |
| Files     | o       | Open the raw file in a new tab                  | lazygit Universal OpenFile "o", in spirit                   |
| File view | b       | Toggle blame                                    | invented; lazygit b is bisect in another panel              |
| File view | w       | Wrap long lines                                 | design section 4.5 wrap toggle; lazyjj ToggleDiffFormat "w" |
| File view | o       | Open the raw file in a new tab                  | as Files                                                    |
| File view | y       | Copy the path                                   | as Files                                                    |
| File view | u       | Go up one folder                                | as Files                                                    |
| File view | Enter   | On a blame row, open the commit in Log          | lazyjj log_tab OpenFiles "enter"                            |
| History   | /       | Focus the search field                          | lazygit StartSearch "/"                                     |
| History   | m       | Cycle the author filter: All, Mine, Others      | invented                                                    |
| History   | t       | Cycle the date preset                           | invented                                                    |
| History   | T       | Toggle Chart and Table                          | invented; uppercase, so it does not clash with t            |
| History   | Enter   | On a result, open the commit in Log             | lazyjj log_tab OpenFiles "enter"                            |
| History   | , and . | Newer and older page of results                 | lazygit PrevPage "," and NextPage "."                       |

The existing global bindings still apply to all three screens. `?` opens the
help panel, `Esc` closes it or clears the active filter, and `j`, `k` and the
arrows move through the list. `[` and `]` change the source-list view. Within
the History scope, I propose that `Esc` clears the search field first, then
the other filters, one step per press.

None of these keys is a browser shortcut in Chrome or Edge, and none uses a
Ctrl, Cmd or Alt modifier. Firefox has one catch. Its Quick Find starts on `/`
when focus is not in a text field, and the existing filter key already uses
`/`. This should be tested in Firefox before the key is kept. It is a
conflict with the approved design, and it is listed in section 6.

## 6. What I took from faggit, and what I left

faggit is the predecessor, and its file tree, blob and history pages are the
closest existing work. Its stylesheet is the garish one that design section
2 describes, so the visual language is not taken from it. Section 2 of the
design already lists the items I changed. I read its code for the mechanics.

I took the mechanics where they were sound. The last-commit lookup in
`src/git/log.ts` uses one `git log -z --name-only` pass, stops early, and
falls back to per-entry lookups. I kept the single pass and the early stop,
and I dropped the 5,000-commit cap and the 5-second limit in favour of the
incremental cache in section 2.4. The file table's dirs-first, numeric-aware
sort is the one I kept without change in concept. The blame view groups
consecutive lines from one commit, and I kept that grouping. The Markdown
sanitiser allows a fixed set of tags and attributes, and it checks URL schemes,
and I kept that discipline in the in-house renderer. The nested-repository
badge, with a link into that repository's own window, is also from faggit.

I deliberately left out the rose stripe on the top of every page, the gradient
on every current item, the tinted diff rows and status cells, and the
`--hl-*` syntax palette. Those are all listed in design section 2. I also left
out the age-bucket colour in the blame gutter, the language bar, the
Insights tabs and the code-frequency chart. The language bar is a colour
encoding of a share, which the design does not allow, and the other items are
outside the three screens. I did not carry over faggit's lazy "Load last-commit
info" fragment, because the cache makes the listing fast enough to render in
one go. I did not take its `marked` dependency as a default, for the reason
given in section 2.5.

## 7. Conflicts and inconsistencies

These need the owner's decision before implementation. They are what I found
while reading the approved documents and the current code, so I stopped on
each rather than choose a reading.

First, the wrap request and the row height do not agree. Design section 4.4
says "Rows are 26px (spec 7.2)", and section 4.1 has the same height for its
rows. The owner's feedback asks for wrapped text. I propose that single-line
rows stay 26px and wrapped rows grow. The owner has to choose, because spec
7.2 is the source of the 26px rule.

Second, design section 4.4 and the owner addendum on the log table both say
the log has no conflict marker yet. The most recent commit in the repository,
`7077232`, is titled "feat(log): flag conflicted commits in the log", and the
working copy has uncommitted changes to the log views. The design text looks
stale. I have not checked the live log page for the marker, so this is a
claim from the commit message, not from the page.

Third, the milestone for these screens is not settled. The project memory
puts read views in M3 and "advanced history" in M7. Files is a read view, so
it fits M3. The History overview is closer to advanced history, so it fits M7.
I could not tell which milestone the owner means, and the placement changes
when the cache and the jj template have to exist.

Fourth, the same screens need the monitoring cap question answered. The
architecture caps the author walk for ownership at 5,000 commits. History
counts the whole history, so the two numbers will differ for a large
repository. That is intentional, but the owner should know it.

## 8. Invented decisions

Every decision below is mine. None is covered by the approved design, the
spec or the owner's decisions. Each one is a proposal.

1. The Files revision defaults to HEAD on git and to `@` on jj, and the listing
   never shows uncommitted disk state.
2. Folders sort first, in natural case-insensitive order, with a trailing slash.
3. Names are fit columns and never wrap or truncate. Subjects wrap onto at
   most two lines, and only the subject column wraps.
4. Last commit uses the committer time for Age, not the author time.
5. The latest commit for an entry is the first reachable commit in date order
   that touches it. The rule does not check what GitHub does with merges.
6. The folder cache stores only the children of the folder, and it is keyed by
   commit id with an incremental scan of `old..new`.
7. The README search order is README.md, README, README.txt, readme.md.
8. The Markdown subset, the no-image-load rule and the 512 KB limit are mine.
   So is the choice of an in-house renderer over `marked`.
9. Keywords take weight 600 and comments take muted ink, as a proposal from
   design section 2 item 7, not yet approved.
10. Long code lines scroll inside the pane and do not wrap by default. The
    wrap toggle is `w`.
11. Blame has a 3-second limit. Files over 1 MB are not shown inline.
12. Blame gutter has no age colour.
13. The file view's whitespace option for blame is an extra toggle, which the
    design does not list.
14. The History summary uses yours and others in Geist ink tokens, as an
    emphasis form with a neutral context colour. The rose alternative was
    rejected and is an owner option.
15. The stacked column gap is 2px, and the bar cap is 24px, both from the
    dataviz guidance. The switch to monthly columns beyond 104 weeks is mine.
16. The four stat tiles and their labels are mine.
17. History search by commit-id prefix opens that commit in Log.
18. The Date column in History shows an ISO date, not a relative age.
19. Every key in section 5 that the reference column marks as invented.
20. Firefox's `/` quick find is assumed to be a risk. It has not been tested.
21. The 1-second, 50 ms, 100 ms and 250 ms budgets in section 4 are mine, and
    they rest on a linear extrapolation from 11,356 commits.
22. The jj listing is not budgeted, because it has not been measured at scale.
23. Subjects that run past two lines show their full text in a tooltip.
24. The dataviz validator result for the neutral pair is accepted as an
    expected failure for an emphasis form, not a categorical palette.
25. The Files and History placements in the source list, between Status and
    Log, and between Log and Diff, are my choice of order.

## 9. Measurements and reproduction

All measurements came from read-only git commands on
`~/workdir/nintendo-homebrew/azahar`, and from `jj log` on the lazyjj
checkout under `private-gitignore`. The mockup was rendered headless with the
Playwright package already in the repository's `node_modules`, using the
Chromium that Playwright has cached. Its layout check found no clipped cells
and no console errors. The check covers the cells, fields and status line of
each window, not the whole visual design.

The render and layout check left the repository untouched. Its scripts and the
chart generator sit in `~/.cache/lazyfag-work/design2/tools/`, and the
outputs sit in `~/.cache/lazyfag-work/design2/`.

## Owner approval (2026-12-15)

The owner approved this addendum and files-history-mockups.html with no changes. Decisions: history chart uses the neutral ink pair (yours = ink, others = dim ink), no rose. README rendering uses the small in-house Markdown subset renderer (escape everything, no images, 512 KB limit). Code view uses keyword weight 600 and muted comments, no hue. Wrapped rows follow the owner addendum rule in design.md (single-line rows 26px, wrapped rows grow to two lines). The screens are built right after M5, before M6.
