/** HTTP routing for the dashboard, the read-only API and the event stream. */
import { join } from 'node:path';
import type { Repo } from '../domain/repo.ts';
import { REPO_VIEWS, type RepoView } from '../domain/repoWindow.ts';
import { isJjChangeId } from '../vcs/revision.ts';
import { appearanceFromCookieHeader } from '../web/appearance.ts';
import { renderHome } from '../web/pages/home.ts';
import { renderPreferences } from '../web/pages/preferences.ts';
import { renderRepoWindow } from '../web/pages/repo.ts';
import { dashboardModel, parseDashboardFilter } from './dashboard.ts';
import { handleEvents } from './events.ts';
import { loadEvolog, loadRepoWindow, parseRepoWindowQuery } from './repoWindow.ts';
import { assetResponse, htmlResponse, jsonResponse, textResponse } from './respond.ts';
import { fetchSiteAllowed, hostAllowed, methodAllowed } from './security.ts';
import type { AppState } from './state.ts';
import { allRepoViews } from './views.ts';
import { handleWrite, isWritePath } from './writeRoutes.ts';

const PUBLIC_DIR = join(import.meta.dir, '..', 'web', 'public');

/** Served files, by URL path. Anything not listed here is a 404, so no path can escape the public folder. */
const ASSETS: Readonly<Record<string, { readonly file: string; readonly type: string }>> = {
  '/assets/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/assets/tokens.css': { file: 'tokens.css', type: 'text/css; charset=utf-8' },
  '/assets/dashboard.js': { file: 'dashboard.js', type: 'text/javascript; charset=utf-8' },
  '/assets/keys.js': { file: 'keys.js', type: 'text/javascript; charset=utf-8' },
  '/assets/writes.js': { file: 'writes.js', type: 'text/javascript; charset=utf-8' },
  '/assets/preferences.js': { file: 'preferences.js', type: 'text/javascript; charset=utf-8' },
  '/assets/fonts/Geist-VariableFont_wght.ttf': {
    file: 'fonts/Geist-VariableFont_wght.ttf',
    type: 'font/ttf',
  },
  '/assets/fonts/GeistMono-VariableFont_wght.ttf': {
    file: 'fonts/GeistMono-VariableFont_wght.ttf',
    type: 'font/ttf',
  },
};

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
  // The appearance cookie is read on every page, so the root element carries it on the first paint.
  const appearance = appearanceFromCookieHeader(request.headers.get('cookie'));
  if (url.pathname === '/') {
    const model = dashboardModel(state, parseDashboardFilter(url), Date.now());
    return htmlResponse(renderHome(model, state.csrfToken, appearance).markup);
  }
  if (url.pathname === '/preferences') {
    return htmlResponse(renderPreferences(appearance, state.csrfToken).markup);
  }
  const windowMatch = /^\/repos\/([^/]+)\/([a-z]+)$/.exec(url.pathname);
  if (windowMatch !== null) {
    const repo = findRepo(state, decodeURIComponent(windowMatch[1] ?? ''));
    const view = (REPO_VIEWS as readonly string[]).includes(windowMatch[2] ?? '')
      ? (windowMatch[2] as RepoView)
      : null;
    if (repo === undefined || view === null) {
      return textResponse('Not found', 404);
    }
    const model = await loadRepoWindow(state, repo, view, parseRepoWindowQuery(url));
    return htmlResponse(renderRepoWindow(model, Date.now(), state.csrfToken, appearance).markup);
  }
  const evologMatch = /^\/api\/repos\/([^/]+)\/evolog$/.exec(url.pathname);
  if (evologMatch !== null) {
    const repo = findRepo(state, decodeURIComponent(evologMatch[1] ?? ''));
    const change = url.searchParams.get('change') ?? '';
    if (repo === undefined || repo.jj === null || !isJjChangeId(change)) {
      return textResponse('Not found', 404);
    }
    return jsonResponse(await loadEvolog(repo, change));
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
  const url = new URL(request.url);
  if (request.method === 'POST') {
    if (!isWritePath(url.pathname)) {
      return textResponse('Method not allowed', 405, { Allow: 'GET, HEAD' });
    }
  } else if (!methodAllowed(request, ['GET', 'HEAD'])) {
    return textResponse('Method not allowed', 405, { Allow: 'GET, HEAD, POST' });
  } else if (isWritePath(url.pathname)) {
    return textResponse('Method not allowed', 405, { Allow: 'POST' });
  }
  let response: Response;
  try {
    response =
      request.method === 'POST'
        ? await handleWrite(request, url, state)
        : await route(request, url, state);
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

/** The repository with this id, if the monitor knows it. Ids are never built from request text beyond this lookup. */
function findRepo(state: AppState, id: string): Repo | undefined {
  return state.monitor.repoList().find((repo) => repo.id === id);
}
