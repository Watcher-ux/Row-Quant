import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../src/engine/protocol.js';
import { BacktestPanel, LOADING_MESSAGE, type BacktestPanelProps } from '../../src/ui/BacktestPanel.js';
import { SPOOKY_PREFIX, metricLines } from '../../src/ui/format.js';

const EMPTY_LINE = 'No backtest: cell is empty or not yet calculated.';

const okResult: Extract<CellResult, { ok: true }> = {
  ok: true,
  sharpe: 1.25,
  annualReturn: 0.1,
  turnover: 0.5,
  maxDrawdown: -0.2,
  pnl: [0.01, -0.02, 0.03],
};

const base: BacktestPanelProps = {
  result: undefined,
  address: 'B2',
  dates: ['2020-01-02', '2020-01-03', '2020-01-06', '2020-01-07'],
  loading: false,
};

function render(props: Partial<BacktestPanelProps>): string {
  return renderToStaticMarkup(<BacktestPanel {...base} {...props} />);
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

describe('BacktestPanel', () => {
  it('LOADING_MESSAGE is the exact Loading_Message with U+00D7 and U+2026', () => {
    expect(LOADING_MESSAGE).toBe('Loading 10 years \u00d7 100 stocks\u2026');
  });

  it('loading with no result shows the Loading_Message in a status region instead of the empty line (8.6)', () => {
    const html = render({ loading: true });
    expect(text(html)).toBe(`B2 BACKTEST${LOADING_MESSAGE}`);
    expect(html).toContain('role="status"');
    expect(html).toContain('rq-backtest__empty--loading');
    expect(html).not.toContain(EMPTY_LINE);
  });

  it('not loading with no result shows the empty-cell line, no metrics, no chart (8.4, 8.7)', () => {
    const html = render({});
    expect(text(html)).toBe(`B2 BACKTEST${EMPTY_LINE}`);
    expect(html).toContain('rq-backtest--empty');
    expect(html).not.toContain(LOADING_MESSAGE);
    expect(html).not.toContain('<dl');
    expect(html).not.toContain('<svg');
  });

  it('ok result shows metrics, the PnL polyline, and date labels; loading does not override it (8.1, 8.2)', () => {
    for (const loading of [false, true]) {
      const html = render({ result: okResult, loading });
      const visible = text(html);
      for (const m of metricLines(okResult)) {
        expect(visible).toContain(m.label);
        expect(visible).toContain(m.value);
      }
      expect(html).toMatch(/<polyline class="rq-backtest__line" points="[^"]+"/);
      expect(visible).toContain('2020-01-03');
      expect(visible).toContain('2020-01-07');
      expect(html).not.toContain(LOADING_MESSAGE);
      expect(html).not.toContain(EMPTY_LINE);
    }
  });

  it('error result shows the spooky prefix and engine message (8.3)', () => {
    const html = render({ result: { ok: false, error: 'Unknown function FOO' }, loading: true });
    expect(text(html)).toContain(SPOOKY_PREFIX + 'Unknown function FOO');
    expect(html).toContain('rq-backtest--err');
    expect(html).not.toContain(LOADING_MESSAGE);
    expect(html).not.toContain('<polyline');
  });
});
