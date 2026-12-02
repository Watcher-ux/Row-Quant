/**
 * Worker message protocol shared by the UI and the engine worker.
 *
 * Types only: no runtime code and no imports, so both `src/ui/` and
 * `src/engine/` can import it without breaking the "engine never imports
 * from ui" boundary.
 */

/** A non-empty sheet cell sent to the worker. */
export interface CellInput {
  cell: string;
  formula: string;
}

/** UI -> worker: recalculate the given cells. */
export interface RecalcRequest {
  kind: 'recalc';
  requestId: number;
  cells: CellInput[];
}

/** Outcome for one requested cell. */
export type CellResult =
  | {
      ok: true;
      sharpe: number;
      annualReturn: number;
      turnover: number;
      maxDrawdown: number;
      pnl: number[];
    }
  | { ok: false; error: string };

/** Worker -> UI: results for a RecalcRequest, echoing its requestId. */
export interface RecalcResponse {
  kind: 'recalcResult';
  requestId: number;
  /** One entry per requested cell. */
  results: Record<string, CellResult>;
}

/** Worker -> UI: dataset loaded. `dates` and `tickers` are sent once, here. */
export interface LoadComplete {
  kind: 'loadComplete';
  dates: string[];
  tickers: string[];
}

/** Worker -> UI: dataset failed to load. */
export interface LoadError {
  kind: 'loadError';
  reason: string;
}

export type WorkerOutbound = RecalcResponse | LoadComplete | LoadError;
export type WorkerInbound = RecalcRequest;
