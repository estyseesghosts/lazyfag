/**
 * The repository window: a title row, a source list of views, one content pane
 * and a status line. Writes appear only where a view names them: the git staging
 * and composer views for a writable git repository, and the jj working copy and
 * composer for a jj repository. Layout follows docs/design/design.md section 4.2
 * and the views of 4.3 to 4.7.
 */

import type { RepoView, RepoWindowModel, ViewLoad } from '../../domain/repoWindow.ts';
import type {
  CommitDetail,
  ComposerView,
  DiffFile,
  DiffLine,
  GraphRow,
  LogEntry,
  OperationEntry,
  RefEntry,
  StagingHunk,
  StagingSide,
  StagingView,
  StashEntry,
  StatusView,
} from '../../domain/views.ts';
import type { Appearance } from '../appearance.ts';
import { formatAge, formatSince } from '../format.ts';
import { html, type RawHtml, raw } from '../html.ts';
import type { KeyScope } from '../keybindings.ts';
import { renderHelp } from './help.ts';
import { renderPage } from './shell.ts';

const VIEW_LABELS: Readonly<Record<RepoView, string>> = {
  status: 'Status',
  log: 'Log',
  diff: 'Diff',
  refs: 'Refs',
  worktrees: 'Worktrees',
  operations: 'Operations',
  commit: 'Commit message',
};

/** Views under the Repository heading of the source list. */
const REPOSITORY_VIEWS: readonly RepoView[] = [
  'status',
  'log',
  'diff',
  'refs',
  'worktrees',
  'operations',
];

/** Subject length the composer's readout measures against, from the design's composer section. */
const SUBJECT_GUIDE = 72;

/** Address of one view of a repository window, with an optional query. */
export function repoViewHref(repoId: string, view: RepoView, query: string = ''): string {
  return `/repos/${encodeURIComponent(repoId)}/${view}${query}`;
}

/** Width of one graph lane, in pixels. */
const LANE = 12;

/** Height of one table row, in pixels. */
const ROW = 26;

function laneX(column: number): number {
  return column * LANE + LANE / 2;
}

/** Inline SVG for one log row's graph. Classes carry the stroke; no inline styles. */
function graphSvg(graph: GraphRow): RawHtml {
  const width = Math.max(graph.width, graph.column + 1) * LANE;
  const mid = ROW / 2;
  const lines: string[] = [];
  for (const segment of graph.segments) {
    if (segment.kind === 'pass') {
      lines.push(
        `<line class="lane" x1="${laneX(segment.from)}" y1="0" x2="${laneX(segment.to)}" y2="${ROW}"/>`,
      );
    } else if (segment.kind === 'in') {
      lines.push(
        `<line class="lane" x1="${laneX(segment.from)}" y1="0" x2="${laneX(segment.to)}" y2="${mid}"/>`,
      );
    } else {
      lines.push(
        `<line class="lane" x1="${laneX(segment.from)}" y1="${mid}" x2="${laneX(segment.to)}" y2="${ROW}"/>`,
      );
    }
  }
  return raw(
    `<svg class="graph" width="${width}" height="${ROW}" aria-hidden="true" focusable="false">${lines.join('')}<circle class="node" cx="${laneX(graph.column)}" cy="${mid}" r="3.5"/></svg>`,
  );
}

function errorBlock(load: ViewLoad<unknown>): RawHtml | string {
  if (load.error === null) {
    return '';
  }
  return html`<p class="warnings" role="alert">${load.error}</p>`;
}

function statusView(load: ViewLoad<StatusView>): RawHtml {
  const data = load.data;
  if (data === null) {
    return html`${errorBlock(load)}`;
  }
  const tracking =
    data.upstream === null
      ? 'no upstream'
      : `${data.upstream}${data.ahead === null ? '' : ` ahead ${data.ahead}, behind ${data.behind ?? 0}`}`;
  return html`
    <dl class="facts">
      <dt>Head</dt><dd class="mono">${data.head === '' ? 'none' : data.head}${data.detached ? ' (detached)' : ''}</dd>
      <dt>Tracking</dt><dd>${tracking}</dd>
    </dl>
    ${errorBlock(load)}
    ${
      data.changes.length === 0
        ? html`<p class="empty">Nothing changed.</p>`
        : html`<table class="table">
            <thead><tr><th scope="col">State</th><th scope="col">Path</th><th scope="col">Staged</th></tr></thead>
            <tbody>${data.changes.map(
              (change) => html`<tr>
                <td class="verdict">${change.state}</td>
                <td class="path is-primary">${change.oldPath === null ? change.path : `${change.oldPath} → ${change.path}`}</td>
                <td>${change.staged === null ? '' : change.staged ? 'yes' : 'no'}</td>
              </tr>`,
            )}</tbody>
          </table>`
    }
    ${data.truncated ? html`<p class="muted">The list is cut at its limit; the rest is not shown.</p>` : ''}
  `;
}

/**
 * One log row, five columns as design 4.4 lays them out. The author keeps the real name and gets a
 * quiet "you" marker for the owner's own commits. Unpushed and conflict are muted words after the id,
 * so the commit column carries the state without a separate flags column.
 */
/** What jj calls a change with no description. Shown in the secondary ink, as jj shows it. */
const NO_DESCRIPTION = '(no description set)';

/** A subject as plain text, for a title attribute. */
function subjectText(subject: string): string {
  return subject === '' ? NO_DESCRIPTION : subject;
}

/** A subject as the table shows it. An empty subject shows the placeholder in the dim ink. */
function subjectHtml(subject: string): RawHtml {
  return subject === '' ? html`<span class="dim">${NO_DESCRIPTION}</span>` : html`${subject}`;
}

function logEntryRow(entry: LogEntry, nowMs: number, model: RepoWindowModel): RawHtml {
  const selected = entry.id === model.selected;
  const href = repoViewHref(
    model.repo.id,
    'log',
    `?page=${model.logPage}&commit=${encodeURIComponent(entry.id)}`,
  );
  return html`<tr class="${selected ? 'is-selected' : ''}">
    <td class="graph-cell">${graphSvg(entry.graph)}</td>
    <td class="subject is-primary"><div class="subject-line"><a class="subject-link" data-list-item href="${href}" title="${subjectText(entry.subject)}"${selected ? raw(' aria-current="true"') : ''}>${subjectHtml(entry.subject)}</a>${entry.refs.length > 0 ? html`<span class="badge">${entry.refs.join(', ')}</span>` : ''}</div></td>
    <td>${entry.authorName}${entry.mine ? html` <span class="muted">you</span>` : ''}</td>
    <td class="mono is-wrap">${entry.changeId ?? entry.shortId}${entry.unpushed ? html` <span class="muted">not pushed</span>` : ''}${entry.conflict ? html` <span class="muted">conflict</span>` : ''}</td>
    <td>${formatAge(entry.timeUnix, nowMs)}</td>
  </tr>`;
}

