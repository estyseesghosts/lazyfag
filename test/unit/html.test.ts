/** HTML template escaping. */
import { describe, expect, test } from 'bun:test';
import { html, raw } from '../../src/web/html.ts';

describe('html', () => {
  test('escapes interpolated text', () => {
    const markup = html`<p>${'<script>alert(1)</script>'}</p>`.markup;
    expect(markup).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });

  test('escapes quotes in attributes', () => {
    expect(html`<a title="${'a"b'}"></a>`.markup).toBe('<a title="a&quot;b"></a>');
  });

  test('passes raw markup through', () => {
    expect(html`<div>${raw('<b>bold</b>')}</div>`.markup).toBe('<div><b>bold</b></div>');
  });

  test('joins arrays and skips nullish values', () => {
    expect(html`${[html`<i>a</i>`, html`<i>b</i>`]}${null}${undefined}`.markup).toBe(
      '<i>a</i><i>b</i>',
    );
  });

  test('renders numbers', () => {
    expect(html`<span>${42}</span>`.markup).toBe('<span>42</span>');
  });

  test('rejects unsupported values', () => {
    const unsupported = { nope: true } as unknown;
    expect(() => html`${unsupported}`).toThrow('Unsupported html interpolation');
  });
});
