/** Pre-escaped markup that the html template inserts verbatim. */
export interface RawHtml {
  readonly markup: string;
}

/** Marks a string as already-safe markup. Only pass strings escaped by construction. */
export function raw(markup: string): RawHtml {
  return { markup };
}

/** Escapes text for use in HTML element content and quoted attributes. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined || value === false) {
    return '';
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return escapeHtml(String(value));
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderValue(item)).join('');
  }
  if (typeof value === 'object' && 'markup' in value && typeof value.markup === 'string') {
    return value.markup;
  }
  throw new Error(`Unsupported html interpolation of type ${typeof value}`);
}

/** Tagged template that escapes every interpolation unless it is RawHtml. */
export function html(strings: TemplateStringsArray, ...values: readonly unknown[]): RawHtml {
  let markup = '';
  for (let index = 0; index < strings.length; index += 1) {
    markup += strings[index] ?? '';
    if (index < values.length) {
      markup += renderValue(values[index]);
    }
  }
  return { markup };
}
