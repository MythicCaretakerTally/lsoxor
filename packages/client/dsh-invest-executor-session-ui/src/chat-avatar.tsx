// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ReactElement } from 'react';
import type { ChatRow } from './chat-row-model.ts';

const ICON: Readonly<Record<ChatRow['kind'], ReactElement | null>> = {
  executor: <><path d="m4 7 4 4-4 4" /><path d="M11 16h7" /></>,
  agent: <><path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5Z" /><path d="M19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7Z" /></>,
  approval: <><path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6Z" /><path d="m9 12 2 2 4-4" /></>,
  reconcile: <><path d="M12 3v18" /><path d="M5 7h14" /><path d="m7 7-3 7h6L7 7Z" /><path d="m17 7-3 7h6l-3-7Z" /></>,
  venue: <><path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M8 7h4M8 11h4M8 15h4M3 21h18" /></>,
  session: <><path d="M12 3v9" /><path d="M6.6 6.6a8 8 0 1 0 10.8 0" /></>,
  user: <><path d="M20 21a8 8 0 0 0-16 0" /><circle cx="12" cy="7" r="4" /></>,
  system: null,
  turn: null,
};

export function ChatAvatar({ role }: { readonly role: ChatRow['kind'] }): ReactElement | null {
  const icon = ICON[role];
  if (icon === null) return null;
  return (
    <span className="dsh-invest-executor-session-chat-avatar" data-chat-avatar data-role={role} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
    </span>
  );
}
