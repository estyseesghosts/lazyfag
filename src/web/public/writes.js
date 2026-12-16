// Write client. Posts operations and undo to the server as JSON over POST,
// with the per-process token the page carries in its csrf-token meta tag. The
// server refuses any other method or a missing token. Destructive operations
// open a confirmation sheet built from the server's preview, and the sheet's
// confirm sends back the single-use token the server issued for that preview.
// Every write reloads the window so the figures shown are the repository's.
// Served from /assets/writes.js under the page's CSP: no inline script, no
// innerHTML with request data.
(() => {
  const NOTICE_KEY = 'lazyfag.notice';
  const SUBJECT_GUIDE = 72;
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

  function repoPath(repoId) {
    return `/api/repos/${encodeURIComponent(repoId)}`;
  }

  // Sends one operation. Pass confirmation only with a token from a confirm reply.
  function operation(repoId, descriptor, confirmation) {
    const body = { operation: descriptor };
    if (confirmation !== undefined) {
      body.confirmation = confirmation;
    }
    return send(`${repoPath(repoId)}/operations`, body);
  }

  // Undoes the most recent journaled operation of this repository.
  function undo(repoId) {
    return send(`${repoPath(repoId)}/undo`, {});
  }

  function repoIdFromLocation() {
    const match = /^\/repos\/([^/]+)\//.exec(window.location.pathname);
    return match ? decodeURIComponent(match[1]) : null;
  }

  // The jj operation this page was rendered at. A jj write sends it back, and the server refuses it when the
  // repository has moved on. Empty outside jj, where no jj write is made.
  function operationId() {
    const main = document.querySelector('main[data-operation]');
    return main ? main.getAttribute('data-operation') : '';
  }

  // The split message is read from the field above the working-copy paths, so a split out part has its own message.
  function splitMessage() {
    const field = document.getElementById('split-message');
    return field ? field.value.trim() : '';
  }

  // The jj descriptor the composer's mode names. Describe sets the message of the revision the composer names (@ unless
  // a log inspector named a change); New opens an empty change above it with the message; Commit describes @ and opens
  // an empty change above it.
  function jjComposerDescriptor(mode, message, revision) {
    const expectedOp = operationId();
    if (mode === 'describe') {
      return { kind: 'jj-describe', expectedOp, revision, message };
    }
    if (mode === 'new') {
      return { kind: 'jj-new', expectedOp, revision, message };
    }
    return { kind: 'jj-commit', expectedOp, message, paths: null };
  }

  // A short form of a revision or operation id for a notice: the first twelve characters.
  function shortId(value) {
    return String(value ?? '').slice(0, 12);
  }

  // The notice text for a finished write. A jj rewrite that left changes conflicted names them, so the notice says so.
  function noticeTextFor(descriptor, outcome) {
    const text = titleOf(descriptor);
    const conflicts = outcome && Array.isArray(outcome.newConflicts) ? outcome.newConflicts : [];
    return conflicts.length === 0 ? text : `${text} New conflicts in ${conflicts.join(', ')}.`;
  }

  // Reloads the window after a write. A selection in the URL (a log commit, an operation) may name an id the write
  // just rewrote, so those parameters are dropped and the window shows its default selection.
  function reloadWindow() {
    const url = new URL(window.location.href);
    for (const name of ['commit', 'op', 'rev', 'from']) {
      url.searchParams.delete(name);
    }
    window.location.assign(url.toString());
  }

  function titleOf(descriptor) {
    const count = Array.isArray(descriptor.paths)
      ? descriptor.paths.length
      : Array.isArray(descriptor.hunkIds)
        ? descriptor.hunkIds.length
        : 0;
    switch (descriptor.kind) {
      case 'stage-paths':
        return `Staged ${count} path(s).`;
      case 'unstage-paths':
        return `Unstaged ${count} path(s).`;
      case 'discard-paths':
        return `Discarded changes in ${count} path(s).`;
      case 'stage-hunks':
        return `Staged ${count} hunk(s) in ${descriptor.path}.`;
      case 'unstage-hunks':
        return `Unstaged ${count} hunk(s) in ${descriptor.path}.`;
      case 'discard-hunks':
        return `Discarded ${count} hunk(s) in ${descriptor.path}.`;
      case 'stage-all':
        return 'Staged all changes.';
      case 'unstage-all':
        return 'Unstaged all changes.';
      case 'commit':
        return 'Committed the staged changes.';
      case 'amend':
        return 'Amended the last commit.';
      case 'reword':
        return 'Reworded the last commit.';
      case 'reset':
        return `Reset ${descriptor.mode} to ${descriptor.target.slice(0, 7)}.`;
      case 'stash-push':
        return 'Stashed the tracked changes.';
      case 'stash-pop':
        return `Popped stash@{${descriptor.index}}.`;
      case 'stash-apply':
        return `Applied stash@{${descriptor.index}}.`;
      case 'stash-drop':
        return `Dropped stash@{${descriptor.index}}.`;
      case 'branch-create':
        return `Created branch ${descriptor.name}.`;
      case 'branch-switch':
        return `Switched to ${descriptor.name}.`;
      case 'branch-delete':
        return `Deleted branch ${descriptor.name}.`;
      case 'jj-describe':
        return 'Described the working copy.';
      case 'jj-commit':
        return 'Committed the working copy.';
      case 'jj-new':
        return 'Started a new change.';
      case 'jj-squash':
        return descriptor.paths === null
          ? `Squashed ${shortId(descriptor.from)} into its parent.`
          : `Squashed ${count} path(s) into the parent.`;
      case 'jj-duplicate':
        return `Duplicated ${shortId(descriptor.revision)}.`;
      case 'jj-abandon':
        return `Abandoned ${shortId(descriptor.revision)}.`;
      case 'jj-rebase':
        return `Rebased ${shortId(descriptor.revision)}.`;
      case 'jj-bookmark-create':
        return `Created bookmark ${descriptor.name}.`;
      case 'jj-bookmark-set':
        return `Moved bookmark ${descriptor.name}.`;
      case 'jj-bookmark-delete':
        return `Deleted bookmark ${descriptor.name}.`;
      case 'jj-workspace-add':
        return `Added workspace ${descriptor.name}.`;
      case 'jj-workspace-forget':
        return `Forgot workspace ${descriptor.name}.`;
      case 'jj-op-restore':
        return `Restored operation ${shortId(descriptor.operation)}.`;
      case 'jj-split':
        return `Split ${count} path(s) out.`;
      case 'jj-restore':
        return `Restored ${count} path(s) from the parent.`;
      default:
        return 'Done.';
    }
  }

  // Undo reverses the last journaled operation, so a notice may offer it only when that operation is one the server undoes.
  // Pop and apply are not undone by the journal, so their notices offer no Undo.
  function isUndoable(kind) {
    return kind !== 'stash-pop' && kind !== 'stash-apply';
  }

  // Keeps a message for the page the reload or navigation lands on.
  function keepNotice(notice) {
    sessionStorage.setItem(NOTICE_KEY, JSON.stringify(notice));
  }

  function noticeElement(text, options) {
    const notice = document.createElement('div');
    notice.className = options.failed ? 'notice is-failed' : 'notice';
    notice.setAttribute('role', options.failed ? 'alert' : 'status');
    const title = document.createElement('div');
    title.className = 'notice-title';
    title.textContent = text;
    notice.appendChild(title);
    if (options.undoable) {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'notice-action';
      action.setAttribute('data-write', 'undo');
      action.textContent = 'Undo';
      notice.appendChild(action);
    }
    return notice;
  }

  // Shows a notice on the current page, in the slot the window renders.
  function showNotice(text, options) {
    const slot = document.getElementById('notices');
    if (slot === null) {
      return;
    }
    slot.replaceChildren(noticeElement(text, options));
  }

  // Builds the confirmation sheet from the server's preview. Resolves true only when the confirm button is chosen.
  function confirmSheet(preview) {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = preview.destructive
        ? 'sheet sheet-dialog is-destructive'
        : 'sheet sheet-dialog';
      dialog.setAttribute('aria-label', 'Confirm');
      const form = document.createElement('form');
      form.method = 'dialog';

      const message = document.createElement('p');
      message.className = 'sheet-message';
      message.textContent = `${preview.title}?`;
      form.appendChild(message);

      const info = document.createElement('p');
      info.className = 'sheet-info';
      info.textContent = preview.reversibility;
      form.appendChild(info);

      const commandLabel = document.createElement('div');
      commandLabel.className = 'command-label';
      commandLabel.textContent = 'Command to run';
      form.appendChild(commandLabel);
      const command = document.createElement('div');
      command.className = 'command';
      command.textContent = preview.commands.join('\n');
      form.appendChild(command);

      const affectedLabel = document.createElement('div');
      affectedLabel.className = 'command-label';
      affectedLabel.textContent = 'Affected';
      form.appendChild(affectedLabel);
      const affected = document.createElement('div');
      affected.className = 'command';
      affected.textContent = preview.affected.join('\n');
      form.appendChild(affected);

      const buttons = document.createElement('div');
      buttons.className = 'sheet-buttons';
      const cancel = document.createElement('button');
      cancel.type = 'submit';
      cancel.value = 'cancel';
      cancel.className = 'btn btn-tertiary';
      cancel.textContent = 'Cancel';
      cancel.setAttribute('autofocus', '');
      const confirm = document.createElement('button');
      confirm.type = 'submit';
      confirm.value = 'confirm';
      confirm.className = preview.destructive ? 'btn btn-destructive-confirm' : 'btn btn-primary';
      confirm.textContent = preview.title;
      buttons.append(cancel, confirm);
      form.appendChild(buttons);

      dialog.appendChild(form);
      document.body.appendChild(dialog);
      dialog.addEventListener(
        'close',
        () => {
          resolve(dialog.returnValue === 'confirm');
          dialog.remove();
        },
        { once: true },
      );
      dialog.showModal();
      cancel.focus();
    });
  }

  // Runs one operation end to end: asks for confirmation when the server does, then reports the result.
  async function perform(repoId, descriptor) {
    const first = await operation(repoId, descriptor);
    if (first.status !== 'confirm') {
      return first;
    }
    const confirmed = await confirmSheet(first.preview);
    if (!confirmed) {
      return null;
    }
    return operation(repoId, descriptor, first.token);
  }

  // Runs an operation from a control on the page and reloads the window to show the result.
  async function fromControl(repoId, descriptor) {
    try {
      const outcome = await perform(repoId, descriptor);
      if (outcome === null) {
        return;
      }
      keepNotice({
        text: noticeTextFor(descriptor, outcome),
        undoable: isUndoable(descriptor.kind),
      });
      reloadWindow();
    } catch (error) {
      showNotice(error.message || 'The write failed.', { failed: true });
    }
  }

  async function undoLast(repoId) {
    try {
      await undo(repoId);
      keepNotice({ text: 'Undid the last operation.', undoable: false });
      window.location.reload();
    } catch (error) {
      showNotice(error.message || 'The undo failed.', { failed: true });
    }
  }

  function descriptorFor(control) {
    const kind = control.getAttribute('data-write');
    const path = control.getAttribute('data-path');
    const hunkId = control.getAttribute('data-hunk-id');
    const name = control.getAttribute('data-name');
    const index = Number(control.getAttribute('data-index'));
    switch (kind) {
      case 'reset':
        return {
          kind,
          mode: control.getAttribute('data-mode'),
          target: control.getAttribute('data-target'),
        };
      case 'stash-push':
        return { kind };
      case 'stash-pop':
      case 'stash-apply':
      case 'stash-drop':
        return { kind, index };
      case 'branch-switch':
      case 'branch-delete':
        return { kind, name };
      case 'stage-paths':
      case 'unstage-paths':
      case 'discard-paths':
        return { kind, paths: [path] };
      case 'stage-hunks':
      case 'unstage-hunks':
      case 'discard-hunks':
        return { kind, path, hunkIds: [hunkId] };
      case 'stage-all':
      case 'unstage-all':
        return { kind };
      // jj working copy: one path of @, moved into the parent, split out into a new change, or restored from the parent.
      case 'jj-squash':
        return { kind, expectedOp: operationId(), from: '@', into: '@-', paths: [path] };
      case 'jj-split':
        return {
          kind,
          expectedOp: operationId(),
          revision: '@',
          paths: [path],
          message: splitMessage(),
        };
      case 'jj-restore':
        return { kind, expectedOp: operationId(), from: '@-', paths: [path] };
      // jj log inspector: the change the log selected. Its id is the change id, or a commit id for a parent.
      case 'jj-new-on':
        return {
          kind: 'jj-new',
          expectedOp: operationId(),
          revision: control.getAttribute('data-rev'),
          message: '',
        };
      case 'jj-duplicate':
        return { kind, expectedOp: operationId(), revision: control.getAttribute('data-rev') };
      case 'jj-abandon':
        return { kind, expectedOp: operationId(), revision: control.getAttribute('data-rev') };
      case 'jj-squash-parent':
        return {
          kind: 'jj-squash',
          expectedOp: operationId(),
          from: control.getAttribute('data-rev'),
          into: control.getAttribute('data-into'),
          paths: null,
        };
      // jj refs and worktrees: a bookmark moves to the change in the At change field, which starts as @.
      case 'jj-bookmark-set':
        return {
          kind,
          expectedOp: operationId(),
          name,
          revision: fieldValue('bookmark-revision') || '@',
        };
      case 'jj-bookmark-delete':
      case 'jj-workspace-forget':
        return { kind, expectedOp: operationId(), name };
      case 'jj-op-restore':
        return { kind, expectedOp: operationId(), operation: control.getAttribute('data-op') };
      default:
        return null;
    }
  }

  document.addEventListener('click', (event) => {
    const control = event.target instanceof Element ? event.target.closest('[data-write]') : null;
    if (control === null || control.hasAttribute('disabled')) {
      return;
    }
    const repoId = repoIdFromLocation();
    if (repoId === null) {
      return;
    }
    const kind = control.getAttribute('data-write');
    if (kind === 'undo') {
      event.preventDefault();
      undoLast(repoId);
      return;
    }
    const descriptor = descriptorFor(control);
    if (descriptor !== null) {
      event.preventDefault();
      if (kind === 'jj-split' && descriptor.message === '') {
        showNotice('Write a message for the part you split out first.', { failed: true });
        return;
      }
      fromControl(repoId, descriptor);
    }
  });

  function composerMessage(form) {
    const subject = form.elements.subject.value.trim();
    const body = form.elements.body.value.trimEnd();
    return body === '' ? subject : `${subject}\n\n${body}`;
  }

  function bindComposer(form) {
    const subject = form.elements.subject;
    const body = form.elements.body;
    const readout = form.querySelector('[data-readout]');
    const previewSubject = document.querySelector('[data-preview-subject]');
    const previewBody = document.querySelector('[data-preview-body]');
    subject.addEventListener('input', () => {
      if (readout !== null) {
        readout.textContent = `${subject.value.length} / ${SUBJECT_GUIDE}`;
      }
      if (previewSubject !== null) {
        previewSubject.textContent = subject.value;
      }
    });
    body.addEventListener('input', () => {
      if (previewBody !== null) {
        previewBody.textContent = body.value;
      }
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const repoId = form.getAttribute('data-repo');
      // A jj composer has three buttons, each with its mode as its value. Ctrl Enter has no button, so it runs the form's mode.
      const mode = event.submitter?.value || form.getAttribute('data-mode');
      const message = composerMessage(form);
      if (message.trim() === '') {
        showNotice('The subject is empty. Write one before committing.', { failed: true });
        return;
      }
      const isJj = form.getAttribute('data-vcs') === 'jj';
      const revision = form.getAttribute('data-rev') || '@';
      const descriptor = isJj
        ? jjComposerDescriptor(mode, message, revision)
        : { kind: mode, message };
      try {
        await operation(repoId, descriptor);
        keepNotice({ text: titleOf(descriptor), undoable: true });
        window.location.assign(`/repos/${encodeURIComponent(repoId)}/status`);
      } catch (error) {
        showNotice(error.message || 'The write failed.', { failed: true });
      }
    });
  }

  // Creates a branch at HEAD from the name in the Refs view's field, then shows the Refs view with a notice.
  function bindBranchForm(form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const repoId = form.getAttribute('data-repo');
      const name = form.elements.name.value.trim();
      if (name === '') {
        showNotice('Write a branch name first.', { failed: true });
        return;
      }
      try {
        await operation(repoId, { kind: 'branch-create', name });
        keepNotice({ text: titleOf({ kind: 'branch-create', name }), undoable: true });
        window.location.assign(`/repos/${encodeURIComponent(repoId)}/refs`);
      } catch (error) {
        showNotice(error.message || 'The write failed.', { failed: true });
      }
    });
  }

  // The trimmed value of a field on the page, or an empty string when the field is not there.
  function fieldValue(id) {
    const field = document.getElementById(id);
    return field instanceof HTMLInputElement ? field.value.trim() : '';
  }

  // Shows the checked segment of each radio group filled, as the server renders the first one.
  function syncSegments(form) {
    for (const input of form.querySelectorAll('.seg-control input[type="radio"]')) {
      const item = input.closest('.seg-item');
      if (item !== null) {
        item.classList.toggle('is-on', input.checked);
      }
    }
  }

  // Moves a bookmark, or runs a jj create form. A create runs at once, with no sheet, and returns to the view it came from.
  function bindJjCreateForm(form, build, view) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const repoId = form.getAttribute('data-repo');
      const descriptor = build(form);
      if (descriptor === null) {
        showNotice('Fill in the fields first.', { failed: true });
        return;
      }
      try {
        await operation(repoId, descriptor);
        keepNotice({ text: titleOf(descriptor), undoable: true });
        window.location.assign(`/repos/${encodeURIComponent(repoId)}/${view}`);
      } catch (error) {
        showNotice(error.message || 'The write failed.', { failed: true });
      }
    });
  }

  // Rebases the change the log inspector names. Rebase always asks first: the sheet lists every change it rewrites.
  function bindRebaseForm(form) {
    syncSegments(form);
    form.addEventListener('change', () => syncSegments(form));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const repoId = form.getAttribute('data-repo');
      const destination = form.elements.destination.value.trim();
      if (destination === '') {
        showNotice('Write a destination first.', { failed: true });
        return;
      }
      const placement = form.elements.placement.value;
      const descriptor = {
        kind: 'jj-rebase',
        expectedOp: operationId(),
        mode: form.elements.mode.value,
        revision: form.getAttribute('data-rev'),
        onto: placement === 'onto' ? destination : null,
        after: placement === 'after' ? destination : null,
        before: placement === 'before' ? destination : null,
      };
      try {
        const outcome = await perform(repoId, descriptor);
        if (outcome === null) {
          return;
        }
        keepNotice({ text: noticeTextFor(descriptor, outcome), undoable: true });
        reloadWindow();
      } catch (error) {
        showNotice(error.message || 'The write failed.', { failed: true });
      }
    });
  }

  function start() {
    const stored = sessionStorage.getItem(NOTICE_KEY);
    if (stored !== null) {
      sessionStorage.removeItem(NOTICE_KEY);
      const notice = JSON.parse(stored);
      showNotice(notice.text, { failed: false, undoable: notice.undoable === true });
    }
    const form = document.getElementById('composer');
    if (form instanceof HTMLFormElement) {
      bindComposer(form);
    }
    const branchForm = document.getElementById('branch-form');
    if (branchForm instanceof HTMLFormElement) {
      bindBranchForm(branchForm);
    }
    const bookmarkForm = document.getElementById('bookmark-form');
    if (bookmarkForm instanceof HTMLFormElement) {
      bindJjCreateForm(
        bookmarkForm,
        (form) => {
          const name = form.elements.name.value.trim();
          if (name === '') {
            return null;
          }
          return {
            kind: 'jj-bookmark-create',
            expectedOp: operationId(),
            name,
            revision: form.elements.revision.value.trim() || '@',
          };
        },
        'refs',
      );
    }
    const workspaceForm = document.getElementById('workspace-form');
    if (workspaceForm instanceof HTMLFormElement) {
      bindJjCreateForm(
        workspaceForm,
        (form) => {
          const path = form.elements.path.value.trim();
          const name = form.elements.name.value.trim();
          if (path === '' || name === '') {
            return null;
          }
          return { kind: 'jj-workspace-add', expectedOp: operationId(), path, name };
        },
        'worktrees',
      );
    }
    const rebase = document.getElementById('rebase-form');
    if (rebase instanceof HTMLFormElement) {
      bindRebaseForm(rebase);
    }
  }

  window.lazyfagWrites = { operation, undo, undoLast, perform, WriteError };
  start();
})();
