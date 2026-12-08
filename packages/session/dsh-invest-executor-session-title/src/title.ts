// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';

export const DEFAULT_TITLE_STRATEGY = '执行会话';
export const MAX_TITLE_LENGTH = 80;

export class TitleError extends Error {
  readonly code: 'missing-executors' | 'invalid-title';

  constructor(code: 'missing-executors' | 'invalid-title', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'TitleError';
    this.code = code;
  }
}

/** 从 header 组合推导确定性标题；不读 clock，不修改 header。 */
export function deriveExecutorSessionTitle(
  header: ExecutorSessionHeader,
  options: { strategyName?: string } = {},
): string {
  const executors = header.accounts;
  if (executors.length === 0) throw new TitleError('missing-executors', 'header has no executors');
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const executor of executors) {
    const label = `${executor.pluginId}/${executor.kind}`;
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  const hasPaper = executors.some((executor) => executor.mode === 'paper');
  const hasLive = executors.some((executor) => executor.mode === 'live');
  const mode = hasPaper && hasLive ? 'mixed' : hasLive ? 'live' : 'paper';
  const suffix = ` · ${labels.join(' + ')} · ${mode}`;
  if (suffix.length >= MAX_TITLE_LENGTH) return suffix.slice(3);
  const strategy = typeof options.strategyName === 'string' && options.strategyName !== ''
    ? options.strategyName
    : DEFAULT_TITLE_STRATEGY;
  const budget = MAX_TITLE_LENGTH - suffix.length;
  const prefix = strategy.length > budget ? `${strategy.slice(0, budget - 1)}…` : strategy;
  return `${prefix}${suffix}`;
}

export interface TitleState {
  readonly title: string;
}

export type PendingTitleEvent = Omit<ExecutorEvent, 'seq' | 'at'>;

function titleData(event: ExecutorEvent): TitleState {
  const data = event.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new TitleError('invalid-title', 'title/title data must be an object');
  }
  const title = (data as Record<string, unknown>)['title'];
  if (typeof title !== 'string' || title === '') {
    throw new TitleError('invalid-title', 'title/title title must be a non-empty string');
  }
  return { title };
}

export function titleReducer(state: TitleState, event: ExecutorEvent): TitleState;
export function titleReducer(state: TitleState | undefined, event: ExecutorEvent): TitleState | undefined;
export function titleReducer(state: TitleState | undefined, event: ExecutorEvent): TitleState | undefined {
  if (event.type !== 'title/title') return state;
  return titleData(event);
}

/** 只在标题变化时生成 pending 事件；seq/at 由 session writer 补。 */
export function titleEventIfChanged(
  previous: TitleState | undefined,
  nextTitle: string,
): PendingTitleEvent | undefined {
  if (previous?.title === nextTitle) return undefined;
  return { v: 2, type: 'title/title', data: { title: nextTitle } };
}

/** 只读最新 title 事件；空日志返回 undefined。 */
export function latestTitle(events: readonly ExecutorEvent[]): TitleState | undefined {
  let state: TitleState | undefined;
  for (const event of events) state = titleReducer(state, event);
  return state;
}

/** 标题只在内容变化时追加；后写的就是当前标题。 */
export function planTitleWrite(
  header: ExecutorSessionHeader,
  options: { strategyName?: string } | undefined,
  events: readonly ExecutorEvent[],
): PendingTitleEvent | undefined {
  const current = latestTitle(events);
  const derived = deriveExecutorSessionTitle(header, options);
  if (current?.title === derived) return undefined;
  return { v: 2, type: 'title/title', data: { title: derived } };
}

/** 唯一写入 seam：计划事件一次，否则返回最新文本。 */
export async function appendSessionTitle(options: {
  header: ExecutorSessionHeader;
  events: readonly ExecutorEvent[];
  append: (event: PendingTitleEvent) => Promise<void>;
  strategyName?: string;
}): Promise<string | undefined> {
  const planned = planTitleWrite(
    options.header,
    options.strategyName === undefined ? undefined : { strategyName: options.strategyName },
    options.events,
  );
  if (planned !== undefined) {
    await options.append(planned);
    return (planned.data as { title: string }).title;
  }
  return latestTitle(options.events)?.title;
}
