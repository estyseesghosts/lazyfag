// Dashboard script. Keeps the Size, Build dirs and Activity cells current from
// the event stream, runs the toolbar's monitor actions over POST with the page's
// CSRF token, keeps the scan line current, opens or closes the related rows
// under a parent, and sorts the table by a clicked column header. Text only:
// the server formats every value, and this script sets textContent.
(() => {
  const COLUMNS = ['size', 'build', 'activity'];
  const SORT_KEYS = ['repository', 'remote', 'ownership', 'size', 'build', 'activity'];
  const TEXT_KEYS = new Set(['repository', 'remote']);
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
      if (typeof cell.sort === 'object' && cell.sort !== null) {
        for (const key of SORT_KEYS) {
          const value = cell.sort[key];
          const attribute = `data-sort-${key}`;
          if (value === null || value === undefined) {
            row.removeAttribute(attribute);
          } else {
            row.setAttribute(attribute, String(value));
          }
        }
      }
    }
    if (sortTouched) {
      applySort(sortState.key, sortState.direction);
    }
  }

  // Column sorting. One click on a header sorts descending, a second ascending,
  // and a third returns to the default: activity, most recent first. A missing
  // key sorts last in either direction. Related rows travel with their parent.
  const DEFAULT_SORT = { key: 'activity', direction: 'desc' };
  let sortState = { ...DEFAULT_SORT };
  let sortTouched = false;

  function compareRows(a, b, key, direction) {
    const aValue = a.getAttribute(`data-sort-${key}`);
    const bValue = b.getAttribute(`data-sort-${key}`);
    const aMissing = aValue === null || aValue === '';
    const bMissing = bValue === null || bValue === '';
    if (aMissing || bMissing) {
      if (aMissing && bMissing) {
        return (a.getAttribute('data-repo') || '').localeCompare(b.getAttribute('data-repo') || '');
      }
      return aMissing ? 1 : -1;
    }
    const compared = TEXT_KEYS.has(key)
      ? aValue.localeCompare(bValue)
      : Number(aValue) - Number(bValue);
    if (compared === 0) {
      return (a.getAttribute('data-repo') || '').localeCompare(b.getAttribute('data-repo') || '');
    }
    return direction === 'desc' ? -compared : compared;
  }

  function applySort(key, direction) {
    const tbody = document.querySelector('table.table tbody');
    if (tbody === null) {
      return;
    }
    const units = [];
    const byParent = new Map();
    for (const row of tbody.querySelectorAll('tr[data-repo]')) {
      const parentId = row.getAttribute('data-parent');
      const unit = parentId === null ? undefined : byParent.get(parentId);
      if (unit === undefined) {
        const fresh = [row];
        units.push(fresh);
        byParent.set(row.getAttribute('data-repo'), fresh);
      } else {
        unit.push(row);
      }
    }
    units.sort((a, b) => compareRows(a[0], b[0], key, direction));
    for (const unit of units) {
      for (const row of unit) {
        tbody.appendChild(row);
      }
    }
    for (const header of document.querySelectorAll('th[data-sort-key]')) {
      const current = header.getAttribute('data-sort-key') === key;
      if (current) {
        header.setAttribute('aria-sort', direction === 'desc' ? 'descending' : 'ascending');
      } else {
        header.removeAttribute('aria-sort');
      }
      const arrow = header.querySelector('.sort-arrow');
      if (arrow !== null) {
        arrow.textContent = current ? (direction === 'desc' ? '▼' : '▲') : '';
      }
    }
  }

  for (const button of document.querySelectorAll('[data-sort]')) {
    button.addEventListener('click', () => {
      const key = button.getAttribute('data-sort');
      if (key !== sortState.key) {
        sortState = { key, direction: 'desc' };
      } else if (sortState.direction === 'desc') {
        sortState = { key, direction: 'asc' };
      } else {
        sortState = { ...DEFAULT_SORT };
      }
      sortTouched = !(
        sortState.key === DEFAULT_SORT.key && sortState.direction === DEFAULT_SORT.direction
      );
      applySort(sortState.key, sortState.direction);
    });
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

  if (typeof EventSource === 'function') {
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
  }
})();
