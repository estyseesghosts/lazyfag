/** HTTP routing for the dashboard and the read-only API. */
import { join } from 'node:path';
import { type RepoRow, renderHome } from '../web/pages/home.ts';
import { htmlResponse, jsonResponse, textResponse } from './respond.ts';
import { fetchSiteAllowed, hostAllowed, methodAllowed } from './security.ts';
import { type AppState, currentOwnership } from './state.ts';
import { allRepoViews } from './views.ts';

const PUBLIC_DIR = join(import.meta.dir, '..', 'web', 'public');

function dashboardRows(state: AppState): RepoRow[] {
  const rows: RepoRow[] = [];
  for (const group of state.groups) {
    rows.push({ repo: group.root, ownership: currentOwnership(state, group.root), depth: 0 });
    for (const child of group.children) {
      rows.push({ repo: child, ownership: currentOwnership(state, child), depth: 1 });
    }
  }
  return rows;
}

async function route(url: URL, state: AppState): Promise<Response> {
  if (url.pathname === '/healthz') {
    return textResponse('ok');
  }
  if (url.pathname === '/api/repos') {
    return jsonResponse(allRepoViews(state));
  }
  if (url.pathname === '/') {
    return htmlResponse(
      renderHome({
        root: state.config.root,
        rows: dashboardRows(state),
        warnings: state.warnings,
      }).markup,
    );
  }
  if (url.pathname === '/assets/app.css') {
    const file = Bun.file(join(PUBLIC_DIR, 'app.css'));
    if (!(await file.exists())) {
      return textResponse('Not found', 404);
    }
    return new Response(file, {
      headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' },
    });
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
    response = await route(new URL(request.url), state);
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
