/**
 * Workbench root: owns the UI state, the engine worker, and the effect runner
 * (Requirements 4.1, 4.2, 4.11, 4.13, 7.6–7.9, 9.2, 10.2, 11.1, 11.2).
 *
 * - State: `uiReducer` (pure) returns `{ state, effects }`. The wrapper reducer
 *   below appends each effect to a queue with a sequence id; a `useEffect`
 *   runs queued effects whose id is above `lastRunRef`, so every effect runs
 *   exactly once even when React StrictMode double-invokes reducers and
 *   effects. No side effect happens inside a reducer.
 * - Worker: created once per mount and terminated on unmount. The UI talks to
 *   the engine only through `protocol.ts` messages. If StrictMode remounts and
 *   a new worker is created, the latest RecalcRequest is re-sent to it (the
 *   request id is unchanged, so the reducer still accepts the answer).
 * - Keyboard: one `keydown` listener on the focused `.rq-workbench` root,
 *   routed by `routeKeyDown`, plus a `document`-level `paste` listener that
 *   dispatches `insertText`. Live IME composition and `Process`-only virtual
 *   keyboards are not supported (no hidden input).
 */
import { useEffect, useReducer, useRef, type KeyboardEvent, type ReactElement } from 'react';
import type { RecalcRequest, WorkerInbound, WorkerOutbound } from '../engine/protocol.js';
import { BacktestPanel } from './BacktestPanel.js';
import { CommandMenu } from './CommandMenu.js';
import { EditLine } from './EditLine.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { Grid } from './Grid.js';
import { HelpView } from './HelpView.js';
import { initialSheet } from './model.js';
import { createInitialState, routeKeyDown, uiReducer } from './reducer.js';
import type { Effect, UiAction, UiState } from './reducer.js';
import { StatusLine } from './StatusLine.js';
import { loadCrtPref, loadSheet, saveCrtPref, saveSheet } from './storage.js';
import './workbench.css';
import './crt.css';

/** CRT_Effect state when no preference is stored: on, for the Kiroween look (/T turns it off). */
export const DEFAULT_CRT_ENABLED = true;

interface QueuedEffect {
  id: number;
  effect: Effect;
}

interface AppState {
  ui: UiState;
  /** Effects not yet acknowledged by the runner, in emission order. */
  queue: QueuedEffect[];
  /** Id for the next queued effect (ids start at 1). */
  nextEffectId: number;
}

type AppAction = UiAction | { type: 'effectsRan'; upTo: number };

function enqueue(queue: QueuedEffect[], nextId: number, effects: Effect[]) {
  if (effects.length === 0) return { queue, nextEffectId: nextId };
  const added = effects.map((effect, i) => ({ id: nextId + i, effect }));
  return { queue: [...queue, ...added], nextEffectId: nextId + effects.length };
}

function appReducer(state: AppState, action: AppAction): AppState {
  if (action.type === 'effectsRan') {
    const queue = state.queue.filter((q) => q.id > action.upTo);
    return queue.length === state.queue.length ? state : { ...state, queue };
  }
  const out = uiReducer(state.ui, action);
  return { ui: out.state, ...enqueue(state.queue, state.nextEffectId, out.effects) };
}

/**
 * Startup state: Saved_Sheet or Demo_Sheet, stored CRT preference, and the
 * initial `recalc` effect. Storage read failures fall back to the demo sheet /
 * default CRT and are shown in the Status_Line via a `storageError` action.
 */
function initAppState(): AppState {
  const errors: string[] = [];

  const savedSheet = loadSheet();
  if (!savedSheet.ok) errors.push(savedSheet.error);
  const start = initialSheet(savedSheet.ok ? savedSheet.value : null);

  const crtPref = loadCrtPref();
  if (!crtPref.ok) errors.push(crtPref.error);
  const crtEnabled = crtPref.ok && crtPref.value !== null ? crtPref.value : DEFAULT_CRT_ENABLED;

  const initial = createInitialState({ sheet: start.sheet, message: start.message, crtEnabled });
  let ui = initial.state;
  const effects = [...initial.effects];
  if (errors.length > 0) {
    const shown = uiReducer(ui, { type: 'storageError', message: [...errors, start.message].join('; ') });
    ui = shown.state;
    effects.push(...shown.effects);
  }
  return { ui, ...enqueue([], 1, effects) };
}

