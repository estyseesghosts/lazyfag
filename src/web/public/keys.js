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

  function listItems() {
    return Array.prototype.slice.call(document.querySelectorAll('[data-list-item]'));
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
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    var key = event.key;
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
    }
  });
})();