/** The inspector beside the log: the selected commit's message, its size and its parent. */
/**
 * The Evolution list for a jj change: its earlier versions, newest first, minus
 * the ones that change no file (the server decides, in loadEvolutionSteps). Each
 * links to the interdiff from that version to the one that replaced it. The list
 * is linear: a change with divergent or merged versions shows the chain the
 * evolog returns, one entry after another.
 */
function evolutionSection(model: RepoWindowModel, nowMs: number): RawHtml {
  const load = model.evolution;
  if (load === null) {
    return html``;
  }
  if (load.data === null) {
    return html`<section class="evolution" aria-label="Evolution"><h3 class="inspector-subhead">Evolution</h3>${errorBlock(load)}</section>`;
  }
  const steps = load.data;
  if (steps.length === 0) {
    return html`<section class="evolution" aria-label="Evolution"><h3 class="inspector-subhead">Evolution</h3><p class="evidence">No earlier versions.</p></section>`;
  }
  return html`<section class="evolution" aria-label="Evolution">
    <h3 class="inspector-subhead">Evolution</h3>
    <ul class="evolution-list">${steps.map((step) => {
      const older = step.version;
      const href = repoViewHref(
        model.repo.id,
        'diff',
        `?rev=${encodeURIComponent(step.newerCommitId)}&from=${encodeURIComponent(older.commitId)}`,
      );
      return html`<li><a class="evolution-link" data-evolution-item href="${href}"><span class="mono">${older.commitId.slice(0, 7)}</span> <span class="muted">${formatSince(older.timeUnix * 1000, nowMs)}</span><br><span>${older.operationDescription}</span></a></li>`;
    })}</ul>
  </section>`;
}

/**
 * Reset to the selected commit, in a writable git repository. All three modes ask first: soft and mixed
 * on the standard sheet, hard on the destructive sheet, which also saves the tracked changes.
 */
function resetActions(model: RepoWindowModel, target: string): RawHtml {
  if (model.writeRefusal !== null || model.vcs !== 'git') {
    return html``;
  }
  return html`<section class="reset-actions" aria-label="Reset to this commit">
    <h3 class="inspector-subhead">Reset to this commit</h3>
    <div class="row-inline">
      <button type="button" class="btn btn-small" data-write="reset" data-mode="soft" data-target="${target}">Reset soft</button>
      <button type="button" class="btn btn-small" data-write="reset" data-mode="mixed" data-target="${target}">Reset mixed</button>
      <button type="button" class="btn btn-tertiary btn-small" data-write="reset" data-mode="hard" data-target="${target}">Reset hard</button>
    </div>
  </section>`;
}

/** A radio group with the chosen segment filled. The first option is chosen. Each segment is a label around a visually hidden radio. */
function radioSegments(name: string, label: string, options: readonly [string, string][]): RawHtml {
  return html`<div class="seg seg-control" role="radiogroup" aria-label="${label}">
    ${options.map(
      ([value, text], index) => html`<label class="seg-item${index === 0 ? ' is-on' : ''}">
        <input type="radio" name="${name}" value="${value}"${index === 0 ? raw(' checked') : ''}>
        <span>${text}</span>
      </label>`,
    )}
  </div>`;
}

/**
 * The rebase form in a jj change's inspector. The mode and the placement are radio segments, the
 * destination is a field, and Rebase opens the sheet that lists every change the rebase rewrites.
 */
function rebaseForm(repoId: string, revision: string): RawHtml {
  return html`<form class="rebase-form" id="rebase-form" data-repo="${repoId}" data-rev="${revision}">
    <fieldset class="pref-row">
      <legend class="pref-label">Move</legend>
      ${radioSegments('mode', 'What to move', [
        ['revision', 'This change'],
        ['source', 'With children'],
        ['branch', 'Its branch'],
      ])}
    </fieldset>
    <fieldset class="pref-row field-gap">
      <legend class="pref-label">Place</legend>
      ${radioSegments('placement', 'Where to place it', [
        ['onto', 'Onto'],
        ['after', 'After'],
        ['before', 'Before'],
      ])}
    </fieldset>
    <label class="field-label field-gap" for="rebase-destination">Destination</label>
    <div class="row-inline">
      <input id="rebase-destination" class="field grow-field" name="destination" autocomplete="off" spellcheck="false" required>
      <button type="submit" class="btn">Rebase</button>
    </div>
    <p class="field-help">A change id, a commit id, @ or @-. This change moves; its children follow, as jj rebase does. The sheet lists every change the rebase rewrites before anything runs.</p>
  </form>`;
}

/**
 * The actions for the selected change in a jj log: new, describe, squash into the parent, duplicate and
 * abandon, then the rebase form. Each button runs its jj operation with the operation the page was read at.
 */
function jjChangeActions(model: RepoWindowModel, detail: CommitDetail): RawHtml {
  if (model.vcs !== 'jj' || detail.changeId === null || model.operationId === null) {
    return html``;
  }
  const repoId = model.repo.id;
  const revision = detail.changeId;
  const parent = detail.parents[0];
  const describeHref = repoViewHref(
    repoId,
    'commit',
    `?mode=describe&rev=${encodeURIComponent(revision)}`,
  );
  return html`<section class="change-actions" aria-label="Change actions">
    <h3 class="inspector-subhead">Change</h3>
    <div class="row-inline action-row">
      <button type="button" class="btn btn-small" data-write="jj-new-on" data-rev="${revision}">New on it</button>
      <a class="btn btn-small" data-action="jj.describe" href="${describeHref}">Describe</a>
      <button type="button" class="btn btn-small" data-write="jj-squash-parent" data-rev="${revision}" data-into="${parent ?? ''}"${parent === undefined ? raw(' disabled') : ''}>Squash into parent</button>
      <button type="button" class="btn btn-small" data-write="jj-duplicate" data-rev="${revision}">Duplicate</button>
      <button type="button" class="btn btn-tertiary btn-small" data-write="jj-abandon" data-rev="${revision}">Abandon</button>
    </div>
    ${rebaseForm(repoId, revision)}
  </section>`;
}

