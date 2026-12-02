/**
 * React error boundary for the Workbench's leaf panels (Requirement 9.2).
 *
 * A render error inside the wrapped panel is replaced by a VisiCalc-style
 * message in place of the panel, so the rest of the Workbench (the Grid in
 * particular) stays usable. The error is always logged; nothing is swallowed.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { errorText } from './format.js';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /**
   * When this value changes, a caught error is cleared and the children are
   * rendered again (e.g. pass the cursor cell so moving off a bad cell
   * recovers the Backtest_Panel).
   */
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  message: string | null;
  resetKey: string | number | undefined;
}

/** Message text for any thrown value; non-Error throws are stringified. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message === '' ? error.name : error.message;
  return String(error);
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { message: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { message: messageOf(error) };
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    if (props.resetKey !== state.resetKey) {
      return { message: null, resetKey: props.resetKey };
    }
    return null;
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('Row-Quant panel render error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="error-boundary" role="alert">
        <span className="error-boundary-label">ERR</span>{' '}
        <span className="error-boundary-message">{errorText(this.state.message)}</span>
      </div>
    );
  }
}
