/**
 * The help panel: a native modal dialog listing the keys for the current
 * screen, grouped by scope. Generated from the keybinding table, so it cannot
 * drift from what keys.js handles.
 */
import { html, type RawHtml } from '../html.ts';
import {
  KEY_BINDINGS,
  type KeyScope,
  keyLabel,
  SCOPE_ORDER,
  SCOPE_TITLES,
} from '../keybindings.ts';

/** The panel for the scopes a screen uses. Global bindings are always listed first. */
export function renderHelp(scopes: readonly KeyScope[]): RawHtml {
  const sections = SCOPE_ORDER.filter((scope) => scope === 'global' || scopes.includes(scope)).map(
    (scope) => {
      const bindings = KEY_BINDINGS.filter((binding) => binding.scope === scope);
      return html`<section class="help-section" aria-labelledby="help-${scope}">
        <h3 id="help-${scope}">${SCOPE_TITLES[scope]}</h3>
        <dl class="help-keys">${bindings.map(
          (binding) =>
            html`<dt>${binding.keys.map((key) => html`<kbd>${keyLabel(key)}</kbd>`)}</dt><dd>${binding.description}</dd>`,
        )}</dl>
      </section>`;
    },
  );
  return html`<dialog id="help" class="help" aria-labelledby="help-title">
    <div class="help-frame">
      <h2 id="help-title">Keys</h2>
      ${sections}
      <form method="dialog" class="help-close">
        <button type="submit">Close</button>
      </form>
    </div>
  </dialog>`;
}
