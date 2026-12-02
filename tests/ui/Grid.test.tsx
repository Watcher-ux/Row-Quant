import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Grid } from '../../src/ui/Grid.js';
import { DEFAULT_VIEWPORT } from '../../src/ui/model.js';

/**
 * Static render checks for click-to-select (5.9, 5.12). Event handlers are not
 * serialised by `renderToStaticMarkup`, so these tests check the markup the
 * click handler is attached to: one `<td data-addr>` per visible data cell and
 * no address on the corner, column, or row headers.
 */
function render(): string {
  return renderToStaticMarkup(
    <Grid
      sheet={{}}
      results={{}}
      cursor="B2"
      viewport={{ ...DEFAULT_VIEWPORT, col0: 2, row0: 5 }}
      onSelect={() => undefined}
    />,
  );
}

describe('Grid click targets', () => {
  it('gives every visible data cell its address, in viewport order', () => {
    const html = render();
    const addrs = Array.from(html.matchAll(/<td[^>]*data-addr="([^"]+)"/g), (m) => m[1]);
    expect(addrs).toHaveLength(DEFAULT_VIEWPORT.cols * DEFAULT_VIEWPORT.rows);
    expect(addrs[0]).toBe('C6');
    expect(addrs[addrs.length - 1]).toBe('J25');
    expect(Array.from(html.matchAll(/<td\b/g))).toHaveLength(addrs.length);
  });

  it('puts no address on headers', () => {
    const html = render();
    const headers = Array.from(html.matchAll(/<th\b[^>]*>/g), (m) => m[0]);
    expect(headers.length).toBe(1 + DEFAULT_VIEWPORT.cols + DEFAULT_VIEWPORT.rows);
    for (const th of headers) expect(th).not.toContain('data-addr');
  });
});
