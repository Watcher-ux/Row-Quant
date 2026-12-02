/**
 * Web Worker entry: thin wiring over the worker global scope.
 *
 * Loads the bundled dataset once, reports loadComplete / loadError, and
 * answers each RecalcRequest with the pure `handleMessage`. A request that
 * arrives before loading finishes is kept (newest wins) and handled right
 * after loadComplete is posted, so the UI's startup recalc is not lost.
 */
import { loadMarketData } from '../data/loader.js';
import type { MarketData } from '../data/loader.js';
import { handleMessage } from './recalc.js';
import type { RecalcRequest, WorkerInbound, WorkerOutbound } from './protocol.js';

/**
 * The parts of DedicatedWorkerGlobalScope this file uses. Declared locally
 * because the app tsconfig compiles `src` with the DOM lib, where `self` is a
 * Window; adding the WebWorker lib alongside DOM produces conflicting globals.
 */
interface WorkerScope {
  postMessage(message: WorkerOutbound): void;
  onmessage: ((event: MessageEvent<WorkerInbound>) => void) | null;
}

const scope = self as unknown as WorkerScope;

let market: MarketData | null = null;
let pending: RecalcRequest | null = null;

function post(message: WorkerOutbound): void {
  scope.postMessage(message);
}

scope.onmessage = (event: MessageEvent<WorkerInbound>): void => {
  if (market === null) {
    pending = event.data; // keep only the newest; run it once loaded
    return;
  }
  post(handleMessage(market, event.data));
};

loadMarketData(fetch).then(
  (res) => {
    if (!res.ok) {
      post({ kind: 'loadError', reason: res.error.message });
      return;
    }
    market = res.value;
    post({ kind: 'loadComplete', dates: market.dates, tickers: market.tickers });
    if (pending !== null) {
      const request = pending;
      pending = null;
      post(handleMessage(market, request));
    }
  },
  (err: unknown) => {
    // loadMarketData returns failures as values; this covers anything unexpected.
    post({ kind: 'loadError', reason: err instanceof Error ? err.message : String(err) });
  }
);
