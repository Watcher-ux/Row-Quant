/**
 * Command menu on the bottom line (Requirements 7.1, 7.4, 7.11).
 *
 * In the root stage it shows the reducer's prompt message (the `B C S L T ?`
 * list, or the unknown-key message that re-lists the valid keys) followed by
 * each command's key and label. In the `/C` confirm stage it shows the Y/N
 * prompt. Renders nothing when the menu is closed. Presentational only: the
 * App owns all keyboard handling through the reducer.
 */

import type { ReactNode } from 'react';
import { MENU_COMMANDS } from './functions.js';
import type { MenuState } from './reducer.js';

export interface CommandMenuProps {
  /** `UiState.menu`; null when the menu is closed. */
  menu: MenuState | null;
  /** `UiState.message`: the menu prompt, unknown-key message, or clear prompt. */
  message: string;
}

export function CommandMenu({ menu, message }: CommandMenuProps): ReactNode {
  if (menu === null) return null;

  if (menu.stage === 'confirmClear') {
    return (
      <div className="command-menu command-menu-confirm" role="alertdialog" aria-label="Confirm clear">
        <span className="command-menu-prompt">{message}</span>
        <span className="command-menu-cursor" aria-hidden="true">
          {'\u00a0'}
        </span>
      </div>
    );
  }

  return (
    <div className="command-menu command-menu-root" role="menu" aria-label="Command menu">
      <span className="command-menu-prompt">{message}</span>
      <span className="command-menu-items">
        {MENU_COMMANDS.map((c) => (
          <span key={c.key} className="command-menu-item" role="menuitem" title={c.description}>
            <span className="command-menu-key">{c.key}</span>
            <span className="command-menu-label">{c.label}</span>
          </span>
        ))}
      </span>
    </div>
  );
}
