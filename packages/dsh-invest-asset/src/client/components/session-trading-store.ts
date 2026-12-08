// free signals: https://194-242-56-10.sslip.io/m/gh
/** 会话面板交易区的选中态：分区正文是数据主，标题下拉读它的投影。 */

export interface TradingSessionChoice {
  readonly id: string;
  readonly label: string;
  readonly live?: boolean;
}

export interface TradingSessionProjection {
  readonly choices: readonly TradingSessionChoice[];
  readonly selectedId?: string;
}

const projections = new Map<string, TradingSessionProjection>();
const projectionListeners = new Set<() => void>();
const selections = new Map<string, string>();
const selectionListeners = new Set<() => void>();

function sameChoices(left: readonly TradingSessionChoice[], right: readonly TradingSessionChoice[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index]?.id !== right[index]?.id || left[index]?.label !== right[index]?.label) return false;
  }
  return true;
}

function notify(listeners: Set<() => void>): void {
  for (const listener of listeners) listener();
}

export function projectTradingSession(sessionId: string, projection: TradingSessionProjection): void {
  const current = projections.get(sessionId);
  if (current !== undefined
    && current.selectedId === projection.selectedId
    && sameChoices(current.choices, projection.choices)) return;
  projections.set(sessionId, projection);
  notify(projectionListeners);
}

export function clearTradingProjection(sessionId: string): void {
  if (!projections.delete(sessionId)) return;
  notify(projectionListeners);
}

export function tradingProjectionOf(sessionId: string | undefined): TradingSessionProjection | undefined {
  return sessionId === undefined ? undefined : projections.get(sessionId);
}

export function subscribeTradingProjection(listener: () => void): () => void {
  projectionListeners.add(listener);
  return () => { projectionListeners.delete(listener); };
}

export function selectTradingSession(sessionId: string, choiceId: string): void {
  if (selections.get(sessionId) === choiceId) return;
  selections.set(sessionId, choiceId);
  notify(selectionListeners);
}

export function tradingSelectionOf(sessionId: string | undefined): string | undefined {
  return sessionId === undefined ? undefined : selections.get(sessionId);
}

export function subscribeTradingSelection(listener: () => void): () => void {
  selectionListeners.add(listener);
  return () => { selectionListeners.delete(listener); };
}