function commitInspector(model: RepoWindowModel, nowMs: number): RawHtml {
  const load = model.commit;
  if (load === null) {
    return html``;
  }
  if (load.data === null) {
    return html`<aside class="inspector" aria-label="Commit"><header class="pane-header">Commit</header><div class="inspector-body">${errorBlock(load)}</div></aside>`;
  }
  const detail = load.data;
  const [subject = '', ...rest] = detail.message.split('\n');
  const body = rest.join('\n').replace(/^\n+/, '');
  const title =
    model.vcs === 'jj' ? `Change ${detail.changeId ?? ''}` : `Commit ${detail.id.slice(0, 7)}`;
  // Unpushed is known only for commits on the page, so the inspector omits the flag otherwise.
  const listed = model.log.data?.entries.find((entry) => entry.id === detail.id);
  const parent = detail.parents[0];
  const noun = detail.files === 1 ? 'file' : 'files';
  const facts = [
    `${detail.files} ${noun}, +${detail.additions} -${detail.deletions}.`,
    parent === undefined ? '' : `Parent ${parent.slice(0, 7)}.`,
    listed?.unpushed === true ? 'Not pushed.' : '',
  ]
    .filter((item) => item !== '')
    .join(' ');
  return html`<aside class="inspector" aria-label="Commit">
    <header class="pane-header">${title}</header>
    <div class="inspector-body">
      <strong>${subject}</strong>
      ${body === '' ? '' : html`<p class="preview-body">${body}</p>`}
      <p class="evidence">${facts}</p>
      ${jjChangeActions(model, detail)}
      ${evolutionSection(model, nowMs)}
      ${resetActions(model, detail.id)}
    </div>
  </aside>`;
}

function logView(model: RepoWindowModel, nowMs: number): RawHtml {
  const page = model.log.data;
  if (page === null) {
    return html`${errorBlock(model.log)}`;
  }
  if (page.entries.length === 0) {
    return html`<p class="empty">No commits yet.</p>`;
  }
  const newer =
    model.logPage > 1 ? repoViewHref(model.repo.id, 'log', `?page=${model.logPage - 1}`) : null;
  const older = page.hasMore
    ? repoViewHref(model.repo.id, 'log', `?page=${model.logPage + 1}`)
    : null;
  return html`<section class="pane is-wide" aria-label="Commits"><div class="pane-body">
    <table class="table log-table">
      <thead><tr><th scope="col">Graph</th><th scope="col">Subject</th><th scope="col">Author</th><th scope="col">${model.vcs === 'jj' ? 'Change' : 'Commit'}</th><th scope="col">Age</th></tr></thead>
      <tbody>${page.entries.map((entry) => logEntryRow(entry, nowMs, model))}</tbody>
    </table>
    <nav class="pager" aria-label="Log pages">
      ${newer === null ? '' : html`<a data-action="log.newerPage" href="${newer}">Newer</a>`}
      <span class="muted">Page ${model.logPage}</span>
      ${older === null ? '' : html`<a data-action="log.olderPage" href="${older}">Older</a>`}
    </nav>
  </div></section>
  ${commitInspector(model, nowMs)}`;
}

function diffLine(line: DiffLine): RawHtml {
  const sign =
    line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : line.kind === 'note' ? '\\' : ' ';
  return html`<tr class="diff-line is-${line.kind}">
    <td class="line-no">${line.oldNo ?? ''}</td>
    <td class="line-no">${line.newNo ?? ''}</td>
    <td class="glyph">${sign}</td>
    <td class="code">${line.text}</td>
  </tr>`;
}

function diffPatch(file: DiffFile): RawHtml {
  if (file.binary) {
    return html`<p class="muted">Binary file; no text patch.</p>`;
  }
  return html`
    ${file.hunks.map(
      (hunk) => html`<table class="diff-table">
        <tbody>
          <tr class="hunk" data-hunk tabindex="-1"><td colspan="4" class="mono">${hunk.header}</td></tr>
          ${hunk.lines.map((line) => diffLine(line))}
        </tbody>
      </table>`,
    )}
    ${file.truncated ? html`<p class="muted">Cut at the line limit; open the file in your editor for the rest.</p>` : ''}
  `;
}

function diffView(model: RepoWindowModel): RawHtml {
  const data = model.diff.data;
  if (data === null) {
    return html`${errorBlock(model.diff)}`;
  }
  const interdiff =
    data.interdiffFrom === null ? '' : `&from=${encodeURIComponent(data.interdiffFrom)}`;
  const base = repoViewHref(
    model.repo.id,
    'diff',
    `?rev=${encodeURIComponent(data.revision)}${interdiff}`,
  );
  const list =
    data.files.length === 0
      ? html`<p class="empty">No changed files.</p>`
      : html`<ul class="file-list">${data.files.map(
          (file) => html`<li class="${data.selectedPath === file.path ? 'is-current' : ''}">
            <a class="file-link" data-list-item href="${`${base}&file=${encodeURIComponent(file.path)}`}"><span class="verdict">${file.state}</span> <span class="path">${file.path}</span></a>
          </li>`,
        )}</ul>`;
  const interdiffNote =
    data.interdiffFrom === null
      ? ''
      : html`<p class="muted diff-note">Interdiff: how the change from <span class="mono">${data.interdiffFrom.slice(0, 7)}</span> differs from <span class="mono">${data.revision.slice(0, 7)}</span>, the later version.</p>`;
  return html`
    ${interdiffNote}
    <div class="diff-layout">
      <nav class="file-pane" aria-label="Changed files">
        ${list}
        ${data.listTruncated ? html`<p class="muted">The list is cut at its limit.</p>` : ''}
      </nav>
      <section class="patch" aria-label="Patch">
        ${data.selected === null ? html`<p class="muted">Choose a file to see its patch.</p>` : diffPatch(data.selected)}
      </section>
    </div>
  `;
}

function operationRow(entry: OperationEntry, nowMs: number): RawHtml {
  return html`<tr class="${entry.current ? 'is-current' : ''}">
    <td class="mono">${entry.id}</td>
    <td>${formatAge(entry.timeUnix, nowMs)}</td>
    <td class="is-primary">${entry.description}${entry.current ? html` <span class="badge">current</span>` : ''}</td>
  </tr>`;
}

/** The operation log of a jj repository. A row is selected with its link, and Restore in the toolbar acts on it. */
function operationsViewJj(model: RepoWindowModel, data: OperationEntry[], nowMs: number): RawHtml {
  return html`<table class="table">
    <thead><tr><th scope="col">Operation</th><th scope="col">Age</th><th scope="col">Description</th></tr></thead>
    <tbody>${data.map((entry) => {
      const selected = entry.id === model.selectedOperation;
      const href = repoViewHref(model.repo.id, 'operations', `?op=${entry.id}`);
      return html`<tr class="${entry.current ? 'is-current' : ''}${selected ? ' is-selected' : ''}">
        <td class="mono"><a data-list-item href="${href}"${selected ? raw(' aria-current="true"') : ''}>${entry.id.slice(0, 12)}</a></td>
        <td>${formatAge(entry.timeUnix, nowMs)}</td>
        <td class="is-primary">${entry.description}${entry.current ? html` <span class="badge">current</span>` : ''}</td>
      </tr>`;
    })}</tbody>
  </table>`;
}

