/**
 * `/?` help overlay (Requirement 7.10).
 *
 * Lists every Function_Reference entry (signature, description, example), the
 * data fields, the element-wise operators, and the `/` menu commands. The App
 * renders it while `UiState.helpOpen` is true; Escape is handled by the
 * reducer, not here. The body scrolls; it takes focus on mount so the browser
 * can scroll it with the keyboard if the App lets those keys through.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import {
  DATA_FIELD_REFERENCE,
  FUNCTION_REFERENCE,
  MENU_COMMANDS,
  OPERATOR_REFERENCE,
} from './functions.js';

export function HelpView(): ReactNode {
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bodyRef.current?.focus();
  }, []);

  return (
    <div className="help-view" role="dialog" aria-modal="true" aria-labelledby="help-view-title">
      <div className="help-view-header">
        <h2 id="help-view-title" className="help-view-title">
          ROW-QUANT HELP
        </h2>
        <span className="help-view-hint">Esc to close</span>
      </div>
      <div className="help-view-body" ref={bodyRef} tabIndex={0}>
        <section className="help-view-section">
          <h3 className="help-view-heading">Functions</h3>
          <dl className="help-view-list">
            {FUNCTION_REFERENCE.map((f) => (
              <div key={f.name} className="help-view-entry">
                <dt className="help-view-signature">{f.signature}</dt>
                <dd className="help-view-description">{f.description}</dd>
                <dd className="help-view-example">
                  <span className="help-view-example-label">e.g.</span> <code>{f.example}</code>
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="help-view-section">
          <h3 className="help-view-heading">Data fields</h3>
          <dl className="help-view-list">
            {DATA_FIELD_REFERENCE.map((d) => (
              <div key={d.name} className="help-view-entry">
                <dt className="help-view-signature">{d.name}</dt>
                <dd className="help-view-description">{d.description}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="help-view-section">
          <h3 className="help-view-heading">Operators</h3>
          <dl className="help-view-list">
            {OPERATOR_REFERENCE.map((o) => (
              <div key={o.syntax} className="help-view-entry">
                <dt className="help-view-signature">{o.syntax}</dt>
                <dd className="help-view-description">{o.description}</dd>
                <dd className="help-view-example">
                  <span className="help-view-example-label">e.g.</span> <code>{o.example}</code>
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="help-view-section">
          <h3 className="help-view-heading">Commands (press / then a key)</h3>
          <dl className="help-view-list">
            {MENU_COMMANDS.map((c) => (
              <div key={c.key} className="help-view-entry">
                <dt className="help-view-signature">
                  /{c.key} {c.label}
                </dt>
                <dd className="help-view-description">{c.description}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <div className="help-view-footer">
        <span className="help-view-hint">Esc to close</span>
      </div>
    </div>
  );
}
