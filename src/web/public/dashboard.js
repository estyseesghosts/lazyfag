// Keeps the figures line of each repository row current from the event stream.
// Text only: the server formats every figure, and this script sets textContent.
(() => {
  if (typeof EventSource !== 'function') {
    return;
  }

  function setFigures(repoId, text) {
    const cells = document.querySelectorAll('[data-figures]');
    for (const cell of cells) {
      if (cell.dataset.figures === repoId) {
        cell.textContent = text;
      }
    }
  }

  const source = new EventSource('/api/events');
  source.addEventListener('snapshot', (event) => {
    const data = JSON.parse(event.data);
    for (const item of data.repos) {
      setFigures(item.repoId, item.text);
    }
  });
  source.addEventListener('repo', (event) => {
    const data = JSON.parse(event.data);
    setFigures(data.repoId, data.text);
  });
})();
