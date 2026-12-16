// Write client. Posts operations and undo to the server as JSON over POST,
// with the per-process token the page carries in its csrf-token meta tag. The
// server refuses any other method or a missing token, so this file never
// changes state on its own: a caller must ask for a write. Served from
// /assets/writes.js under the page's CSP.
(() => {
  const meta = document.querySelector('meta[name="csrf-token"]');
  const token = meta ? meta.getAttribute('content') : '';

  class WriteError extends Error {
    constructor(status, message) {
      super(message);
      this.name = 'WriteError';
      this.status = status;
    }
  }

  async function send(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    let data = {};
    try {
      data = text === '' ? {} : JSON.parse(text);
    } catch {
      data = { error: response.statusText || 'The server sent an unreadable reply.' };
    }
    if (!response.ok) {
      throw new WriteError(response.status, data.error || 'The write failed.');
    }
    return data;
  }

  // Runs one operation. Pass confirmation only with a token from a previous confirm reply.
  function operation(repoId, descriptor, confirmation) {
    const body = { operation: descriptor };
    if (confirmation !== undefined) {
      body.confirmation = confirmation;
    }
    return send(`/api/repos/${encodeURIComponent(repoId)}/operations`, body);
  }

  // Undoes the most recent journaled operation of this repository.
  function undo(repoId) {
    return send(`/api/repos/${encodeURIComponent(repoId)}/undo`, {});
  }

  window.lazyfagWrites = { operation, undo, WriteError };
})();
