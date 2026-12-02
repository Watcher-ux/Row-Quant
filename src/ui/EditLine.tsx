/**
 * Edit_Line: the bottom line of the Workbench (Requirements 6.1, 6.2).
 *
 * In ENTRY it shows the entry buffer followed by a block cursor; in any other
 * mode the line stays empty so the layout does not jump. Presentational only:
 * the App owns all keyboard handling through the reducer.
 */

import type { ReactNode } from 'react';
import type { Mode } from './model.js';

export interface EditLineProps {
  mode: Mode;
  /** Entry buffer (`UiState.editText`). */
  editText: string;
}

export function EditLine({ mode, editText }: EditLineProps): ReactNode {
  if (mode !== 'ENTRY') {
    return <div className="edit-line edit-line-idle" aria-hidden="true" />;
  }
  return (
    <div className="edit-line edit-line-active" role="textbox" aria-label="Formula entry" aria-readonly="true">
      <span className="edit-line-text">{editText}</span>
      <span className="edit-line-cursor" aria-hidden="true">
        {'\u00a0'}
      </span>
    </div>
  );
}