/**
 * The toolbar of the jj operation log: Undo the last operation (the journal's undo), and Restore the
 * selected operation behind the red sheet. Restore is off until an operation is selected, and for the current one.
 */
function operationToolbar(model: RepoWindowModel): RawHtml {
  const selected = model.selectedOperation;
  const current = model.operations.data?.find((entry) => entry.id === selected)?.current === true;
  const restoreOff = selected === null || current;
  return html`<div class="toolbar" role="toolbar" aria-label="Operations">
    <button type="button" class="tool" data-write="undo">Undo</button>
    <span class="tool-sep"></span>
    <button type="button" class="tool" data-write="jj-op-restore" data-op="${selected ?? ''}"${restoreOff ? raw(' disabled') : ''}>Restore selected</button>
  </div>`;
}

function operationsView(
  load: ViewLoad<OperationEntry[]>,
  vcs: 'git' | 'jj',
  nowMs: number,
): RawHtml {
  if (vcs !== 'jj') {
    return html`<p class="muted">The operation log is a jj feature. This repository has no jj metadata.</p>`;
  }
  const data = load.data;
  if (data === null) {
    return html`${errorBlock(load)}`;
  }
  return html`<table class="table">
    <thead><tr><th scope="col">Operation</th><th scope="col">Age</th><th scope="col">Description</th></tr></thead>
    <tbody>${data.map((entry) => operationRow(entry, nowMs))}</tbody>
  </table>`;
}

/** The jj workspace form: an absolute path for the new workspace, its name, and Add. */
function workspaceForm(repoId: string): RawHtml {
  return html`<form class="pad-lg workspace-form" id="workspace-form" data-repo="${repoId}">
    <label class="field-label" for="workspace-path">New workspace</label>
    <div class="row-inline">
      <input id="workspace-path" class="field grow-field" name="path" autocomplete="off" spellcheck="false" placeholder="/absolute/path" required>
      <input id="workspace-name" class="field" name="name" aria-label="Workspace name" autocomplete="off" spellcheck="false" placeholder="name" required>
      <button type="submit" class="btn">Add workspace</button>
    </div>
    <p class="field-help">The path must be absolute. The name is how jj lists the workspace.</p>
  </form>`;
}

/** The jj workspaces of a repository. The one this window reads from cannot be forgotten here. */
function jjWorkspacesView(model: RepoWindowModel): RawHtml {
  const writable = model.operationId !== null;
  const form = writable ? workspaceForm(model.repo.id) : '';
  if (model.worktrees.length === 0) {
    return html`${form}<p class="empty">No workspaces.</p>`;
  }
  return html`${form}<table class="table">
    <thead><tr><th scope="col">Name</th><th scope="col">Path</th>${writable ? html`<th scope="col">Actions</th>` : ''}</tr></thead>
    <tbody>${model.worktrees.map(
      (workspace) => html`<tr class="${workspace.current ? 'is-current' : ''}">
        <td>${workspace.label}${workspace.current ? html` <span class="badge">this window</span>` : ''}</td>
        <td class="path is-primary">${workspace.path ?? 'workspace root'}</td>
        ${writable ? html`<td class="row-actions"><button type="button" class="btn btn-tertiary btn-small" data-write="jj-workspace-forget" data-name="${workspace.label}"${workspace.current ? raw(' disabled') : ''} title="${workspace.current ? 'This window reads from this workspace, so it cannot be forgotten here.' : 'Forget this workspace. Its files stay on disk.'}">Forget</button></td>` : ''}
      </tr>`,
    )}</tbody>
  </table>`;
}

function worktreesView(model: RepoWindowModel): RawHtml {
  if (model.vcs === 'jj') {
    return jjWorkspacesView(model);
  }
  if (model.worktrees.length === 0) {
    return html`<p class="empty">No other worktrees or workspaces.</p>`;
  }
  return html`<table class="table">
    <thead><tr><th scope="col">Name</th><th scope="col">Path</th><th scope="col">Flags</th></tr></thead>
    <tbody>${model.worktrees.map(
      (worktree) => html`<tr>
        <td>${worktree.label}</td>
        <td class="path is-primary" title="${worktree.path ?? 'workspace root'}">${worktree.path ?? 'workspace root'}</td>
        <td class="muted">${[worktree.locked ? 'locked' : '', worktree.prunable ? 'prunable' : ''].filter((item) => item !== '').join(' · ')}</td>
      </tr>`,
    )}</tbody>
  </table>`;
}

/** The old-side and new-side line numbers a hunk header starts at. */
function hunkStarts(header: string): { oldLine: number; newLine: number } {
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(header);
  return { oldLine: Number(match?.[1] ?? 1), newLine: Number(match?.[2] ?? 1) };
}

/** One staging diff line with both line numbers, counted from the hunk header. */
function stagingLines(hunk: StagingHunk): RawHtml {
  const start = hunkStarts(hunk.header);
  let oldLine = start.oldLine;
  let newLine = start.newLine;
  return html`${hunk.lines.map((line) => {
    const marker = line.charAt(0);
    const text = line.slice(1);
    if (marker === '+') {
      const row = html`<div class="diff-line diff-add"><span class="diff-no"></span><span class="diff-no">${newLine}</span><span class="diff-sign">+</span><span class="diff-text">${text}</span></div>`;
      newLine += 1;
      return row;
    }
    if (marker === '-') {
      const row = html`<div class="diff-line diff-del"><span class="diff-no">${oldLine}</span><span class="diff-no"></span><span class="diff-sign">-</span><span class="diff-text">${text}</span></div>`;
      oldLine += 1;
      return row;
    }
    if (marker === '\\') {
      return html`<div class="diff-line"><span class="diff-no"></span><span class="diff-no"></span><span class="diff-sign">\\</span><span class="diff-text">${text}</span></div>`;
    }
    const row = html`<div class="diff-line"><span class="diff-no">${oldLine}</span><span class="diff-no">${newLine}</span><span class="diff-sign"></span><span class="diff-text">${text}</span></div>`;
    oldLine += 1;
    newLine += 1;
    return row;
  })}`;
}

