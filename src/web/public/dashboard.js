// Keeps the Size, Build dirs and Activity cells current from the event stream.
// Text only: the server formats every value, and this script sets textContent.
(() => {
  if (typeof EventSource !== 'function') {
    return;
  }

  const COLUMNS = ['size', 'build', 'activity'];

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
})();
