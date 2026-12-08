// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Session-owned semantic scroll position, independent of row heights. */

export interface ChatScrollPosition {
  readonly anchorKey?: string;
  readonly anchorOffset?: number;
  readonly scrollTop?: number;
  readonly following: boolean;
  readonly at: number;
}

const positions = new Map<string, ChatScrollPosition>();

export function saveChatScrollPosition(executorSessionId: string, position: ChatScrollPosition): void {
  positions.set(executorSessionId, position);
}

export function readChatScrollPosition(executorSessionId: string): ChatScrollPosition | undefined {
  return positions.get(executorSessionId);
}

export function clearChatScrollPosition(executorSessionId: string): void {
  positions.delete(executorSessionId);
}
