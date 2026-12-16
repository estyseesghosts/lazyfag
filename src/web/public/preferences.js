// Preferences script. Posts the Appearance choice to the server, which stores it
// in a cookie, then applies it to this page at once. Served from
// /assets/preferences.js under the page's CSP: no inline script.
(() => {
  const meta = document.querySelector('meta[name="csrf-token"]');
  const token = meta ? meta.getAttribute('content') : '';
  const form = document.querySelector('form[data-preferences]');
  if (form === null) {
    return;
  }

  function markChosen(value) {
    for (const label of form.querySelectorAll('.seg-item')) {
      const input = label.querySelector('input');
      label.classList.toggle('is-on', input !== null && input.value === value);
    }
  }

  form.addEventListener('change', async (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.name !== 'appearance') {
      return;
    }
    const response = await fetch('/api/preferences/appearance', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
      body: JSON.stringify({ appearance: input.value }),
    });
    if (response.ok) {
      document.documentElement.setAttribute('data-appearance', input.value);
      markChosen(input.value);
    }
  });
})();
