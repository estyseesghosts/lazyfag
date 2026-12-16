/**
 * The help panel: a native modal dialog listing the keys for the current
 * screen, grouped by scope. Generated from the keybinding table, so it cannot
 * drift from what keys.js handles.
 */
import { html, type RawHtml } from '../html.ts';
import {
  bindingApplies,
  KEY_BINDINGS,
  type KeyScope,
  type KeyVcs,
  keyLabel,
  SCOPE_ORDER,
  SCOPE_TITLES,
} from '../keybindings.ts';

/**
 * The panel for the scopes a screen uses, for a repository of the given kind (null on a page with no
 * repository). Global bindings are always listed first. Bindings of the other kind, and scopes left empty by that, are not listed.
 */
export function renderHelp(scopes: readonly KeyScope[], vcs: KeyVcs | null): RawHtml {
  const sections = SCOPE_ORDER.filter((scope) => scope === 'global' || scopes.includes(scope))
    .map((scope) => ({
      scope,
      bindings: KEY_BINDINGS.filter(
        (binding) => binding.scope === scope && bindingApplies(binding, vcs),
      ),
    }))
    .filter((section) => section.bindings.length > 0)
    .map(
      ({ scope, bindings }) =>
        html`<section class="help-section" aria-labelledby="help-${scope}">
        <h3 id="help-${scope}">${SCOPE_TITLES[scope]}</h3>
        <dl class="help-keys">${bindings.map(
          (binding) =>
            html`<dt>${binding.keys.map((key) => html`<kbd>${keyLabel(key)}</kbd>`)}</dt><dd>${binding.description}</dd>`,
        )}</dl>
      </section>`,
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
