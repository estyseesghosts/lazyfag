// Dashboard script. Keeps the Size, Build dirs and Activity cells current from
// the event stream, runs the toolbar's monitor actions over POST with the page's
// CSRF token, keeps the scan line current, and opens or closes the related rows
// under a parent. Text only: the server formats
// every value, and this script sets textContent.
(() => {
  if (typeof EventSource !== 'function') {
    return;
  }

  const COLUMNS = ['size', 'build', 'activity'];
  const meta = document.querySelector('meta[name="csrf-token"]');
  const token = meta ? meta.getAttribute('content') : '';
  const scanStatus = document.querySelector('[data-scan-status]');
  const status = document.querySelector('footer.status[data-repo-total]');

  function setCells(cells) {
    for (const cell of cells) {
      const row = document.querySelector(`tr[data-repo="${CSS.escape(cell.repoId)}"]`);
      if (row === null) {
        continue;
      }
      for (const column of COLUMNS) {
        const target = row.querySelector(`[data-cell="${column}"]`);
        if (target !== null && typeof cell[column] === 'string') {
          target.textContent = cell[column];
        }
      }
    }
  }

  // Queues a monitor action. The server answers 202 at once; the figures follow on the event stream.
  async function monitorAction(action, button) {
    button.disabled = true;
    try {
      const response = await fetch(`/api/monitor/${action}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
        body: '{}',
      });
      if (!response.ok) {
        throw new Error(`The request was refused (${response.status}).`);
      }
    } catch (error) {
      if (scanStatus !== null) {
        scanStatus.textContent = error.message;
      }
    } finally {
      button.disabled = false;
    }
  }

  // Related rows start collapsed. The parents the owner opened are kept for this session only.
  const EXPANDED_KEY = 'lazyfag.dashboard.expanded';

  function expandedParents() {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(EXPANDED_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      // Storage may be off or hold a bad value. The rows then start collapsed.
      return [];
    }
  }

  function rememberExpanded(ids) {
    try {
      window.sessionStorage.setItem(EXPANDED_KEY, JSON.stringify([...ids]));
    } catch {
      // Without storage the state lasts until the next reload.
    }
  }

  function setDisclosure(button, open) {
    const repoId = button.getAttribute('data-disclosure');
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    for (const row of document.querySelectorAll(`tr[data-parent="${CSS.escape(repoId)}"]`)) {
      row.hidden = !open;
    }
  }

  const openParents = new Set(expandedParents());
  for (const button of document.querySelectorAll('[data-disclosure]')) {
    const repoId = button.getAttribute('data-disclosure');
    setDisclosure(button, openParents.has(repoId));
    button.addEventListener('click', () => {
      const nowOpen = button.getAttribute('aria-expanded') !== 'true';
      setDisclosure(button, nowOpen);
      if (nowOpen) {
        openParents.add(repoId);
      } else {
        openParents.delete(repoId);
      }
      rememberExpanded(openParents);
    });
  }

  for (const button of document.querySelectorAll('[data-monitor]')) {
    button.addEventListener('click', () => {
      monitorAction(button.getAttribute('data-monitor'), button);
    });
  }

  const source = new EventSource('/api/events');
  source.addEventListener('snapshot', (event) => {
    setCells(JSON.parse(event.data).repos);
  });
  source.addEventListener('repo', (event) => {
    setCells([JSON.parse(event.data)]);
  });
  source.addEventListener('build', (event) => {
    setCells(JSON.parse(event.data).cells);
  });
  source.addEventListener('scan', (event) => {
    const scan = JSON.parse(event.data);
    // A changed repository count means rows were added or removed, so the table is redrawn.
    if (status !== null && String(scan.repoCount) !== status.getAttribute('data-repo-total')) {
      window.location.reload();
      return;
    }
    if (scanStatus !== null) {
      scanStatus.textContent = 'scanned just now';
    }
  });
})();
