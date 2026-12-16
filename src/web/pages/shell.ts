/**
 * The page shell every lazyfag page is wrapped in: doctype, head with the
 * design tokens and component stylesheet, the CSRF token for write clients,
 * and the deferred scripts. Pages supply only their body, so a page cannot
 * ship without its styles or its security token.
 */
import type { Appearance } from '../appearance.ts';
import { html, type RawHtml } from '../html.ts';

/** Scripts a page may load. Each one is served from /assets and runs deferred. */
export type PageScript = 'keys' | 'dashboard' | 'writes' | 'preferences';

/** What the shell needs to know about one page. */
export interface PageShell {
  /** The browser tab title, without the app name. */
  readonly title: string;
  /** Per-process token that every mutating request echoes back. Empty pages may omit it. */
  readonly csrfToken: string;
  /** Scripts this page needs, loaded in this order. */
  readonly scripts: readonly PageScript[];
  /** The appearance chosen in the cookie. Rendered on the root element, so the first paint is already right. */
  readonly appearance: Appearance;
}

const SCRIPT_PATHS: Readonly<Record<PageScript, string>> = {
  keys: '/assets/keys.js',
  dashboard: '/assets/dashboard.js',
  writes: '/assets/writes.js',
  preferences: '/assets/preferences.js',
};

/** Wraps one page body in the complete HTML document. */
export function renderPage(shell: PageShell, body: RawHtml): RawHtml {
  return html`<!doctype html>
<html lang="en" data-appearance="${shell.appearance}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csrf-token" content="${shell.csrfToken}">
  <title>${shell.title}, lazyfag</title>
  <link rel="stylesheet" href="/assets/tokens.css">
  <link rel="stylesheet" href="/assets/app.css">
</head>
<body>
  ${body}
  ${shell.scripts.map((script) => html`<script src="${SCRIPT_PATHS[script]}" defer></script>`)}
</body>
</html>`;
}
