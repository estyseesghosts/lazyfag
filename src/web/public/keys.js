// Keyboard handling for every page. Action ids match src/web/keybindings.ts.
// No inline script: this file is served from /assets/keys.js under the CSP.
(() => {
  var help = document.getElementById('help');
  var returnFocus = null;
  var hunkIndex = -1;

  function isTextField(element) {
    if (!element) {
      return false;
    }
    var tag = element.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable;
  }

  // Rows inside a collapsed group are hidden, so they are skipped: a hidden row cannot take focus.
  function listItems() {
    return Array.prototype.slice
      .call(document.querySelectorAll('[data-list-item]'))
      .filter((item) => item.closest('[hidden]') === null);
  }

  // Right and Left drive the focused row's disclosure triangle, as HIG outline views do. A collapsed
  // parent expands. An open parent moves focus to its first related row. A related row moves to its parent.
  function disclosureKey(step) {
    const row = document.activeElement?.closest?.('tr[data-repo]') ?? null;
    if (row === null) {
      return false;
    }
    const repoId = row.getAttribute('data-repo');
    const button = row.querySelector('[data-disclosure]');
    if (button !== null) {
      const open = button.getAttribute('aria-expanded') === 'true';
      if (step > 0 && !open) {
        button.click();
        return true;
      }
      if (step > 0) {
        const first = document.querySelector(
          `tr[data-parent="${CSS.escape(repoId)}"]:not([hidden]) [data-list-item]`,
        );
        first?.focus();
        return first !== null;
      }
      if (open) {
        button.click();
        return true;
      }
      return false;
    }
    const parent = row.getAttribute('data-parent');
    if (step < 0 && parent !== null) {
      const target = document.querySelector(
        `tr[data-repo="${CSS.escape(parent)}"] [data-list-item]`,
      );
      target?.focus();
      return target !== null;
    }
    return false;
  }

  function moveInList(step) {
    var items = listItems();
    if (items.length === 0) {
      return false;
    }
    var current = items.indexOf(document.activeElement);
    var next =
      current === -1
        ? step > 0
          ? 0
          : items.length - 1
        : Math.min(items.length - 1, Math.max(0, current + step));
    items[next].focus();
    return true;
  }

  function openHelp() {
    if (!help || help.open) {
      return;
    }
    returnFocus = document.activeElement;
    help.showModal();
    var first = help.querySelector('h2');
    if (first) {
      first.setAttribute('tabindex', '-1');
      first.focus();
    }
  }

  function closeHelp() {
    if (help?.open) {
      help.close();
    }
  }

  if (help) {
    help.addEventListener('close', () => {
      if (returnFocus && typeof returnFocus.focus === 'function') {
        returnFocus.focus();
      }
      returnFocus = null;
    });
  }

  function clickFromAnchor(selector) {
    var anchor = document.querySelector(selector);
    if (anchor?.getAttribute('href')) {
      window.location.assign(anchor.getAttribute('href'));
      return true;
    }
    return false;
  }

  // Moves focus to the first earlier version in the inspector's Evolution list. Enter opens it.
  function focusEvolution() {
    var first = document.querySelector('[data-evolution-item]');
    if (first === null) {
      return false;
    }
    first.focus();
    return true;
  }

  function moveSource(step) {
    var links = Array.prototype.slice.call(document.querySelectorAll('.source-list a'));
    var current = links.findIndex((link) => link.getAttribute('aria-current') === 'page');
    var next = links[current + step];
    if (current === -1 || !next) {
      return false;
    }
    window.location.assign(next.getAttribute('href'));
    return true;
  }

  function currentView() {
    var main = document.querySelector('main[data-view]');
    return main ? main.getAttribute('data-view') : null;
  }

  // The repository kind of this page, from its main element: 'git', 'jj', or null on pages with no repository.
  function repoVcs() {
    var main = document.querySelector('main[data-vcs]');
    return main ? main.getAttribute('data-vcs') : null;
  }

  // Acts on the focused path row of the jj working copy through that row's own button, so a key and a click
  // run the same operation. Returns false when no path row has focus, and the key then does nothing here.
  function jjPathKey(selector) {
    var active = document.activeElement;
    var row = active?.matches?.('[data-list-item]') ? active.closest('.file-row') : null;
    if (!row) {
      return false;
    }
    var button = row.querySelector(selector);
    if (button && !button.hasAttribute('disabled')) {
      button.click();
    }
    return true;
  }

  // Keys for the jj working copy in the status view. d, c and n open the composer in that mode. s, S and r
  // squash, split out and restore the focused path. Each is the lazyjj or jj vocabulary the binding table cites.
  function jjWorkingCopyKey(key) {
    if (key === 'd') {
      return openComposer('describe');
    }
    if (key === 'c') {
      return openComposer('commit');
    }
    if (key === 'n') {
      return openComposer('new');
    }
    if (key === 's') {
      return jjPathKey('[data-write="jj-squash"]');
    }
    if (key === 'S') {
      return jjPathKey('[data-write="jj-split"]');
    }
    if (key === 'r') {
      return jjPathKey('[data-write="jj-restore"]');
    }
    return false;
  }

  // Focuses a field by its id. Returns false when the page has no such field.
  function focusField(id) {
    const field = document.getElementById(id);
    if (!field) {
      return false;
    }
    field.focus();
    return true;
  }

  // Keys for the selected change in a jj log, named after lazyjj's log tab where it has one. Each key acts through
  // the inspector's own control, so a key and a click run the same operation. r moves to the rebase destination.
  function jjLogKey(key) {
    if (key === 'n') {
      return clickControl('[data-write="jj-new-on"]');
    }
    if (key === 'D') {
      return clickControl('[data-write="jj-duplicate"]');
    }
    if (key === 's') {
      return clickControl('[data-write="jj-squash-parent"]');
    }
    if (key === 'a') {
      return clickControl('[data-write="jj-abandon"]');
    }
    if (key === 'd') {
      return clickFromAnchor('a[data-action="jj.describe"]');
    }
    if (key === 'r') {
      return focusField('rebase-destination');
    }
    return false;
  }

  // Keys for the Refs view. n focuses the new-branch field, or the new-bookmark field in jj. In git, Enter, Space,
  // d and g act on the focused row. In jj, b moves the focused bookmark and d deletes it. Each acts through that row's
  // own button, so a key and a click run the same operation.
  function refsKey(key) {
    const jj = repoVcs() === 'jj';
    if (key === 'n') {
      return focusField(jj ? 'bookmark-name' : 'branch-name');
    }
    // Only the row itself takes these keys. A focused button in the row keeps its own Enter and Space.
    const active = document.activeElement;
    const row = active?.matches?.('[data-ref-row]') ? active : null;
    if (!row) {
      return false;
    }
    let selector = null;
    if (jj) {
      if (key === 'b') {
        selector = '[data-write="jj-bookmark-set"]';
      } else if (key === 'd') {
        selector = '[data-write="jj-bookmark-delete"]';
      }
    } else if (key === 'Enter' || key === 'Space') {
      selector = '[data-write="branch-switch"], [data-write="stash-apply"]';
    } else if (key === 'd') {
      selector = '[data-write="branch-delete"], [data-write="stash-drop"]';
    } else if (key === 'g') {
      selector = '[data-write="stash-pop"]';
    }
    if (selector === null) {
      return false;
    }
    const button = row.querySelector(selector);
    if (button && !button.hasAttribute('disabled')) {
      button.click();
    }
    return true;
  }

  function moveHunk(step) {
    var hunks = Array.prototype.slice.call(document.querySelectorAll('[data-hunk]'));
    if (hunks.length === 0) {
      return false;
    }
    hunkIndex = Math.min(hunks.length - 1, Math.max(0, hunkIndex + step));
    hunks[hunkIndex].setAttribute('tabindex', '-1');
    hunks[hunkIndex].focus();
    hunks[hunkIndex].scrollIntoView({ block: 'start' });
    return true;
  }

  function clearFilter() {
    var filter = document.getElementById('filter');
    if (!filter || filter.value === '') {
      return false;
    }
    filter.value = '';
    if (filter.form) {
      filter.form.requestSubmit();
    }
    return true;
  }

  // Space toggles a file row's checkbox, and only while that row has focus.
  // Anywhere else this returns false and the browser keeps its own Space.
  function toggleListRow(event) {
    var target = event.target;
    if (!(target instanceof Element) || !target.matches('[data-list-item]')) {
      return false;
    }
    var row = target.closest('.file-row');
    var check = row ? row.querySelector('.check') : null;
    if (!check) {
      return false;
    }
    check.click();
    return true;
  }

  // Stages everything, or unstages everything when nothing is left unstaged.
  function toggleAllStaged() {
    var stage = document.querySelector('[data-write="stage-all"]');
    var unstage = document.querySelector('[data-write="unstage-all"]');
    if (!stage || !unstage) {
      return false;
    }
    var counts = Array.prototype.slice.call(document.querySelectorAll('.seg-item'));
    var unstaged = counts.find((item) => /^Unstaged \d+$/.test(item.textContent.trim()));
    var remaining = unstaged ? Number(unstaged.textContent.trim().split(' ')[1]) : 1;
    (remaining === 0 ? unstage : stage).click();
    return true;
  }

  // Moves focus to the first reset button of the selected commit. Enter on it runs the reset.
  function focusFirstReset() {
    const first = document.querySelector('[data-write="reset"]');
    if (first === null) {
      return false;
    }
    first.focus();
    return true;
  }

  // Clicks the first control matching the selector, when there is one that can be used.
  function clickControl(selector) {
    const control = document.querySelector(selector);
    if (control === null || control.hasAttribute('disabled')) {
      return false;
    }
    control.click();
    return true;
  }

  // Discards the hunk that has focus, or else the selected file. Both ask first.
  function discardFocused() {
    var active = document.activeElement;
    var block = active?.closest?.('.hunk-block') ?? null;
    var target = block
      ? block.querySelector('[data-write="discard-hunks"]')
      : document.querySelector('[data-write="discard-paths"]');
    if (!target) {
      return false;
    }
    target.click();
    return true;
  }

  // Opens the composer for HEAD in amend or reword mode. Only repositories that take writes have one.
  function openComposer(mode) {
    var match = /^\/repos\/[^/]+/.exec(window.location.pathname);
    if (!match || !document.querySelector('a[href$="/commit"]')) {
      return false;
    }
    window.location.assign(`${match[0]}/commit?mode=${mode}`);
    return true;
  }

  // Undoes the last operation of this repository, through the write client.
  function undoLast() {
    if (!window.lazyfagWrites || !document.querySelector('a[href$="/commit"]')) {
      return false;
    }
    var match = /^\/repos\/([^/]+)\//.exec(window.location.pathname);
    if (!match) {
      return false;
    }
    window.lazyfagWrites.undoLast(decodeURIComponent(match[1]));
    return true;
  }

  // Keeps Tab and Shift+Tab inside the open help panel. A native modal dialog
  // does not wrap focus by itself in every browser.
  function trapTab(event) {
    var stops = Array.prototype.slice.call(
      help.querySelectorAll('button, a[href], input, select, textarea'),
    );
    if (stops.length === 0) {
      event.preventDefault();
      return;
    }
    var first = stops[0];
    var last = stops[stops.length - 1];
    var active = document.activeElement;
    var outside = !help.contains(active);
    if (event.shiftKey && (active === first || outside || active === help.querySelector('h2'))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || outside)) {
      event.preventDefault();
      first.focus();
    }
  }

  document.addEventListener('keydown', (event) => {
    // Ctrl+Enter submits the composer from anywhere in it, including its fields.
    var chord = (event.ctrlKey ? 'Ctrl+' : '') + event.key;
    if (chord === 'Ctrl+Enter' && !event.altKey && !event.metaKey) {
      const composer = document.getElementById('composer');
      if (composer) {
        event.preventDefault();
        composer.requestSubmit();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    var key = event.key === ' ' ? 'Space' : event.key;
    var typing = isTextField(event.target);
    var filter = document.getElementById('filter');

    if (key === 'Tab' && help?.open) {
      trapTab(event);
      return;
    }

    if (key === 'Escape') {
      if (help?.open) {
        return;
      }
      if (typing && event.target.id === 'filter') {
        event.target.blur();
        if (clearFilter()) {
          event.preventDefault();
        }
      }
      return;
    }
    if (typing) {
      return;
    }

    if (currentView() === 'status' && repoVcs() === 'jj' && jjWorkingCopyKey(key)) {
      event.preventDefault();
      return;
    }

    if (currentView() === 'log' && repoVcs() === 'jj' && jjLogKey(key)) {
      event.preventDefault();
      return;
    }

    if (currentView() === 'refs' && refsKey(key)) {
      event.preventDefault();
      return;
    }

    if (key === '?') {
      event.preventDefault();
      if (help?.open) {
        closeHelp();
      } else {
        openHelp();
      }
    } else if (key === '/') {
      if (filter) {
        event.preventDefault();
        filter.focus();
      }
    } else if (key === 'j' || key === 'ArrowDown') {
      if (moveInList(1)) {
        event.preventDefault();
      }
    } else if (key === 'k' || key === 'ArrowUp') {
      if (moveInList(-1)) {
        event.preventDefault();
      }
    } else if (key === '[') {
      if (moveSource(-1)) {
        event.preventDefault();
      }
    } else if (key === ']') {
      if (moveSource(1)) {
        event.preventDefault();
      }
    } else if (key === 'g') {
      if (currentView() === 'log' && focusFirstReset()) {
        event.preventDefault();
      }
    } else if (key === 's') {
      if (clickControl('[data-write="stash-push"]')) {
        event.preventDefault();
      }
    } else if (key === 'v') {
      if (focusEvolution()) {
        event.preventDefault();
      }
    } else if (key === ',') {
      if (clickFromAnchor('a[data-action="log.newerPage"]')) {
        event.preventDefault();
      }
    } else if (key === '.') {
      if (clickFromAnchor('a[data-action="log.olderPage"]')) {
        event.preventDefault();
      }
    } else if (key === 'n') {
      if (moveHunk(1)) {
        event.preventDefault();
      }
    } else if (key === 'p') {
      if (moveHunk(-1)) {
        event.preventDefault();
      }
    } else if (key === 'ArrowRight') {
      if (disclosureKey(1)) {
        event.preventDefault();
      }
    } else if (key === 'ArrowLeft') {
      if (disclosureKey(-1)) {
        event.preventDefault();
      }
    } else if (key === 'Space') {
      if (toggleListRow(event)) {
        event.preventDefault();
      }
    } else if (key === 'a') {
      if (toggleAllStaged()) {
        event.preventDefault();
      }
    } else if (key === 'd') {
      if (discardFocused()) {
        event.preventDefault();
      }
    } else if (key === 'c') {
      if (clickFromAnchor('a.btn-primary[href$="/commit"]')) {
        event.preventDefault();
      }
    } else if (key === 'A') {
      if (repoVcs() === 'git' && openComposer('amend')) {
        event.preventDefault();
      }
    } else if (key === 'r') {
      if (repoVcs() === 'git' && openComposer('reword')) {
        event.preventDefault();
      }
    } else if (key === 'z') {
      if (undoLast()) {
        event.preventDefault();
      }
    }
  });
})();
