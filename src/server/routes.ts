/** HTTP routing for the dashboard, the read-only API and the event stream. */
import { join } from 'node:path';
import { figureSummary } from '../web/format.ts';
import { type RepoRow, renderHome } from '../web/pages/home.ts';
import { handleEvents } from './events.ts';
import { assetResponse, htmlResponse, jsonResponse, textResponse } from './respond.ts';
import { fetchSiteAllowed, hostAllowed, methodAllowed } from './security.ts';
import { type AppState, currentOwnership } from './state.ts';
import { allRepoViews } from './views.ts';

const PUBLIC_DIR = join(import.meta.dir, '..', 'web', 'public');

/** Served files, by URL path. Anything not listed here is a 404, so no path can escape the public folder. */
const ASSETS: Readonly<Record<string, { readonly file: string; readonly type: string }>> = {
  '/assets/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/assets/tokens.css': { file: 'tokens.css', type: 'text/css; charset=utf-8' },
  '/assets/dashboard.js': { file: 'dashboard.js', type: 'text/javascript; charset=utf-8' },
  '/assets/fonts/Geist-VariableFont_wght.ttf': {
    file: 'fonts/Geist-VariableFont_wght.ttf',
    type: 'font/ttf',
  },
  '/assets/fonts/GeistMono-VariableFont_wght.ttf': {
    file: 'fonts/GeistMono-VariableFont_wght.ttf',
    type: 'font/ttf',
  },
};

function dashboardRows(state: AppState, nowMs: number): RepoRow[] {
  const rows: RepoRow[] = [];
  const rowFor = (repo: RepoRow['repo'], depth: number): RepoRow => ({
    repo,
    ownership: currentOwnership(state, repo),
    depth,
    figures: figureSummary(state.monitor.figures(repo.id), nowMs),
  });
  for (const group of state.monitor.groupList()) {
    rows.push(rowFor(group.root, 0));
    for (const child of group.children) {
      rows.push(rowFor(child, 1));
    }
  }
  return rows;
}

/** The monitor's current view: figures, build folders, running and failed jobs. */
function monitorView(state: AppState): object {
  return {
    figures: state.monitor.allFigures(),
    build: state.monitor.buildView(),
    jobs: state.monitor.activeJobKeys(),
    failures: state.monitor.jobFailures(),
    warnings: state.warnings,
  };
}

async function route(request: Request, url: URL, state: AppState): Promise<Response> {
  if (url.pathname === '/healthz') {
    return textResponse('ok');
  }
  if (url.pathname === '/api/repos') {
    return jsonResponse(allRepoViews(state));
  }
  if (url.pathname === '/api/monitor') {
    return jsonResponse(monitorView(state));
  }
  if (url.pathname === '/api/events') {
    if (request.method === 'HEAD') {
      return textResponse('Method not allowed', 405, { Allow: 'GET' });
    }
    return handleEvents(request, state);
  }
  if (url.pathname === '/') {
    return htmlResponse(
      renderHome({
        root: state.config.root,
        rows: dashboardRows(state, Date.now()),
        warnings: state.warnings,
      }).markup,
    );
  }
  const asset = ASSETS[url.pathname];
  if (asset !== undefined) {
    const file = Bun.file(join(PUBLIC_DIR, asset.file));
    if (!(await file.exists())) {
      return textResponse('Not found', 404);
    }
    return assetResponse(file, asset.type);
  }
  return textResponse('Not found', 404);
}

/**
 * Handles one request: enforces host, origin and method, then routes it.
 * Errors become a 500 with a warning recorded in state; nothing throws out.
 */
export async function handleRequest(request: Request, state: AppState): Promise<Response> {
  const allowedHosts = [`127.0.0.1:${state.config.port}`, `localhost:${state.config.port}`];
  if (!hostAllowed(request, allowedHosts)) {
    return textResponse('Misdirected request', 421);
  }
  if (!fetchSiteAllowed(request)) {
    return textResponse('Forbidden', 403);
  }
  if (!methodAllowed(request, ['GET', 'HEAD'])) {
    return textResponse('Method not allowed', 405, { Allow: 'GET, HEAD' });
  }
  let response: Response;
  try {
    response = await route(request, new URL(request.url), state);
  } catch (error) {
    state.warnings.push(
      `request failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    response = textResponse('Internal server error', 500);
  }
  if (request.method === 'HEAD') {
    return new Response(null, response);
  }
  return response;
}
