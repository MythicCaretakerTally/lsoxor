// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorView } from 'dsh-invest-executor-api';
import { fallbackTranslate, type Translate } from './i18n.ts';

/** 品种词的字典 key；未知品种原样显示。 */
export const KIND_KEY: Readonly<Record<string, string>> = {
  perp: 'executor.kind.perp',
  spot: 'executor.kind.spot',
  hk: 'executor.kind.hk',
  ashare: 'executor.kind.ashare',
  stock: 'executor.kind.stock',
  etf: 'executor.kind.etf',
  fx: 'executor.kind.fx',
  prediction: 'executor.kind.prediction',
};

export function kindLabel(t: Translate, kind: string): string {
  const key = KIND_KEY[kind];
  return key === undefined ? kind : t(key);
}

function capitalized(value: string): string {
  return typeof value !== 'string' || value === '' ? '' : value[0]!.toUpperCase() + value.slice(1);
}

/** 执行器名字：只用 pluginId 的展示形态，不掺账户/模式。 */
export function executorName(pluginId: string): string {
  return capitalized(pluginId);
}

export function executorLabel(t: Translate, executor: Pick<ExecutorView, 'pluginId' | 'kind'>): string;
export function executorLabel(executor: Pick<ExecutorView, 'pluginId' | 'kind'>): string;
export function executorLabel(
  tOrExecutor: Translate | Pick<ExecutorView, 'pluginId' | 'kind'>,
  executorMaybe?: Pick<ExecutorView, 'pluginId' | 'kind'>,
): string {
  const t = executorMaybe === undefined ? fallbackTranslate : tOrExecutor as Translate;
  const executor = executorMaybe ?? tOrExecutor as Pick<ExecutorView, 'pluginId' | 'kind'>;
  return `${executorName(executor.pluginId)} ${kindLabel(t, executor.kind)}`;
}

/** 会话状态 → 字典 key。 */
const SESSION_STATUS_KEY: Readonly<Record<string, string>> = {
  created: 'executor.status.created',
  running: 'executor.status.running',
  paused: 'executor.status.paused',
  stopped: 'executor.status.stopped',
  interrupted: 'executor.status.interrupted',
  failed: 'executor.status.failed',
};

export function sessionStatusLabel(t: Translate, status: string): string {
  const key = SESSION_STATUS_KEY[status];
  return key === undefined ? status : t(key);
}

/** 执行模式 → 字典 key。 */
const MODE_KEY: Readonly<Record<string, string>> = {
  paper: 'executor.mode.paper',
  live: 'executor.mode.live',
  testnet: 'executor.mode.testnet',
  backtest: 'executor.mode.backtest',
};

export function modeLabel(t: Translate, mode: string | undefined): string;
export function modeLabel(mode: string | undefined): string;
export function modeLabel(tOrMode: Translate | string | undefined, modeMaybe?: string): string {
  const t = modeMaybe === undefined ? fallbackTranslate : tOrMode as Translate;
  const mode = modeMaybe ?? tOrMode as string | undefined;
  if (mode === undefined) return t('executor.dash');
  const key = MODE_KEY[mode];
  return key === undefined ? mode : t(key);
}

/** 订单状态 → 字典 key；未知状态落到「状态更新」。 */
const ORDER_STATUS_KEY: Readonly<Record<string, string>> = {
  new: 'executor.order.new',
  intent: 'executor.order.intent',
  submitted: 'executor.order.submitted',
  ack: 'executor.order.ack',
  partial: 'executor.order.partial',
  filled: 'executor.order.filled',
  canceled: 'executor.order.canceled',
  cancelled: 'executor.order.cancelled',
  rejected: 'executor.order.rejected',
  expired: 'executor.order.expired',
  unknown: 'executor.order.unknown',
  adopted: 'executor.order.adopted',
};

export function orderStatusLabel(t: Translate, status: string): string;
export function orderStatusLabel(status: string): string;
export function orderStatusLabel(tOrStatus: Translate | string, statusMaybe?: string): string {
  const t = statusMaybe === undefined ? fallbackTranslate : tOrStatus as Translate;
  const status = statusMaybe ?? tOrStatus as string;
  const key = ORDER_STATUS_KEY[status];
  return key === undefined ? t('executor.order.other') : t(key);
}

/** 成交来源 → 字典 key；未知来源落到「来源未知」。 */
const FILL_SOURCE_KEY: Readonly<Record<string, string>> = {
  session: 'executor.fillSource.session',
  external: 'executor.fillSource.external',
  reconciled: 'executor.fillSource.reconciled',
};

export function fillSourceLabel(t: Translate, source: string): string;
export function fillSourceLabel(source: string): string;
export function fillSourceLabel(tOrSource: Translate | string, sourceMaybe?: string): string {
  const t = sourceMaybe === undefined ? fallbackTranslate : tOrSource as Translate;
  const source = sourceMaybe ?? tOrSource as string;
  const key = FILL_SOURCE_KEY[source];
  return key === undefined ? t('executor.fillSource.unknown') : t(key);
}

/** 时钟状态 → 字典 key。 */
const CLOCK_STATUS_KEY: Readonly<Record<string, string>> = {
  idle: 'executor.clock.idle',
  running: 'executor.clock.running',
  stopped: 'executor.clock.stopped',
};

export function clockSummary(t: Translate, clock: {
  readonly status: string;
  readonly coalescedCount: number;
  readonly barCount: number;
}): string {
  const key = CLOCK_STATUS_KEY[clock.status];
  return t('executor.clock.summary', {
    status: key === undefined ? t('executor.clock.unknown') : t(key),
    coalesced: clock.coalescedCount,
    bars: clock.barCount,
  });
}
