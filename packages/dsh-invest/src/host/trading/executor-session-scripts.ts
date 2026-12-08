// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话内 Pine 脚本：事件折叠、摘要与从策略种子。
 *
 * 脚本以 `script/written` / `script/removed` 事件存进会话日志（`event` 表），
 * 日志仍是唯一权威；这里只做读侧的 fold 与写侧的摘要，不碰 sqlite。
 *
 * @module dsh-invest/host/trading/executor-session-scripts
 */

import { createHash } from 'node:crypto';
import type { PendingExecutorEvent } from 'dsh-invest-executor';
import type { SessionScriptMeta } from 'dsh-invest-executor';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { IndicatorBar } from '../../shared/indicator/engine.ts';
import { canonicalTimeframe } from '../../shared/market/time.ts';

/** 单段脚本上限；与策略的 signal.pine 对齐。 */
export const SESSION_SCRIPT_MAX_CHARS = 20_000;
/** 一条会话最多几段脚本。 */
export const SESSION_SCRIPT_MAX_COUNT = 32;
/** 脚本 id 形状；agent 可写友好 slug，省略时宿主铸造 scr_xxx。 */
export const SESSION_SCRIPT_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
/** 缺省周期与 plot，与策略的 signal.json 一致；契约写法。 */
export const DEFAULT_SESSION_SCRIPT_TIMEFRAME = '1m';
export const DEFAULT_SESSION_SCRIPT_PLOT = 'signal';

/** 折出来的一段脚本；`body` 只在这里存在，列表动作只回元数据。 */
export interface SessionScript extends SessionScriptMeta {
  readonly body: string;
}

/** 从策略复制进新会话的种子。 */
export interface SeedSessionScript {
  readonly scriptId: string;
  readonly title?: string;
  readonly body: string;
  readonly timeframe: string;
  readonly plot: string;
  readonly strategyId: string;
}

/** 脚本内容的稳定性摘要；同一 body/config 得到同一值。 */
export function scriptDigest(body: string, timeframe: string, plot: string): string {
  return createHash('sha256').update(`${body}\u0000${timeframe}\u0000${plot}`).digest('hex').slice(0, 16);
}

/** 元数据；`chars` 从 body 算，不单独存。 */
export function scriptMetaOf(script: SessionScript): SessionScriptMeta {
  return {
    scriptId: script.scriptId,
    ...(script.title === undefined ? {} : { title: script.title }),
    revision: script.revision,
    digest: script.digest,
    timeframe: script.timeframe,
    plot: script.plot,
    chars: script.body.length,
    origin: script.origin,
    ...(script.strategyId === undefined ? {} : { strategyId: script.strategyId }),
    ...(script.indicatorId === undefined ? {} : { indicatorId: script.indicatorId }),
    updatedAt: script.updatedAt,
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null
    ? value as Record<string, unknown>
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function positiveCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/**
 * 折脚本状态：每个 scriptId 取最新一次 written，removed 删掉。
 * @param events - 会话事件。
 * @returns scriptId → 脚本。
 */
export function foldScripts(events: readonly ExecutorEvent[]): Map<string, SessionScript> {
  const scripts = new Map<string, SessionScript>();
  for (const event of events) {
    const data = record(event.data);
    if (data === undefined) continue;
    if (event.type === 'script/removed') {
      const scriptId = text(data['scriptId']);
      if (scriptId !== undefined) scripts.delete(scriptId);
      continue;
    }
    if (event.type !== 'script/written') continue;
    const scriptId = text(data['scriptId']);
    const body = text(data['body']);
    const rawTimeframe = text(data['timeframe']);
    const timeframe = rawTimeframe === undefined ? undefined : canonicalTimeframe(rawTimeframe) ?? rawTimeframe;
    const plot = text(data['plot']);
    const digest = text(data['digest']);
    const revision = positiveCount(data['revision']);
    const origin = data['origin'];
    if (scriptId === undefined || body === undefined || timeframe === undefined
      || plot === undefined || digest === undefined || revision === undefined
      || (origin !== 'agent' && origin !== 'human' && origin !== 'strategy')) continue;
    const title = text(data['title']);
    const strategyId = text(data['strategyId']);
    const indicatorId = text(data['indicatorId']);
    scripts.set(scriptId, {
      scriptId,
      ...(title === undefined ? {} : { title }),
      revision,
      digest,
      timeframe,
      plot,
      chars: body.length,
      origin,
      ...(strategyId === undefined ? {} : { strategyId }),
      ...(indicatorId === undefined ? {} : { indicatorId }),
      updatedAt: event.at,
      body,
    });
  }
  return scripts;
}

/** 从策略种子造 `script/written`；调用方负责先校验长度与周期。 */
export function seedScriptEvent(seed: SeedSessionScript): PendingExecutorEvent {
  if (!SESSION_SCRIPT_ID_PATTERN.test(seed.scriptId)) throw new Error(`bad-script-id:${seed.scriptId}`);
  if (seed.body.trim() === '' || seed.body.length > SESSION_SCRIPT_MAX_CHARS) {
    throw new Error(`bad-script-body:${String(seed.body.length)}`);
  }
  const timeframe = canonicalTimeframe(seed.timeframe);
  if (timeframe === undefined) throw new Error(`bad-timeframe:${seed.timeframe}`);
  if (seed.plot === '' || seed.plot.length > 64) throw new Error(`bad-plot:${seed.plot}`);
  return {
    v: 2,
    type: 'script/written',
    data: {
      scriptId: seed.scriptId,
      revision: 1,
      ...(seed.title === undefined || seed.title === '' ? {} : { title: seed.title.slice(0, 120) }),
      body: seed.body,
      timeframe,
      plot: seed.plot,
      digest: scriptDigest(seed.body, timeframe, seed.plot),
      chars: seed.body.length,
      origin: 'strategy',
      strategyId: seed.strategyId,
    },
  };
}

/**
 * 写脚本时的静态校验；周期/plot 的默认值由调用方先合并。
 * @param input - 已合并的字段。
 * @returns 错误说明；合法时 undefined。
 */
export function checkScriptInput(input: {
  readonly scriptId: string;
  readonly body: string;
  readonly title?: string;
  readonly timeframe: string;
  readonly plot: string;
}): string | undefined {
  if (!SESSION_SCRIPT_ID_PATTERN.test(input.scriptId)) return `bad-args: scriptId ${input.scriptId}`;
  if (input.body.trim() === '') return 'bad-args: script is empty';
  if (input.body.includes('\u0000')) return 'bad-args: body contains NUL';
  if (input.body.length > SESSION_SCRIPT_MAX_CHARS) {
    return `script-too-long: ${String(input.body.length)} > ${String(SESSION_SCRIPT_MAX_CHARS)}`;
  }
  if (input.title !== undefined && (input.title === '' || input.title.length > 120)) return 'bad-args: title';
  if (input.timeframe === '') return 'bad-timeframe: empty';
  if (input.plot === '' || input.plot.length > 64) return 'bad-plot';
  return undefined;
}

/** 引擎可用时给写入口做一次编译校验的合成 bars；只要求能编译，不要求有信号。 */
export function scriptValidationBars(now = Date.now()): readonly IndicatorBar[] {
  return Array.from({ length: 5 }, (_, index) => ({
    time: now - (4 - index) * 60_000,
    open: 100 + index,
    high: 101 + index,
    low: 99 + index,
    close: 100 + index,
    volume: 1,
  }));
}