/** The changes pane of the staging view: the segmented side control and one row per file. */
function changesPane(repoId: string, staging: StagingView): RawHtml {
  const sideHref = (side: StagingSide): string => `${repoViewHref(repoId, 'status')}?side=${side}`;
  const onUnstaged = staging.side === 'unstaged';
  const rows = staging.changes.map((change) => {
    const checked = staging.side === 'staged';
    const current = staging.selectedPath === change.path;
    const href = `${sideHref(staging.side)}&file=${encodeURIComponent(change.path)}`;
    return html`<div class="file-row${current ? ' is-selected' : ''}">
      <button type="button" class="check${checked ? ' is-on' : ''}" data-write="${checked ? 'unstage-paths' : 'stage-paths'}" data-path="${change.path}" aria-pressed="${checked ? 'true' : 'false'}" aria-label="${checked ? 'Unstage' : 'Stage'} ${change.path}"></button>
      <a class="file-link" data-list-item href="${href}"><span class="path">${change.oldPath === null ? change.path : `${change.oldPath} → ${change.path}`}</span> <span class="file-state">${change.state}</span></a>
    </div>`;
  });
  return html`<section class="pane is-narrow" aria-label="Changes">
    <header class="pane-header is-focused">Changes
      <nav class="seg" aria-label="Index side">
        <a class="seg-item${onUnstaged ? ' is-on' : ''}" href="${sideHref('unstaged')}"${onUnstaged ? raw(' aria-current="page"') : ''}>Unstaged ${staging.unstagedCount}</a>
        <a class="seg-item${onUnstaged ? '' : ' is-on'}" href="${sideHref('staged')}"${onUnstaged ? '' : raw(' aria-current="page"')}>Staged ${staging.stagedCount}</a>
      </nav>
    </header>
    <div class="pane-body">
      ${rows.length === 0 ? html`<p class="empty">${onUnstaged ? 'Nothing unstaged.' : 'Nothing staged.'}</p>` : rows}
    </div>
  </section>`;
}

/** The patch pane: the selected file's hunks, each with its own checkbox and discard action. */
function patchPane(staging: StagingView): RawHtml {
  const selected = staging.selectedPath;
  if (selected === null) {
    return html`<section class="pane is-wide" aria-label="Patch">
      <header class="pane-header">Patch</header>
      <div class="pane-body"><p class="muted">Choose a file to see its hunks.</p></div>
    </section>`;
  }
  const unstaged = staging.side === 'unstaged';
  const hunkWord = staging.hunks.length === 1 ? 'hunk' : 'hunks';
  const hunks = staging.hunks.map(
    (hunk) => html`<div class="hunk-block">
      <div class="hunk-row" data-hunk tabindex="-1">
        <button type="button" class="check${unstaged ? '' : ' is-on'}" data-write="${unstaged ? 'stage-hunks' : 'unstage-hunks'}" data-path="${selected}" data-hunk-id="${hunk.id}" aria-pressed="${unstaged ? 'false' : 'true'}" aria-label="${unstaged ? 'Stage' : 'Unstage'} hunk ${hunk.header}"></button>
        <span class="hunk-header">${hunk.header}</span>
        ${unstaged ? html`<button type="button" class="btn btn-tertiary btn-small" data-write="discard-hunks" data-path="${selected}" data-hunk-id="${hunk.id}">Discard hunk</button>` : ''}
      </div>
      <div class="diff">${stagingLines(hunk)}</div>
    </div>`,
  );
  return html`<section class="pane is-wide" aria-label="Patch">
    <header class="pane-header">${selected} <span class="meta">${staging.hunks.length} ${hunkWord}</span>
      ${unstaged && !staging.binary ? html`<button type="button" class="btn btn-tertiary btn-small" data-write="discard-paths" data-path="${selected}">Discard file</button>` : ''}
    </header>
    <div class="pane-body">
      ${staging.binary ? html`<p class="muted">Binary file; no text hunks to stage.</p>` : ''}
      ${hunks}
      ${staging.hunks.length === 0 && !staging.binary ? html`<p class="muted">No text hunks. Staging the file stages it whole.</p>` : ''}
    </div>
  </section>`;
}

/**
 * The jj working copy: the paths @ changes, one row each with its own actions. jj has no index, so
 * there are no hunk checkboxes. Squash moves a path into the parent, split out moves it into a new
 * change with the message above, and restore drops its edits from @ behind the destructive sheet.
 * Each row's path opens its patch in the diff view.
 */
function jjWorkingCopyView(model: RepoWindowModel, load: ViewLoad<StatusView>): RawHtml {
  const data = load.data;
  if (data === null) {
    return html`${errorBlock(load)}`;
  }
  const repoId = model.repo.id;
  const rows = data.changes.map(
    (change) => html`<div class="file-row">
      <a class="file-link" data-list-item href="${repoViewHref(repoId, 'diff', `?rev=@&file=${encodeURIComponent(change.path)}`)}"><span class="path">${change.oldPath === null ? change.path : `${change.oldPath} → ${change.path}`}</span> <span class="file-state">${change.state}</span></a>
      <span class="row-inline">
        <button type="button" class="btn btn-small" data-write="jj-squash" data-path="${change.path}">Squash into parent</button>
        <button type="button" class="btn btn-small" data-write="jj-split" data-path="${change.path}">Split out</button>
        <button type="button" class="btn btn-tertiary btn-small" data-write="jj-restore" data-path="${change.path}">Restore</button>
      </span>
    </div>`,
  );
  return html`<header class="pane-header is-focused">Working copy <span class="meta">${data.head}</span></header>
    <div class="pane-body pad-lg">
      <label class="field-label" for="split-message">Message for a split out part</label>
      <input id="split-message" class="field" name="split-message" autocomplete="off">
      <p class="field-help">Split out uses this message for the part it moves. Squash and restore do not use it.</p>
      ${rows.length === 0 ? html`<p class="empty">Nothing changed.</p>` : rows}
      ${data.truncated ? html`<p class="muted">The list is cut at its limit; the rest is not shown.</p>` : ''}
    </div>`;
}

function stagingLayout(repoId: string, load: ViewLoad<StagingView>): RawHtml {
  if (load.data === null) {
    return html`${errorBlock(load)}`;
  }
  return html`${changesPane(repoId, load.data)}${patchPane(load.data)}`;
}

/** The toolbar of a writable git status window. Only operations the repository supports appear. */
function writeToolbar(repoId: string): RawHtml {
  return html`<div class="toolbar" role="toolbar" aria-label="Write">
    <button type="button" class="tool" data-write="stage-all">Stage all</button>
    <button type="button" class="tool" data-write="unstage-all">Unstage all</button>
    <button type="button" class="tool" data-write="stash-push">Stash</button>
    <span class="spacer"></span>
    <a class="btn btn-primary" href="${repoViewHref(repoId, 'commit')}">Commit staged<span class="shortcut">Ctrl Enter</span></a>
  </div>`;
}

