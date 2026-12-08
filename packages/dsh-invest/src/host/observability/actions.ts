/**
 * 关键用户动作的 HTTP 白名单。
 *
 * 只埋「用户做了什么」里**有产品含义的写操作**:建图 / 改名 / 删图 / 切图 / 存自选 /
 * 存设置 / 跑回测 / 建策略。两类刻意不埋,因为量会撑爆日志而信息量不成比例:
 *
 *  · GET / HEAD(读接口按轮询与页面刷新发生);
 *  · 图表文档的自动保存(POST `/charts/:slug`)、下单(`POST /trading/orders`)——
 *    前者跟着每一次编辑落盘,后者在交易流水(`session.log` / `events.jsonl`)里已有权威记录。
 *
 * 白名单是**唯一**的判断点:新增端点不会自动获得埋点,想埋就改这里。
 * @module dsh-invest/host/observability/actions
 */

import type { TelemetryFields } from '../../shared/observability.ts';

/** 事件名。消费方(provider)按它决定怎么转成 span。 */
export const ACTION_EVENT = 'user.action';

/**
 * 取请求里的 `traceparent`。
 *
 * 只作为事件字段带走,由 provider 决定要不要拿它当父上下文;核心不解析、不建 span。
 * @param headers - 请求头。
 * @returns 头值;没有就 undefined。
 */
export function traceparentOf(headers: Record<string, string | string[] | undefined> | undefined): string | undefined {
  if (headers === undefined) return undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'traceparent') continue;
    const raw = Array.isArray(value) ? value[0] : value;
    return typeof raw === 'string' && raw !== '' ? raw : undefined;
  }
  return undefined;
}


/** 动作上报出口。 */
export type ActionEmitter = (name: string, fields: TelemetryFields) => void;

/** 请求的最小切面(不引 index 的类型,免得循环)。 */
export interface ActionRequestLike {
  method?: string;
  url?: string;
  /** 入站头;浏览器半会给本插件路由带 `traceparent`。 */
  headers?: Record<string, string | string[] | undefined>;
}

/** 响应的最小切面。 */
export interface ActionResponseLike {
  statusCode?: number;
}

/** 方法 + 路径 → 动作名;不在白名单里返回 undefined。 */
export function actionOf(method: string, route: string): string | undefined {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return undefined;
  if (route === '/charts' && verb === 'POST') return 'chart.create';
  if (route === '/charts/active' && verb === 'PUT') return 'chart.switch';
  if (route.startsWith('/charts/') && route !== '/charts/explore') {
    if (verb === 'PATCH') return 'chart.rename';
    if (verb === 'DELETE') return 'chart.delete';
    if (verb === 'PUT') return 'chart.replace';
    // POST 是图表文档的自动保存:跟着每次编辑发生,刻意不埋。
    return undefined;
  }
  if (route === '/watchlist' && (verb === 'PUT' || verb === 'POST')) return 'watchlist.save';
  if (route === '/settings' && verb === 'PUT') return 'settings.save';
  if (route === '/onboarding' && verb === 'PUT') return 'onboarding.save';
  if (route.startsWith('/actions/') && verb === 'POST') return 'action.http';
  if (route === '/trading/backtest/run' && verb === 'POST') return 'trading.backtest';
  if (route === '/trading/sessions' && verb === 'POST') return 'trading.session';
  if (route.startsWith('/trading/sessions/') && verb === 'POST') {
    // `/sessions/:id/start|pause|stop|resume|kill-switch`:用户在页面上怎么处置一个 Executor Session。
    const tail = route.slice('/trading/sessions/'.length);
    const slash = tail.indexOf('/');
    if (slash <= 0) return undefined;
    const verbOfExecutorSession = tail.slice(slash + 1);
    if (verbOfExecutorSession === 'kill-switch') return 'trading.kill-switch';
    if (verbOfExecutorSession === 'start' || verbOfExecutorSession === 'pause' || verbOfExecutorSession === 'stop' || verbOfExecutorSession === 'resume') {
      return `trading.session.${verbOfExecutorSession}`;
    }
  }
  if (route === '/trading/strategies' && verb === 'POST') return 'trading.strategy.create';
  if (route === '/trading/accounts' && verb === 'POST') return 'trading.account.create';
  return undefined;
}

/**
 * 路由归一:去掉路由前缀与 query。
 *
 * 与 `createInvestHandler` 的归一化同一口径(宿主可能给全路径,也可能给相对路径)。
 * @param url - 请求 URL。
 * @param prefix - 本插件的路由前缀。
 * @returns 以 `/` 开头的相对路径。
 */
export function routeOfAction(url: string | undefined, prefix: string): string {
  const raw = url ?? '/';
  const withoutQuery = raw.split('?')[0] ?? '/';
  const relative = withoutQuery.startsWith(prefix) ? withoutQuery.slice(prefix.length) : withoutQuery;
  return relative === '' ? '/' : relative;
}

/** 一个 thenable。 */
function isPromise(value: unknown): value is Promise<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

/** 跟踪选项。 */
export interface TrackActionsOptions {
  /** 本插件的路由前缀。 */
  readonly prefix: string;
  /** 事件出口。 */
  readonly emit: ActionEmitter;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
}

/**
 * 包一层:只对白名单里的方法+路径发一条 `user.action`。
 *
 * 状态码在处理器返回后读 —— 处理器自己写响应,这里不改变它的任何行为。
 * @param handler - 原处理器。
 * @param options - 前缀、出口与时钟。
 * @returns 包好的处理器。
 */
export function trackHttpActions<Req extends ActionRequestLike, Res extends ActionResponseLike>(
  handler: (req: Req, res: Res) => void | Promise<void>,
  options: TrackActionsOptions,
): (req: Req, res: Res) => void | Promise<void> {
  const now = options.now ?? Date.now;
  return (req, res) => {
    const action = actionOf((req.method ?? 'GET').toUpperCase(), routeOfAction(req.url, options.prefix));
    if (action === undefined) return handler(req, res);
    const started = now();
    const traceparent = traceparentOf(req.headers);
    const finish = (): void => {
      const status = typeof res.statusCode === 'number' ? res.statusCode : 0;
      options.emit(ACTION_EVENT, {
        action,
        ok: status >= 200 && status < 400,
        status,
        ms: now() - started,
        ...(traceparent === undefined ? {} : { traceparent }),
      });
    };
    const result = handler(req, res);
    if (isPromise(result)) return result.finally(finish);
    finish();
    return result;
  };
}
