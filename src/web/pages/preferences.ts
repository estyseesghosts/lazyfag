/**
 * The Preferences window: one setting, Appearance, as a segmented control of
 * System, Light and Dark. Apple's HIG keeps app settings in a Preferences
 * window (docs/design/design.md, owner addendum). Changing the control posts
 * the choice through /assets/preferences.js; the page itself is read-only.
 */
import { APPEARANCES, type Appearance } from '../appearance.ts';
import { html, type RawHtml } from '../html.ts';
import { renderPage } from './shell.ts';

const APPEARANCE_LABELS: Readonly<Record<Appearance, string>> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

/** The segmented control. Each radio is visually hidden, and its label is the segment. */
function appearanceControl(current: Appearance): RawHtml {
  return html`<fieldset class="pref-row">
      <legend class="pref-label">Appearance</legend>
      <div class="seg seg-control" role="radiogroup" aria-label="Appearance">
        ${APPEARANCES.map(
          (value) => html`<label class="seg-item${value === current ? ' is-on' : ''}">
            <input type="radio" name="appearance" value="${value}"${value === current ? ' checked' : ''}>
            <span>${APPEARANCE_LABELS[value]}</span>
          </label>`,
        )}
      </div>
      <p class="field-help">System follows the light or dark setting of this computer.</p>
    </fieldset>`;
}

/** Renders the Preferences page for the appearance currently in the cookie. */
export function renderPreferences(appearance: Appearance, csrfToken: string): RawHtml {
  return renderPage(
    { title: 'Preferences', csrfToken, scripts: ['keys', 'preferences'], appearance },
    html`<main class="win is-key">
    <header class="frame">
      <div class="title-row"><h1>Preferences</h1><a class="back" href="/">Repositories</a></div>
    </header>
    <div class="body">
      <section class="pane is-wide pad-lg" aria-label="Appearance">
        <form class="prefs" id="preferences" data-preferences>
          ${appearanceControl(appearance)}
        </form>
      </section>
    </div>
    <footer class="status">
      <span class="seg-right">Saved in this browser</span>
    </footer>
  </main>`,
  );
}