/** The composer: subject, body, live length readout, and the commit action. Preview beside it. */
/**
 * The jj composer. Commit describes the working copy and opens an empty change above it, Describe
 * only sets the message, and New opens an empty change above the working copy with the message.
 * Ctrl Enter runs the mode the composer was opened in. The sheet is not used: none of the three is destructive.
 */
function jjComposerView(model: RepoWindowModel, data: ComposerView): RawHtml {
  const repoId = model.repo.id;
  const noun = data.stagedFiles === 1 ? 'path' : 'paths';
  // A composer opened from a log inspector names a change. Only the working copy takes Commit.
  const workingCopy = data.revision === null || data.revision === '@';
  return html`<section class="pane is-wide" aria-label="Message">
      <header class="pane-header is-focused">Message</header>
      <form class="pane-body pad-lg composer" id="composer" data-mode="${data.mode}" data-repo="${repoId}" data-vcs="jj" data-rev="${data.revision ?? '@'}">
        <label class="field-label" for="composer-subject">Subject</label>
        <div class="row-inline">
          <input id="composer-subject" class="field grow-field" name="subject" value="${data.subject}" autocomplete="off">
          <span class="readout" data-readout>${data.subject.length} / ${SUBJECT_GUIDE}</span>
        </div>
        <label class="field-label field-gap" for="composer-body">Body</label>
        <textarea id="composer-body" class="field-area field-area-tall" name="body">${data.body}</textarea>
        <p class="field-help">${workingCopy ? 'Describe sets the message of the working copy. Commit does that and opens an empty change above it. New opens an empty change above the working copy, with this message.' : 'Describe sets the message of this change. New opens an empty change on it, with this message.'}</p>
        <div class="sheet-buttons sheet-buttons-left">
          <a class="btn btn-tertiary" href="${repoViewHref(repoId, 'status')}">Cancel</a>
          <button type="submit" class="btn${workingCopy ? '' : ' btn-primary'}" value="describe">Describe change</button>
          <button type="submit" class="btn" value="new">New change</button>
          ${workingCopy ? html`<button type="submit" class="btn btn-primary" value="commit">Commit working copy<span class="shortcut">Ctrl Enter</span></button>` : ''}
        </div>
      </form>
    </section>
    <aside class="inspector" aria-label="Preview">
      <header class="pane-header">Preview</header>
      <div class="inspector-body">
        <p class="preview-subject" data-preview-subject>${data.subject}</p>
        <p class="preview-body" data-preview-body>${data.body}</p>
        <p class="evidence">${workingCopy ? `Working copy: ${data.stagedFiles} ${noun}` : `Change ${data.revision}`}</p>
      </div>
    </aside>`;
}

function composerView(model: RepoWindowModel, load: ViewLoad<ComposerView>): RawHtml {
  const data = load.data;
  if (data === null) {
    return html`<section class="pane is-wide" aria-label="Message">${errorBlock(load)}</section>`;
  }
  if (model.vcs === 'jj') {
    return jjComposerView(model, data);
  }
  const label =
    data.mode === 'commit'
      ? 'Commit staged changes'
      : data.mode === 'amend'
        ? 'Amend last commit'
        : 'Reword last commit';
  const noun = data.stagedFiles === 1 ? 'file' : 'files';
  const hunkNoun = data.stagedHunks === 1 ? 'hunk' : 'hunks';
  const repoId = model.repo.id;
  return html`<section class="pane is-wide" aria-label="Message">
      <header class="pane-header is-focused">Message</header>
      <form class="pane-body pad-lg composer" id="composer" data-mode="${data.mode}" data-repo="${repoId}">
        <label class="field-label" for="composer-subject">Subject</label>
        <div class="row-inline">
          <input id="composer-subject" class="field grow-field" name="subject" value="${data.subject}" autocomplete="off">
          <span class="readout" data-readout>${data.subject.length} / ${SUBJECT_GUIDE}</span>
        </div>
        <label class="field-label field-gap" for="composer-body">Body</label>
        <textarea id="composer-body" class="field-area field-area-tall" name="body">${data.body}</textarea>
        <p class="field-help">Wrap the body near 72 columns. Leave a blank line after the subject.</p>
        <div class="sheet-buttons sheet-buttons-left">
          <a class="btn btn-tertiary" href="${repoViewHref(repoId, 'status')}">Cancel</a>
          <button type="submit" class="btn btn-primary">${label}<span class="shortcut">Ctrl Enter</span></button>
        </div>
      </form>
    </section>
    <aside class="inspector" aria-label="Preview">
      <header class="pane-header">Preview</header>
      <div class="inspector-body">
        <p class="preview-subject" data-preview-subject>${data.subject}</p>
        <p class="preview-body" data-preview-body>${data.body}</p>
        <p class="evidence">Staged: ${data.stagedFiles} ${noun}, ${data.stagedHunks} ${hunkNoun}</p>
      </div>
    </aside>`;
}

/** The branches (or bookmarks for jj) of a repository, as read-only source-list rows. */
function branchItems(model: RepoWindowModel): RawHtml {
  const data = model.refs.data;
  if (data === null) {
    return html``;
  }
  const kind = model.vcs === 'jj' ? 'bookmark' : 'branch';
  const branches = data.filter((ref) => ref.kind === kind);
  if (branches.length === 0) {
    return html`<li class="source-item"><span class="muted">None</span></li>`;
  }
  return html`${branches.map((ref) => {
    const track =
      ref.ahead === null || ref.behind === null
        ? ''
        : ref.ahead > 0
          ? `ahead ${ref.ahead}`
          : ref.behind > 0
            ? `behind ${ref.behind}`
            : '';
    return html`<li class="source-item${ref.current ? ' is-current' : ''}"><span>${ref.name}</span>${track === '' ? '' : html`<span class="trail">${track}</span>`}</li>`;
  })}`;
}

/** The stash entries of a git repository, as read-only source-list rows. Stash actions live in the Refs view. */
function stashItems(model: RepoWindowModel): RawHtml {
  const load = model.stashes;
  if (load.data === null) {
    return html`<li class="source-item"><span class="muted">${load.error === null ? 'None' : 'Unavailable'}</span></li>`;
  }
  if (load.data.length === 0) {
    return html`<li class="source-item"><span class="muted">None</span></li>`;
  }
  return html`${load.data.map(
    (entry) =>
      html`<li class="source-item"><span>stash@{${entry.index}}</span><span class="trail">${entry.message}</span></li>`,
  )}`;
}

