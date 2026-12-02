import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../src/engine/protocol.js';
import { SPOOKY_PREFIX, statusText } from '../../src/ui/format.js';
import { StatusLine, type StatusLineProps } from '../../src/ui/StatusLine.js';

const base: StatusLineProps = {
  cursor: 'B3',
  formula: 'XRANK(CHANGE(close, 5))',
  note: '',
  mode: 'READY',
  recalcInFlight: false,
  message: '',
  result: undefined,
};

function render(props: Partial<StatusLineProps>): string {
  return renderToStaticMarkup(<StatusLine {...base} {...props} />);
}

/** Strip tags and decode the entities React escapes, giving the visible text. */
function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

const errResult: CellResult = { ok: false, error: 'Unknown function FOO' };

describe('StatusLine', () => {
  it('shows address, mode, and formula (5.7)', () => {
    expect(text(render({}))).toBe('B3 (READY) XRANK(CHANGE(close, 5))');
  });

  it('shows WAIT while a recalc is in flight (5.8)', () => {
    const html = render({ recalcInFlight: true });
    expect(text(html)).toBe('B3 (WAIT) XRANK(CHANGE(close, 5))');
    expect(html).toContain('status-line--wait');
  });

  it('shows the note and message, with the message in a polite live region', () => {
    const html = render({ note: 'momentum', message: 'Sheet saved' });
    expect(text(html)).toBe('B3 (READY) XRANK(CHANGE(close, 5)) | momentum | Sheet saved');
    expect(html).toMatch(/<span class="status-line-message" aria-live="polite"> \| Sheet saved<\/span>/);
  });

  it('shows the spooky prefix and engine error for an ok:false cell (9.1)', () => {
    const html = render({ result: errResult });
    expect(text(html)).toContain(SPOOKY_PREFIX + 'Unknown function FOO');
    expect(html).toContain('status-line--error');
  });

  it('renders exactly the statusText output', () => {
    const props: StatusLineProps = { ...base, note: 'n', message: 'Data load failed: 404', result: errResult };
    expect(text(renderToStaticMarkup(<StatusLine {...props} />))).toBe(
      statusText({ ...props, mode: 'READY' }),
    );
  });
});
