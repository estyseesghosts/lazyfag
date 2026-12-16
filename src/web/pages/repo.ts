/**
 * The repository window: a title row, a source list of views, one content pane
 * and a status line. Read-only; no view offers a write action. Layout follows
 * docs/design/design.md section 4.2 and the views of 4.3 to 4.7.
 */

import {
  REPO_VIEWS,
  type RepoView,
  type RepoWindowModel,
  type ViewLoad,
} from '../../domain/repoWindow.ts';
import type {
  DiffFile,
  DiffLine,
  GraphRow,
  LogEntry,
  OperationEntry,
  RefEntry,
  StatusView,
} from '../../domain/views.ts';
import { formatAge } from '../format.ts';
import { html, type RawHtml, raw } from '../html.ts';
import { renderHelp } from './help.ts';
import { renderPage } from './shell.ts';

const VIEW_LABELS: Readonly<Record<RepoView, string>> = {
  status: 'Status',
  log: 'Log',
  diff: 'Diff',
  refs: 'Refs',
  worktrees: 'Worktrees',
  operations: 'Operations',
};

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
                <td class="path">${change.oldPath === null ? change.path : `${change.oldPath} → ${change.path}`}</td>
                <td>${change.staged === null ? '' : change.staged ? 'yes' : 'no'}</td>
              </tr>`,
            )}</tbody>
          </table>`
    }
    ${data.truncated ? html`<p class="muted">The list is cut at its limit; the rest is not shown.</p>` : ''}
  `;
}

function logEntryRow(entry: LogEntry, nowMs: number): RawHtml {
  const flags = [entry.mine ? 'mine' : '', entry.unpushed ? 'not pushed' : ''].filter(
    (item) => item !== '',
  );
  return html`<tr data-list-item tabindex="0">
    <td class="graph-cell">${graphSvg(entry.graph)}</td>
    <td class="subject">${entry.subject}${entry.refs.length > 0 ? html` <span class="badge">${entry.refs.join(', ')}</span>` : ''}</td>
    <td>${entry.authorName}</td>
    <td class="mono">${entry.changeId ?? entry.shortId}</td>
    <td>${formatAge(entry.timeUnix, nowMs)}</td>
    <td class="muted">${flags.join(' · ')}</td>
  </tr>`;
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
  return html`
    <table class="table log-table">
      <thead><tr><th scope="col">Graph</th><th scope="col">Subject</th><th scope="col">Author</th><th scope="col">${model.vcs === 'jj' ? 'Change' : 'Commit'}</th><th scope="col">Age</th><th scope="col">Flags</th></tr></thead>
      <tbody>${page.entries.map((entry) => logEntryRow(entry, nowMs))}</tbody>
    </table>
    <nav class="pager" aria-label="Log pages">
      ${newer === null ? '' : html`<a data-action="log.newerPage" href="${newer}">Newer</a>`}
      <span class="muted">Page ${model.logPage}</span>
      ${older === null ? '' : html`<a data-action="log.olderPage" href="${older}">Older</a>`}
    </nav>
  `;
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
  const base = repoViewHref(model.repo.id, 'diff', `?rev=${encodeURIComponent(data.revision)}`);
  const list =
    data.files.length === 0
      ? html`<p class="empty">No changed files.</p>`
      : html`<ul class="file-list">${data.files.map(
          (file) => html`<li class="${data.selectedPath === file.path ? 'is-current' : ''}">
            <a class="file-link" data-list-item href="${`${base}&file=${encodeURIComponent(file.path)}`}"><span class="verdict">${file.state}</span> <span class="path">${file.path}</span></a>
          </li>`,
        )}</ul>`;
  return html`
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

function refRow(ref: RefEntry): RawHtml {
  const track =
    ref.ahead === null || ref.behind === null ? '' : `ahead ${ref.ahead}, behind ${ref.behind}`;
  return html`<tr class="${ref.current ? 'is-current' : ''}">
    <td>${ref.kind}</td>
    <td class="mono">${ref.name}${ref.current ? ' (current)' : ''}</td>
    <td class="mono">${ref.target}</td>
    <td>${track}</td>
  </tr>`;
}

function refsView(load: ViewLoad<RefEntry[]>): RawHtml {
  const data = load.data;
  if (data === null) {
    return html`${errorBlock(load)}`;
  }
  if (data.length === 0) {
    return html`<p class="empty">No branches, bookmarks or tags.</p>`;
  }
  return html`<table class="table">
    <thead><tr><th scope="col">Kind</th><th scope="col">Name</th><th scope="col">Target</th><th scope="col">Upstream</th></tr></thead>
    <tbody>${data.map((ref) => refRow(ref))}</tbody>
  </table>`;
}

function operationRow(entry: OperationEntry, nowMs: number): RawHtml {
  return html`<tr class="${entry.current ? 'is-current' : ''}">
    <td class="mono">${entry.id}</td>
    <td>${formatAge(entry.timeUnix, nowMs)}</td>
    <td>${entry.description}${entry.current ? html` <span class="badge">current</span>` : ''}</td>
  </tr>`;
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

function worktreesView(model: RepoWindowModel): RawHtml {
  if (model.worktrees.length === 0) {
    return html`<p class="empty">No other worktrees or workspaces.</p>`;
  }
  return html`<table class="table">
    <thead><tr><th scope="col">Name</th><th scope="col">Path</th><th scope="col">Flags</th></tr></thead>
    <tbody>${model.worktrees.map(
      (worktree) => html`<tr>
        <td>${worktree.label}</td>
        <td class="path">${worktree.path ?? 'workspace root'}</td>
        <td class="muted">${[worktree.locked ? 'locked' : '', worktree.prunable ? 'prunable' : ''].filter((item) => item !== '').join(' · ')}</td>
      </tr>`,
    )}</tbody>
  </table>`;
}

function content(model: RepoWindowModel, nowMs: number): RawHtml {
  switch (model.view) {
    case 'status':
      return statusView(model.status);
    case 'log':
      return logView(model, nowMs);
    case 'diff':
      return diffView(model);
    case 'refs':
      return refsView(model.refs);
    case 'worktrees':
      return worktreesView(model);
    case 'operations':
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
): RawHtml {
  const sources = REPO_VIEWS.map((view) => {
    const current = view === model.view;
    return html`<li><a class="source-link" href="${repoViewHref(model.repo.id, view)}"${current ? raw(' aria-current="page"') : ''}>${VIEW_LABELS[view]}</a></li>`;
  });
  return renderPage(
    {
      title: `${model.repo.id}, ${VIEW_LABELS[model.view]}`,
      csrfToken,
      scripts: ['keys', 'writes'],
    },
    html`<main class="win is-key">
    <header class="frame">
      <div class="title-row">
        <h1>${model.repo.id} <span class="badge">${model.vcs}</span></h1>
        <a class="back" href="/">Repositories</a>
      </div>
    </header>
    <div class="body">
      <nav class="source" aria-label="Repository views">
        <ul class="source-list">${sources}</ul>
      </nav>
      <section class="pane" aria-label="${VIEW_LABELS[model.view]}">
        ${content(model, nowMs)}
      </section>
    </div>
    <footer class="status">
      <span>${model.repo.worktreePath ?? model.repo.gitDir}</span>
      <span>Read only</span>
    </footer>
  </main>
  ${renderHelp(model.view === 'log' ? ['window', 'log'] : model.view === 'diff' ? ['window', 'diff'] : ['window'])}`,
  );
}
