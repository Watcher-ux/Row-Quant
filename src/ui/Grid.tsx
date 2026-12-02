/**
 * Grid: presentational VisiCalc-style table of the visible viewport
 * (Requirements 5.1, 5.2, 5.3, 5.5, 5.6).
 *
 * Purely a function of its props. Keyboard handling lives in App via the
 * reducer; the viewport is already scrolled to keep the cursor visible.
 * Clicking a data cell reports its address through `onSelect` (5.9–5.12).
 */
import type { ReactElement } from 'react';
import type { CellResult } from '../engine/protocol.js';
import { cellSummary } from './format.js';
import {
  COLUMN_COUNT,
  ROW_COUNT,
  columnLetter,
  formatAddress,
  type Sheet,
  type Viewport,
} from './model.js';

export interface GridProps {
  sheet: Sheet;
  results: Record<string, CellResult>;
  cursor: string;
  viewport: Viewport;
  /**
   * Called with the Cell_Address when a data cell is clicked (5.9). Headers
   * have no handler (5.12). The reducer validates the address and the mode.
   */
  onSelect?: (address: string) => void;
}

/** Zero-based indices `start .. start+count-1`, clipped to `[0, limit)`. */
function indexRange(start: number, count: number, limit: number): number[] {
  const out: number[] = [];
  const end = Math.min(start + count, limit);
  for (let i = Math.max(0, start); i < end; i++) out.push(i);
  return out;
}

export function Grid({ sheet, results, cursor, viewport, onSelect }: GridProps): ReactElement {
  const cols = indexRange(viewport.col0, viewport.cols, COLUMN_COUNT);
  const rows = indexRange(viewport.row0, viewport.rows, ROW_COUNT);

  return (
    <table
      className="rq-grid"
      role="grid"
      aria-label="Spreadsheet"
      aria-colcount={COLUMN_COUNT + 1}
      aria-rowcount={ROW_COUNT + 1}
    >
      <thead>
        <tr aria-rowindex={1}>
          <th className="rq-grid__corner" scope="col" aria-colindex={1}>
            <span className="rq-visually-hidden">Row</span>
          </th>
          {cols.map((col) => (
            <th
              key={col}
              className="rq-grid__colhead"
              scope="col"
              aria-colindex={col + 2}
            >
              {columnLetter(col)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row} aria-rowindex={row + 2}>
            <th className="rq-grid__rowhead" scope="row" aria-colindex={1}>
              {row + 1}
            </th>
            {cols.map((col) => {
              const addr = formatAddress({ col, row });
              const result = results[addr];
              const isCursor = addr === cursor;
              const isError = result !== undefined && !result.ok;
              const formula = sheet[addr]?.formula;
              const summary = cellSummary(result);
              let className = 'rq-grid__cell';
              if (isError) className += ' rq-grid__cell--err';
              if (isCursor) className += ' rq-grid__cell--cursor';
              return (
                <td
                  key={col}
                  className={className}
                  role="gridcell"
                  aria-colindex={col + 2}
                  aria-selected={isCursor}
                  aria-label={summary === '' ? addr : `${addr} ${summary}`}
                  title={formula}
                  data-addr={addr}
                  onClick={onSelect === undefined ? undefined : () => onSelect(addr)}
                >
                  {summary}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default Grid;