/** The remotes of a repository, as read-only source-list rows with their hosting owner. */
function remoteItems(model: RepoWindowModel): RawHtml {
  if (model.repo.remotes.length === 0) {
    return html`<li class="source-item"><span class="muted">None</span></li>`;
  }
  return html`${model.repo.remotes.map(
    (remote) =>
      html`<li class="source-item"><span>${remote.name}</span>${remote.owner === null ? '' : html`<span class="trail">${remote.owner}</span>`}</li>`,
  )}`;
}

/** The branch actions of one Refs row. The checked-out branch offers neither: git would refuse both. */
function branchActions(ref: RefEntry): RawHtml {
  const disabled = ref.current ? raw(' disabled') : '';
  return html`<td class="row-actions">
    <button type="button" class="btn btn-small" data-write="branch-switch" data-name="${ref.name}"${disabled}>Switch</button>
    <button type="button" class="btn btn-tertiary btn-small" data-write="branch-delete" data-name="${ref.name}"${disabled}>Delete</button>
  </td>`;
}

/** One Refs row. A local branch in a writable repository gets its actions and takes keyboard focus. */
function refRow(ref: RefEntry, writable: boolean): RawHtml {
  const track =
    ref.ahead === null || ref.behind === null ? '' : `ahead ${ref.ahead}, behind ${ref.behind}`;
  const cells = html`<td>${ref.kind}</td>
    <td class="mono is-primary">${ref.name}${ref.current ? ' (current)' : ''}</td>
    <td class="mono">${ref.target}</td>
    <td>${track}</td>${writable ? (ref.kind === 'branch' ? branchActions(ref) : html`<td></td>`) : ''}`;
  if (writable && ref.kind === 'branch') {
    return html`<tr class="${ref.current ? 'is-current' : ''}" data-ref-row data-list-item tabindex="-1">${cells}</tr>`;
  }
  return html`<tr class="${ref.current ? 'is-current' : ''}">${cells}</tr>`;
}

/** The form that names a new branch at HEAD. Enter in the field creates it. */
function branchForm(repoId: string): RawHtml {
  return html`<form class="pad-lg branch-form" id="branch-form" data-repo="${repoId}">
    <label class="field-label" for="branch-name">New branch at HEAD</label>
    <div class="row-inline">
      <input id="branch-name" class="field grow-field" name="name" autocomplete="off" spellcheck="false" required>
      <button type="submit" class="btn">Create branch</button>
    </div>
  </form>`;
}

/** The actions of one stash row: apply keeps the entry, pop applies and drops it, drop only drops it. */
function stashActions(index: number): RawHtml {
  return html`<td class="row-actions">
    <button type="button" class="btn btn-small" data-write="stash-apply" data-index="${index}">Apply</button>
    <button type="button" class="btn btn-small" data-write="stash-pop" data-index="${index}">Pop</button>
    <button type="button" class="btn btn-tertiary btn-small" data-write="stash-drop" data-index="${index}">Drop</button>
  </td>`;
}

/** One stash row. In a writable repository it takes keyboard focus and offers its actions. */
function stashRow(entry: StashEntry, writable: boolean): RawHtml {
  const cells = html`<td class="mono">stash@{${entry.index}}</td><td class="is-primary">${entry.message}</td>${writable ? stashActions(entry.index) : ''}`;
  if (writable) {
    return html`<tr data-ref-row data-list-item tabindex="-1">${cells}</tr>`;
  }
  return html`<tr>${cells}</tr>`;
}

/** The stash entries of a git repository, below the branches. jj has no stash, so it shows none. */
function stashSection(model: RepoWindowModel, writable: boolean): RawHtml {
  if (model.vcs !== 'git') {
    return html``;
  }
  const load = model.stashes;
  if (load.data === null) {
    return html`<h3 class="inspector-subhead">Stashes</h3>${errorBlock(load)}`;
  }
  if (load.data.length === 0) {
    return html`<h3 class="inspector-subhead">Stashes</h3><p class="empty">No stashes.</p>`;
  }
  return html`<h3 class="inspector-subhead">Stashes</h3><table class="table">
    <thead><tr><th scope="col">Stash</th><th scope="col">Message</th>${writable ? html`<th scope="col">Actions</th>` : ''}</tr></thead>
    <tbody>${load.data.map((entry) => stashRow(entry, writable))}</tbody>
  </table>`;
}

/** The jj bookmark form: a name, the change it points at (the working copy by default), and Create. */
function bookmarkForm(repoId: string): RawHtml {
  return html`<form class="pad-lg bookmark-form" id="bookmark-form" data-repo="${repoId}">
    <div class="row-inline">
      <div class="grow-field">
        <label class="field-label" for="bookmark-name">New bookmark</label>
        <input id="bookmark-name" class="field" name="name" autocomplete="off" spellcheck="false" required>
      </div>
      <div>
        <label class="field-label" for="bookmark-revision">At change</label>
        <input id="bookmark-revision" class="field" name="revision" value="@" autocomplete="off" spellcheck="false">
      </div>
      <button type="submit" class="btn">Create bookmark</button>
    </div>
    <p class="field-help">Move sends the bookmark on its row to the change in At change. It starts as @, the working copy.</p>
  </form>`;
}

/** One jj Refs row. A local bookmark takes keyboard focus and offers Move and Delete; other refs are read only. */
function jjRefRow(ref: RefEntry, writable: boolean): RawHtml {
  const cells = html`<td>${ref.kind}</td>
    <td class="mono is-primary">${ref.name}${ref.current ? ' (current)' : ''}</td>
    <td class="mono">${ref.target.slice(0, 12)}</td>`;
  if (!writable) {
    return html`<tr class="${ref.current ? 'is-current' : ''}">${cells}</tr>`;
  }
  if (ref.kind !== 'bookmark') {
    return html`<tr>${cells}<td></td></tr>`;
  }
  return html`<tr class="${ref.current ? 'is-current' : ''}" data-ref-row data-list-item tabindex="-1">${cells}
    <td class="row-actions">
      <button type="button" class="btn btn-small" data-write="jj-bookmark-set" data-name="${ref.name}">Move</button>
      <button type="button" class="btn btn-tertiary btn-small" data-write="jj-bookmark-delete" data-name="${ref.name}">Delete</button>
    </td>
  </tr>`;
}

