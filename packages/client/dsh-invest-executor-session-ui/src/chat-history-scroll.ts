/** Pure DOM helpers for history prefetch distance and semantic scroll anchoring. */

/** Prefetch when the control is within two viewport heights. */
export const HISTORY_PREFETCH_SCREENS = 2;
/** Reading sample interval used before automatic history requests. */
export const HISTORY_SAMPLE_MS = 500;

export interface ChatAnchor {
  readonly key: string;
  /** Distance from the scrollport's top to the anchored element. */
  readonly offset: number;
}

/** @returns whether the history edge is close enough to prefetch. */
export function shouldPrefetchHistory(distance: number, viewport: number): boolean {
  return distance <= viewport * HISTORY_PREFETCH_SCREENS;
}

/**
 * Capture the first visible row/group anchor below the history control.
 * The anchor is semantic: its key survives a prepend even when heights change.
 */
export function captureChatAnchor(scroller: HTMLElement): ChatAnchor | null {
  const bounds = scroller.getBoundingClientRect();
  const candidates = [...scroller.querySelectorAll<HTMLElement>('[data-chat-anchor-key]')];
  if (candidates.length === 0) return null;
  const found = candidates.find((element) => {
    const rect = element.getBoundingClientRect();
    return rect.bottom > bounds.top && rect.top < bounds.bottom;
  }) ?? candidates[0]!;
  // A group header stays put while older members enter its body; anchoring the
  // member would move when the group's local disclosure or inner scroll resets.
  const group = found.closest<HTMLElement>('[data-chat-anchor-key^="fold:"]');
  const visible = group ?? found;
  return { key: visible.dataset['chatAnchorKey'] ?? '', offset: visible.getBoundingClientRect().top - bounds.top };
}

/**
 * Restore a captured anchor by moving the scrollport so the same element sits
 * at the same offset. Missing anchors leave the scroll position untouched.
 */
export function restoreChatAnchor(scroller: HTMLElement, anchor: ChatAnchor): boolean {
  const target = [...scroller.querySelectorAll<HTMLElement>('[data-chat-anchor-key]')]
    .find((element) => element.dataset['chatAnchorKey'] === anchor.key);
  if (target === undefined) return false;
  const bounds = scroller.getBoundingClientRect();
  scroller.scrollTop += target.getBoundingClientRect().top - bounds.top - anchor.offset;
  return true;
}