/**
 * True when the reducer acts on a routed `key` in `ui`, so the browser default
 * must be suppressed. While help is open only Escape is consumed, so arrows
 * and other keys keep scrolling the help body.
 */
function reducerConsumes(ui: UiState, key: string): boolean {
  if (ui.helpOpen) return key === 'Escape';
  return true;
}

function workerErrorReason(event: Event): string {
  if (event instanceof ErrorEvent && event.message !== '') {
    const where = event.filename !== '' ? ` (${event.filename}:${event.lineno})` : '';
    return `Worker error: ${event.message}${where}`;
  }
  return 'Worker error: the engine worker failed to start';
}

export function App(): ReactElement {
  const [{ ui, queue }, dispatch] = useReducer(appReducer, undefined, initAppState);
  const rootRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<Worker | null>(null);
  /** Latest RecalcRequest posted, re-sent to a freshly created worker. */
  const lastRecalcRef = useRef<RecalcRequest | null>(null);
  /** Highest queued-effect id already executed. */
  const lastRunRef = useRef(0);

  // Worker lifecycle. Declared before the effect runner so the worker exists
  // when the initial `recalc` effect runs.
  useEffect(() => {
    const worker = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    worker.addEventListener('message', (event: MessageEvent<WorkerOutbound>) => {
      const msg = event.data;
      switch (msg.kind) {
        case 'loadComplete':
          dispatch({ type: 'loadComplete', dates: msg.dates, tickers: msg.tickers });
          return;
        case 'loadError':
          dispatch({ type: 'loadError', reason: msg.reason });
          return;
        case 'recalcResult':
          dispatch({ type: 'responseReceived', response: msg });
          return;
        default: {
          const unknownKind: never = msg;
          const reason = `Worker sent an unknown message: ${JSON.stringify(unknownKind)}`;
          console.error(reason);
          dispatch({ type: 'loadError', reason });
        }
      }
    });
    worker.addEventListener('error', (event: Event) => {
      const reason = workerErrorReason(event);
      console.error(reason, event);
      dispatch({ type: 'loadError', reason });
    });
    worker.addEventListener('messageerror', (event: MessageEvent) => {
      const reason = 'Worker error: a worker message could not be deserialized';
      console.error(reason, event);
      dispatch({ type: 'loadError', reason });
    });

    const pending = lastRecalcRef.current;
    if (pending !== null) worker.postMessage(pending satisfies WorkerInbound);

    return () => {
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
  }, []);

  // Effect runner: execute each queued effect once, then acknowledge.
  useEffect(() => {
    let ranUpTo = lastRunRef.current;
    for (const { id, effect } of queue) {
      if (id <= ranUpTo) continue;
      ranUpTo = id;
      lastRunRef.current = id;
      switch (effect.type) {
        case 'recalc': {
          const request: RecalcRequest = {
            kind: 'recalc',
            requestId: effect.requestId,
            cells: effect.cells,
          };
          lastRecalcRef.current = request;
          // With no worker (between StrictMode unmount and remount) the next
          // worker picks the request up from lastRecalcRef.
          workerRef.current?.postMessage(request satisfies WorkerInbound);
          break;
        }
        case 'save': {
          const res = saveSheet(effect.sheet);
          dispatch(
            res.ok
              ? { type: 'saveResult', ok: true, message: '' }
              : { type: 'saveResult', ok: false, message: res.error },
          );
          break;
        }
        case 'load': {
          const res = loadSheet();
          dispatch(
            res.ok
              ? { type: 'sheetLoaded', sheet: res.value }
              : { type: 'storageError', message: res.error },
          );
          break;
        }
        case 'persistCrt': {
          const res = saveCrtPref(effect.enabled);
          if (!res.ok) dispatch({ type: 'storageError', message: res.error });
          break;
        }
      }
    }
    if (queue.length > 0) dispatch({ type: 'effectsRan', upTo: ranUpTo });
  }, [queue]);

  // Keyboard focus lives on the root: on mount, and again after help closes
  // (HelpView takes focus while open and its element is then removed).
  useEffect(() => {
    if (!ui.helpOpen) rootRef.current?.focus();
  }, [ui.helpOpen]);

  // Paste (6.8): a focused non-editable <div> does not reliably receive
  // `paste`, so listen on the document. Only while focus is on the Workbench
  // (or nowhere, i.e. on body); the reducer decides by mode, so the listener
  // needs no UI state and `dispatch` is stable.
  useEffect(() => {
    function onPaste(event: ClipboardEvent): void {
      const active = document.activeElement;
      const root = rootRef.current;
      const focused = active === null || active === document.body || (root !== null && root.contains(active));
      if (!focused) return;
      const text = event.clipboardData?.getData('text/plain');
      if (text === undefined || text === '') return;
      event.preventDefault();
      dispatch({ type: 'insertText', text });
    }
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  /**
   * Keydown (6.8, 6.12, 6.13) via `routeKeyDown`. Ignored input (Ctrl/Cmd/Alt
   * combos such as Ctrl+V, `Process`, `Unidentified`, `Dead`, composing,
   * Shift, Tab, ...) is neither prevented nor dispatched. Live IME composition
   * is a known limitation (see `routeKeyDown`).
   */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const route = routeKeyDown({
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      altGraph: event.getModifierState('AltGraph'),
      isComposing: event.nativeEvent.isComposing,
    });
    switch (route.kind) {
      case 'ignore':
        return;
      case 'key':
        if (reducerConsumes(ui, route.key)) event.preventDefault();
        dispatch({ type: 'key', key: route.key });
        return;
      case 'text':
        if (!ui.helpOpen) event.preventDefault();
        dispatch({ type: 'insertText', text: route.text });
        return;
    }
  }

  /**
   * Click on a Grid data cell (5.9–5.12). The reducer ignores it outside READY
   * or while help is open. Focus goes back to the root so arrow keys and typing
   * keep working; while help is open the HelpView keeps focus for scrolling.
   */
  function onSelect(address: string): void {
    dispatch({ type: 'select', address });
    if (!ui.helpOpen) rootRef.current?.focus();
  }

  const cell = ui.sheet[ui.cursor];
  const result = ui.results[ui.cursor];
  const className = 'rq-workbench' + (ui.crtEnabled ? ' crt' : '');

  return (
    <div ref={rootRef} className={className} tabIndex={0} onKeyDown={onKeyDown}>
      <div className="rq-workbench__status">
        <ErrorBoundary resetKey={ui.cursor}>
          <StatusLine
            cursor={ui.cursor}
            formula={cell?.formula ?? ''}
            note={cell?.note ?? ''}
            mode={ui.mode}
            recalcInFlight={ui.recalcInFlight}
            message={ui.message}
            result={result}
          />
        </ErrorBoundary>
      </div>
      <div className="rq-workbench__main">
        <div className="rq-workbench__grid">
          <ErrorBoundary resetKey={ui.cursor}>
            <Grid
              sheet={ui.sheet}
              results={ui.results}
              cursor={ui.cursor}
              viewport={ui.viewport}
              onSelect={onSelect}
            />
          </ErrorBoundary>
        </div>
        <div className="rq-workbench__panel">
          <ErrorBoundary resetKey={ui.cursor}>
            <BacktestPanel
              result={result}
              address={ui.cursor}
              dates={ui.dates.length > 0 ? ui.dates : undefined}
              loading={!ui.firstResultReceived && ui.loadFailure === null}
            />
          </ErrorBoundary>
        </div>
      </div>
      <div className="rq-workbench__bottom">
        <ErrorBoundary resetKey={ui.mode}>
          {ui.mode === 'MENU' ? (
            <CommandMenu menu={ui.menu} message={ui.message} />
          ) : (
            <EditLine mode={ui.mode} editText={ui.editText} />
          )}
        </ErrorBoundary>
      </div>
      {ui.helpOpen && (
        <ErrorBoundary>
          <HelpView />
        </ErrorBoundary>
      )}
    </div>
  );
}

export default App;