/** The Refs view of a jj repository: the bookmark form, then the bookmarks and tags. Writes take a jj operation. */
function jjRefsView(model: RepoWindowModel, data: RefEntry[]): RawHtml {
  const writable = model.operationId !== null;
  const form = writable ? bookmarkForm(model.repo.id) : '';
  const table =
    data.length === 0
      ? html`<p class="empty">No bookmarks or tags.</p>`
      : html`<table class="table">
    <thead><tr><th scope="col">Kind</th><th scope="col">Name</th><th scope="col">Target</th>${writable ? html`<th scope="col">Actions</th>` : ''}</tr></thead>
    <tbody>${data.map((ref) => jjRefRow(ref, writable))}</tbody>
  </table>`;
  return html`${form}${table}`;
}

function refsView(model: RepoWindowModel): RawHtml {
  const load = model.refs;
  const data = load.data;
  if (data === null) {
    return html`${errorBlock(load)}`;
  }
  if (model.vcs === 'jj') {
    return jjRefsView(model, data);
  }
  const writable = model.writeRefusal === null;
  const form = writable ? branchForm(model.repo.id) : '';
  const branches =
    data.length === 0
      ? html`<p class="empty">No branches, bookmarks or tags.</p>`
      : html`<table class="table">
    <thead><tr><th scope="col">Kind</th><th scope="col">Name</th><th scope="col">Target</th><th scope="col">Upstream</th>${writable ? html`<th scope="col">Actions</th>` : ''}</tr></thead>
    <tbody>${data.map((ref) => refRow(ref, writable))}</tbody>
  </table>`;
  return html`${form}${branches}${stashSection(model, writable)}`;
}

/** The commit view: the composer for a writable git repository, or the reason there is none. */
function commitView(model: RepoWindowModel): RawHtml {
  if (model.composer === null) {
    return html`<section class="pane" aria-label="Message"><p class="muted">${model.writeRefusal ?? 'Commits are not offered here.'}</p></section>`;
  }
  return composerView(model, model.composer);
}

function content(model: RepoWindowModel, nowMs: number): RawHtml {
  switch (model.view) {
    case 'status':
      if (model.vcs === 'jj') {
        return jjWorkingCopyView(model, model.status);
      }
      return model.staging === null
        ? statusView(model.status)
        : stagingLayout(model.repo.id, model.staging);
    case 'commit':
      return commitView(model);
    case 'log':
      return logView(model, nowMs);
    case 'diff':
      return diffView(model);
    case 'refs':
      return refsView(model);
    case 'worktrees':
      return worktreesView(model);
    case 'operations':
      if (model.vcs === 'jj' && model.operations.data !== null) {
        return operationsViewJj(model, model.operations.data, nowMs);
      }
      return operationsView(model.operations, model.vcs, nowMs);
    default: {
      const unreachable: never = model.view;
      throw new Error(`unknown view ${String(unreachable)}`);
    }
  }
}

/** Renders one repository window for the requested view, inside the shared page shell. */
export function renderRepoWindow(
  model: RepoWindowModel,
  nowMs: number,
  csrfToken: string,
  appearance: Appearance,
): RawHtml {
  const writable = model.writeRefusal === null && model.vcs === 'git';
  // jj has no git write, but its working copy takes jj operations, and the composer is where the message goes.
  const composes = writable || model.vcs === 'jj';
  const repoViews = REPOSITORY_VIEWS.map((view) => sourceLink(model, view));
  const writeViews = composes ? [sourceLink(model, 'commit')] : [];
  const splitPane = model.composer !== null || model.staging !== null || model.commit !== null;
  const stagingData = model.staging?.data ?? null;
  const footerState =
    stagingData === null
      ? ''
      : html`<span class="seg seg-state">${stagingData.unstagedCount} unstaged</span>`;
  return renderPage(
    {
      title: `${model.repo.id}, ${VIEW_LABELS[model.view]}`,
      csrfToken,
      scripts: ['keys', 'writes'],
      appearance,
    },
    html`<main class="win is-key" data-view="${model.view}" data-vcs="${model.vcs}" data-operation="${model.operationId ?? ''}">
    <header class="frame">
      <div class="title-row">
        <h1>${model.repo.id} <span class="badge">${model.vcs}</span></h1>
        <span class="app">&nbsp;&mdash; <a class="title-link" href="/">lazyfag</a></span>
      </div>
      ${writable && model.view === 'status' ? writeToolbar(model.repo.id) : ''}
      ${model.vcs === 'jj' && model.view === 'operations' && model.operationId !== null ? operationToolbar(model) : ''}
    </header>
    <div class="body">
      <nav class="source" aria-label="Repository views">
        <p class="source-heading is-first">Repository</p>
        <ul class="source-list">${repoViews}</ul>
        ${writeViews.length === 0 ? '' : html`<p class="source-heading">Write</p><ul class="source-list">${writeViews}</ul>`}
        <p class="source-heading">${model.vcs === 'jj' ? 'Bookmarks' : 'Branches'}</p>
        <ul class="source-list">${branchItems(model)}</ul>
        ${model.vcs === 'git' ? html`<p class="source-heading">Stashes</p><ul class="source-list">${stashItems(model)}</ul>` : ''}
        <p class="source-heading">Remotes</p>
        <ul class="source-list">${remoteItems(model)}</ul>
      </nav>
      <section class="pane${splitPane ? ' is-split' : ''}" aria-label="${VIEW_LABELS[model.view]}">
        ${content(model, nowMs)}
      </section>
    </div>
    <div class="notice-slot" id="notices" aria-live="polite"></div>
    <footer class="status">
      ${footerState}
      <span class="seg">${model.repo.worktreePath ?? model.repo.gitDir}</span>
      <span class="seg seg-right">${model.writeRefusal ?? 'Writes go through lazyfag'}</span>
    </footer>
  </main>
  ${renderHelp(helpScopes(model), model.vcs)}`,
  );
}

/** One entry of the source list, marked when it is the current view. It takes the source-row style the home filters and the read-only rows below it share. */
function sourceLink(model: RepoWindowModel, view: RepoView): RawHtml {
  const current = view === model.view;
  const classes = current ? 'source-row is-current' : 'source-row';
  return html`<li><a class="${classes}" href="${repoViewHref(model.repo.id, view)}"${current ? raw(' aria-current="page"') : ''}>${VIEW_LABELS[view]}</a></li>`;
}

/** Help panel scopes for a window: the view's own keys, on top of the window's keys. */
function helpScopes(model: RepoWindowModel): KeyScope[] {
  const scopes: KeyScope[] = ['window'];
  if (model.view === 'log') {
    scopes.push('log');
  } else if (model.view === 'diff') {
    scopes.push('diff');
  } else if (model.view === 'refs') {
    scopes.push('refs');
  } else if (model.view === 'status' && model.staging !== null) {
    scopes.push('changes');
  } else if (model.view === 'status' && model.vcs === 'jj') {
    scopes.push('jj');
  }
  return scopes;
}
