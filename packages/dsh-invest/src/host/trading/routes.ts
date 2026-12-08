// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 交易 HTTP 面：人类页面用的账户/Strategy/Executor Session/订单入口。
 *
 * 只接受 loopback（路由器最前面已经判过一次），不接受凭据值，不返回 journal
 * 全量。动作名保持与 host 动作一致，UI 与 agent 看到的是同一套运行时。
 *
 * @module dsh-invest/host/trading/routes
 */
import { kindOfExecutor } from './execution-kind.ts';

import { normalizeRiskLimits, parseAccount, parseAllocation, parseExecutionInput, parseStrategy, type Allocation, type TradingAccount } from '../../shared/trading/index.ts';
import { RECONCILE_POLICIES } from './reconcile-policy.ts';
import type { TradingRuntime } from './runtime.ts';
import { LOCALE_HEADER } from '../../shared/session.ts';
import { setApprovalLocale } from './approval-locale.ts';
import { probeEgressIp } from './egress.ts';
import { createEgressFetch, type EgressFetch, type EgressResponse } from '../feed/egress.ts';
import { parseProxyUrl } from '../feed/proxy.ts';
import type { ProxySettings } from '../../shared/settings.ts';
import { ExchangeError, type ExchangeService } from './exchanges.ts';
import type { LakeRouteDeps } from '../lake/routes.ts';
import { seriesKeyOf } from '../lake/paths.ts';
import type { PluginSourceInfo } from '../../shared/sources.ts';
import type { ExecutorSessionSummaryView } from 'dsh-invest-executor-api';

/** 请求最小面。 */
interface TradingRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers?: Record<string, string | string[] | undefined>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应最小面。 */
interface TradingResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 读 body 的结果。 */
type Body = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string };

const MAX_BODY = 1024 * 1024;

function isJsonRequest(req: TradingRequest): boolean {
  const raw = req.headers?.['content-type'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value.trim() === '') return true;
  return /^application\/json(?:\s*;|$)/iu.test(value.trim());
}

/** 取调用方会话。 */
function credentialsOf(raw: Record<string, unknown>): Record<string, string> | undefined {
  const value = raw['credentials'];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** 写 JSON。 */
function send(res: TradingResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body, null, 2));
}

/** 读 JSON body。 */
function readJson(req: TradingRequest): Promise<Body> {
  const on = typeof req.on === 'function' ? req.on.bind(req) : undefined;
  if (on === undefined) return Promise.resolve({ ok: false, message: 'request body is unreadable' });
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let done = false;
    const finish = (body: Body): void => {
      if (done) return;
      done = true;
      resolve(body);
    };
    on('data', (chunk) => {
      const bytes = chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk));
      size += bytes.byteLength;
      if (size > MAX_BODY) {
        finish({ ok: false, message: 'payload too large' });
        req.destroy?.();
        return;
      }
      chunks.push(bytes);
    });
    on('end', () => {
      const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
      const text = new TextDecoder().decode(merged);
      try {
        finish({ ok: true, value: JSON.parse(text) });
      } catch {
        finish({ ok: false, message: 'body is not valid JSON' });
      }
    });
    on('error', () => finish({ ok: false, message: 'request body failed' }));
  });
}

/** 错误状态码。 */
function statusOf(code: string): number {
  if (code === 'session-not-found' || code === 'account-not-found' || code === 'strategy-not-found' || code === 'unknown-not-found') return 404;
  if (code === 'stale-revision' || code === 'session-active' || code === 'slug-taken' || code === 'session-not-running' || code === 'strategy-unattached'
    || code === 'position-open' || code === 'account-in-use' || code === 'strategy-in-use' || code === 'strategy-has-sessions') return 409;
  if (code === 'approval-rejected' || code === 'approval-unavailable') return 403;
  if (code === 'bad-args' || code === 'body is not valid JSON' || code === 'payload too large'
    || code === 'mode-mismatch'
    || code === 'market-not-allowed-live' || code === 'market-not-supported' || code === 'market-reference-out-of-band'
    || code === 'order-type-not-supported' || code === 'post-only-not-supported' || code === 'post-only-requires-limit'
    || code === 'tif-not-supported') return 400;
  if (code === 'risk-rule-missing') return 409;
  if (code === 'protective-not-found') return 404;
  if (code.startsWith('protective-')) return 400;
  return 500;
}

/** 从错误里取码/句子。 */
function errorOf(error: unknown): { code: string; message: string } {
  if (error instanceof Error) {
    const [code] = error.message.split(':', 1);
    return { code: code ?? 'error', message: error.message };
  }
  return { code: 'error', message: String(error) };
}

/** 路由分发。返回 true 表示已处理。 */
export async function handleTradingRoute(
  req: TradingRequest,
  res: TradingResponse,
  route: string,
  runtime: TradingRuntime,
  options: {
    readonly fetch?: typeof fetch;
    readonly backtestEngines?: import('../backtest/engines.ts').BacktestEngineRegistry;
    /** 交易所 Key 服务;没有时 `/exchanges*` 回 503,而不是假装成功。 */
    readonly exchanges?: ExchangeService;
    /** 数据源投影；`/executors` 用它补 label/source/assetClass。 */
    readonly sources?: readonly PluginSourceInfo[];
    /** 行情湖；`/executors` 用它补 kinds/timeframes/symbols/coverage。 */
    readonly lake?: LakeRouteDeps;
    /**
     * 策略会话摘要；`/state` 用它把每条策略的会话一起下发。
     *
     * 策略列表只读这一个接口：会话归属写在 `strategies.json`，状态与标题在会话
     * header 里，没必要让页面再打一次 `/executor-sessions`。
     */
    readonly sessionSummaries?: () => Promise<readonly ExecutorSessionSummaryView[]>;
    /** 工作区实盘会话：账户由已连接的 live 交易所派生。 */
    readonly liveSession?: (input: { readonly agentSessionId?: string; readonly force?: boolean }) => Promise<
      | { readonly ok: true; readonly reused: boolean; readonly tookOver?: boolean }
      | {
        readonly ok: false;
        readonly code: string;
        /** 中文兜底文案（日志/CLI/旧客户端都读它）。 */
        readonly message: string;
        /** 锁在谁手里；界面按当前语言自己组织句子时用它。 */
        readonly owner?: { readonly host: string; readonly pid: number; readonly local?: boolean };
        readonly reason?: 'no-owner' | 'no-endpoint' | 'remote' | 'release-failed' | 'link-failed';
        readonly detail?: string;
      }
    >;
    readonly liveSessionStatus?: () => Promise<{ readonly running: boolean }>;
  } = {},
): Promise<boolean> {
  if (route !== '/trading' && !route.startsWith('/trading/')) return false;
  /*
   * 客户端每次请求都带语言;Host 侧没有 `ctx.locale`,审批问题面板要按人眼前
   * 这一页的语言出文案。没有这个头时保留上一次;从没收到过就用默认语言。
   */
  const localeHeader = req.headers?.[LOCALE_HEADER];
  setApprovalLocale(Array.isArray(localeHeader) ? localeHeader[0] : localeHeader);
  const method = (req.method ?? 'GET').toUpperCase();
  const path = (route.split('?')[0] ?? route).slice('/trading'.length) || '/';

  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !isJsonRequest(req)) {
    send(res, 415, { code: 'unsupported-media-type', message: '只接受 application/json。' });
    return true;
  }

  try {
    if (path === '/backtest-engines') {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      if (options.backtestEngines === undefined) {
        send(res, 503, { code: 'not-implemented', message: '这个部署没有接回测引擎。' });
        return true;
      }
      send(res, 200, { engines: options.backtestEngines.list() });
      return true;
    }

    if (path === '/backtest/run') {
      if (method !== 'POST') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      if (options.backtestEngines === undefined) {
        send(res, 503, { code: 'not-implemented', message: '这个部署没有接回测引擎。' });
        return true;
      }
      const body = await readJson(req);
      if (!body.ok) {
        send(res, 400, { code: 'bad-args', message: body.message });
        return true;
      }
      const raw = typeof body.value === 'object' && body.value !== null && !Array.isArray(body.value)
        ? body.value as Record<string, unknown>
        : {};
      const sources = Array.isArray(raw['sources']) ? raw['sources'].filter((source): source is string => typeof source === 'string') : [];
      const bars = Array.isArray(raw['bars']) ? raw['bars'] : [];
      const initialCash = typeof raw['initialCash'] === 'number' ? raw['initialCash'] : 0;
      if (sources.length === 0 || bars.length < 2 || initialCash <= 0) {
        send(res, 400, { code: 'bad-args', message: 'sources、bars(至少两根)和 initialCash 都必填。' });
        return true;
      }
      const engine = options.backtestEngines.find(sources);
      if (engine === undefined) {
        send(res, 404, { code: 'engine-not-found', message: '没有引擎覆盖这组数据源。' });
        return true;
      }
      const result = await engine.run({ sources, bars: bars as never, initialCash });
      send(res, 200, { result });
      return true;
    }

    if (path === '/backtest/estimate') {
      if (method !== 'POST') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      if (options.backtestEngines === undefined) {
        send(res, 503, { code: 'not-implemented', message: '这个部署没有接回测引擎。' });
        return true;
      }
      const body = await readJson(req);
      if (!body.ok) {
        send(res, 400, { code: 'bad-args', message: body.message });
        return true;
      }
      const raw = typeof body.value === 'object' && body.value !== null && !Array.isArray(body.value)
        ? body.value as Record<string, unknown>
        : {};
      const sources = Array.isArray(raw['sources']) ? raw['sources'].filter((source): source is string => typeof source === 'string') : [];
      if (sources.length === 0) {
        send(res, 400, { code: 'bad-args', message: 'sources 必填。' });
        return true;
      }
      const engine = options.backtestEngines.find(sources);
      if (engine === undefined) {
        send(res, 404, { code: 'engine-not-found', message: '没有引擎覆盖这组数据源。' });
        return true;
      }
      // 估算与 /backtest/run 走同一个「谁覆盖这组数据源」的答案:两处若各自挑引擎,
      // 界面上看到的费用就可能不是这次回测实际会用的那一套。
      const estimate = await engine.estimate({ sources });
      send(res, 200, { estimate });
      return true;
    }

    if (path === '/exchanges' || path.startsWith('/exchanges/')) {
      if (options.exchanges === undefined) {
        send(res, 503, { code: 'not-implemented', message: '这个部署没有接交易所 Key 服务。' });
        return true;
      }
      if (path === '/exchanges') {
        if (method === 'GET' || method === 'HEAD') {
          const { connections, exchanges } = await options.exchanges.list();
          send(res, 200, { connections, exchanges });
          return true;
        }
        if (method !== 'POST') {
          send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
          return true;
        }
        const body = await readJson(req);
        if (!body.ok) {
          send(res, 400, { code: 'bad-args', message: body.message });
          return true;
        }
        const raw = typeof body.value === 'object' && body.value !== null && !Array.isArray(body.value)
          ? body.value as Record<string, unknown>
          : {};
        if (typeof raw['exchange'] !== 'string' || raw['exchange'].trim() === ''
          || (raw['mode'] !== 'live' && raw['mode'] !== 'testnet')) {
          send(res, 400, { code: 'bad-args', message: 'exchange/mode are required' });
          return true;
        }
        const credentials = typeof raw['credentials'] === 'object' && raw['credentials'] !== null && !Array.isArray(raw['credentials'])
          ? Object.fromEntries(Object.entries(raw['credentials'] as Record<string, unknown>)
            .filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
          : {
            // 旧客户端只发 apiKey/apiSecret;把它折成通用的凭据对象。
            ...(typeof raw['apiKey'] === 'string' ? { apiKey: raw['apiKey'] } : {}),
            ...(typeof raw['apiSecret'] === 'string' ? { apiSecret: raw['apiSecret'] } : {}),
          };
        const proxy = typeof raw['proxy'] === 'object' && raw['proxy'] !== null && !Array.isArray(raw['proxy'])
          ? raw['proxy'] as Record<string, unknown>
          : undefined;
        const proxyMode = proxy?.['mode'];
        const connection = await options.exchanges.create({
          exchange: raw['exchange'].trim(),
          mode: raw['mode'],
          ...(typeof raw['label'] === 'string' ? { label: raw['label'] } : {}),
          credentials,
          ...(proxy === undefined ? {} : {
            proxy: {
              mode: proxyMode === 'none' || proxyMode === 'custom' ? proxyMode : 'global',
              url: typeof proxy['url'] === 'string' ? proxy['url'] : '',
            },
          }),
        });
        const { settings, exchanges } = await options.exchanges.list();
        send(res, 200, { connection, settings, exchanges });
        return true;
      }
      const match = /^\/exchanges\/([^/]+)(\/refresh)?$/.exec(path);
      if (match === null) {
        send(res, 404, { code: 'not-found', message: `没有这条交易所路由:${path}` });
        return true;
      }
      const connectionId = decodeURIComponent(match[1]!);
      if (match[2] === '/refresh') {
        if (method !== 'POST') {
          send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
          return true;
        }
        const connection = await options.exchanges.refresh(connectionId);
        const { settings, exchanges } = await options.exchanges.list();
        send(res, 200, { connection, settings, exchanges });
        return true;
      }
      if (method !== 'DELETE') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const removed = await options.exchanges.remove(connectionId);
      const { settings, exchanges } = await options.exchanges.list();
      send(res, 200, { ...removed, settings, exchanges });
      return true;
    }

    if (path === '/egress-ip') {
      if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      /*
       * 白名单要填的是**这把 Key 真正会用的**出口 IP，而它不仅取决于全局代理：
       * 交易所连接还能选「不使用代理」或专用代理。GET 保持旧语义（全局代理），
       * POST 带上这次选择。探测目标仍然写死（见 egress.ts），入参只影响从哪出去。
       */
      const direct: EgressFetch = options.fetch === undefined
        ? (url, init) => fetch(url, init) as unknown as Promise<EgressResponse>
        : options.fetch as unknown as EgressFetch;
      let proxy: ProxySettings | undefined;
      if (method === 'POST') {
        const body = await readJson(req);
        if (!body.ok) {
          send(res, 400, { code: 'bad-args', message: body.message });
          return true;
        }
        const raw = typeof body.value === 'object' && body.value !== null && !Array.isArray(body.value)
          ? body.value as Record<string, unknown>
          : {};
        const spec = typeof raw['proxy'] === 'object' && raw['proxy'] !== null && !Array.isArray(raw['proxy'])
          ? raw['proxy'] as Record<string, unknown>
          : {};
        const mode = spec['mode'];
        if (mode === 'none') {
          proxy = { enabled: false, url: '' };
        } else if (mode === 'custom') {
          const url = typeof spec['url'] === 'string' ? spec['url'].trim() : '';
          // 地址不可用时不能静默回退直连：那会把一个「直连 IP」当成专用代理的出口报上去。
          if (parseProxyUrl(url) === undefined) {
            send(res, 400, { code: 'bad-args', message: '专用代理地址不可用(只支持 http://)。' });
            return true;
          }
          proxy = { enabled: true, url };
        } else if (mode !== 'global') {
          send(res, 400, { code: 'bad-args', message: 'proxy.mode 必须是 global / none / custom。' });
          return true;
        }
      }
      const found = proxy === undefined
        ? (options.fetch === undefined ? await runtime.egressIp() : await probeEgressIp(direct))
        : await probeEgressIp(createEgressFetch(proxy, { fetchImpl: direct }));
      if (found === undefined) {
        send(res, 502, { code: 'egress-ip-unavailable', message: '无法探测当前出口 IP。' });
        return true;
      }
      send(res, 200, {
        ip: found.ip,
        ...(found.ipv4 === undefined ? {} : { ipv4: found.ipv4 }),
        ...(found.ipv6 === undefined ? {} : { ipv6: found.ipv6 }),
        source: found.source,
        at: Date.now(),
      });
      return true;
    }

    if (path === '/executors') {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      /*
       * 分页 + 过滤 + 一次湖索引。
       *
       * `allSeries()` 是 SQLite 全表（本机 7k 行），以前它在**每个执行器**的 map 里
       * 各调一次、再逐条 parseSeriesId —— 本机 222 个执行器就是 222 次全表扫描，
       * 同步 CPU 会把同轮发出的 /trading/state 堵在后面。这里先按查询过滤出**本页**
       * 的执行器，只对本页建一次索引；不分页时仍返回全量（兼容旧客户端）。
       */
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams;
      const modeFilter = (query.get('mode') ?? '').trim();
      const venueFilter = (query.get('venue') ?? '').trim();
      const marketTypeFilter = (query.get('marketType') ?? '').trim();
      const textFilter = (query.get('q') ?? '').trim().toLowerCase();
      /** 执行器的市场身份；与下面 map 里用的是同一套判据。 */
      const keysOf = (executor: import('./executors.ts').TradingExecutor): {
        readonly venue: string | undefined;
        readonly marketType: string | undefined;
        readonly mode: string | undefined;
      } => {
        return {
          venue: executor.venue,
          marketType: executor.marketType,
          mode: executor.mode,
        };
      };
      const selectable = runtime.executors.list().filter((executor) => executor.selectable !== false);
      const filtered = selectable.filter((executor) => {
        const keys = keysOf(executor);
        if (modeFilter !== '' && keys.mode !== modeFilter) return false;
        if (venueFilter !== '' && keys.venue !== venueFilter) return false;
        if (marketTypeFilter !== '' && keys.marketType !== marketTypeFilter) return false;
        if (textFilter !== '' && !`${executor.id} ${keys.venue ?? ''} ${keys.marketType ?? ''}`.toLowerCase().includes(textFilter)) return false;
        return true;
      });
      const rawLimit = Number(query.get('limit') ?? '0');
      const limit = Number.isSafeInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 0;
      const cursor = (query.get('cursor') ?? '').trim();
      let start = 0;
      if (cursor !== '') {
        const at = filtered.findIndex((executor) => executor.id === cursor);
        // 游标对应的执行器已经不在（插件热更新/移除）：从头开始，客户端按 id 去重。
        start = at < 0 ? 0 : at + 1;
      }
      const page = limit === 0 ? filtered : filtered.slice(start, start + limit);
      const hasNext = start + page.length < filtered.length;
      const nextCursor = hasNext && page.length > 0 ? page[page.length - 1]!.id : undefined;
      interface SeriesBucket {
        readonly kinds: Set<string>;
        readonly timeframes: Set<string>;
        readonly symbols: Set<string>;
        readonly done: Set<string>;
      }
      const seriesByMarket = new Map<string, SeriesBucket>();
      // 与 installations.ts 同一条「已就绪」判据：最近 2 天内有数据。
      const recentFloor = Date.now() - 2 * 24 * 60 * 60 * 1_000;
      if (page.length > 0 && options.lake !== undefined) {
        for (const state of options.lake.cache.allSeries()) {
          const key = seriesKeyOf(state);
          if (key === undefined) continue;
          const bucketKey = `${key.venue}\u0000${key.marketType}`;
          let bucket = seriesByMarket.get(bucketKey);
          if (bucket === undefined) {
            bucket = { kinds: new Set(), timeframes: new Set(), symbols: new Set(), done: new Set() };
            seriesByMarket.set(bucketKey, bucket);
          }
          bucket.kinds.add(key.kind);
          bucket.timeframes.add(key.tf);
          bucket.symbols.add(key.symbol);
          if (state.lastTs >= recentFloor) bucket.done.add(key.symbol);
        }
      }
      const executors = page.map((executor) => {
        const { venue, marketType, mode } = keysOf(executor);
        const source = venue === undefined ? undefined : options.sources?.find((item) => item.venue?.id === venue);
        const bucket = venue === undefined || marketType === undefined
          ? undefined
          : seriesByMarket.get(`${venue}\u0000${marketType}`);
        const dataKinds = bucket === undefined ? [] : [...bucket.kinds];
        const timeframes = bucket === undefined ? [] : [...bucket.timeframes];
        const symbols = bucket?.symbols.size ?? 0;
        const doneSymbols = bucket?.done.size ?? 0;
        return {
          id: executor.id,
          kind: kindOfExecutor({ marketType: executor.marketType ?? executor.market, venue }),
          modes: executor.modes,
          orderTypes: executor.orderTypes ?? ['limit'],
          orderEntryTypes: executor.orderEntryTypes ?? executor.orderTypes ?? ['limit'],
          timeInForces: executor.timeInForces ?? ['GTC'],
          postOnly: executor.postOnly === true,
          ...(executor.market === undefined ? {} : { market: executor.market }),
          ...(executor.timeframe === undefined ? {} : { timeframe: executor.timeframe }),
          ...(executor.settleCurrency === undefined ? {} : { settleCurrency: executor.settleCurrency }),
          ...(executor.accountKind === undefined ? {} : { accountKind: executor.accountKind }),
          ...(executor.supportsLeverage === undefined ? {} : { supportsLeverage: executor.supportsLeverage }),
          ...(executor.maxLeverage === undefined ? {} : { maxLeverage: executor.maxLeverage }),
          ...(executor.supportsShort === undefined ? {} : { supportsShort: executor.supportsShort }),
          ...(executor.fees === undefined ? {} : { fees: executor.fees }),
          ...(executor.lotSize === undefined ? {} : { lotSize: executor.lotSize }),
          ...(executor.settlementDays === undefined ? {} : { settlementDays: executor.settlementDays }),
          ...(executor.description === undefined ? {} : { description: executor.description }),
          ...(venue === undefined || venue === '' ? {} : { venue }),
          ...(marketType === undefined || marketType === '' ? {} : { marketType }),
          ...(mode === undefined ? {} : { mode }),
          ...(executor.credentialFields === undefined ? {} : { credentialFields: executor.credentialFields }),
          ...(source?.label === undefined ? {} : { label: source.label }),
          ...(source?.plugin === undefined ? {} : { source: source.plugin }),
          ...(source?.assetClass === undefined ? {} : { assetClass: source.assetClass }),
          ...(dataKinds.length === 0 ? {} : { dataKinds }),
          ...(timeframes.length === 0 ? {} : { timeframes }),
          ...(symbols === 0 ? {} : { symbols }),
          ...(symbols === 0 ? {} : { coveragePct: Math.round((doneSymbols / symbols) * 100) }),
        };
      });
      send(res, 200, {
        executors,
        hasNext,
        ...(nextCursor === undefined ? {} : { nextCursor }),
      });
      return true;
    }

    if (path === '/' || path === '/state') {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const [accounts, strategies] = await Promise.all([runtime.accounts.read(), runtime.strategies.read()]);
      /*
       * `venue` 由执行器注册表派生：`accounts.json` 只存 `executorId`，而执行器可能
       * 已经被卸载 —— 那就没有 venue，界面退到 `label`，不拿 id 的段去猜。
       */
      const withVenue = (account: TradingAccount): TradingAccount => {
        if (account.venue !== undefined) return account;
        const venue = runtime.executors.get(account.executorId)?.venue;
        return venue === undefined || venue === '' ? account : { ...account, venue };
      };
      const visibleAccounts = { ...accounts, items: accounts.items.filter((account) => account.mode !== 'paper').map(withVenue) };
      /*
       * 策略页的会话行随策略状态一起下发。读失败不折成空列表：那会让「有会话」
       * 静默变成「没有会话」，页面无从区分。让整次读取失败，页面给可重试说明。
       */
      const sessionSummaries = options.sessionSummaries === undefined
        ? undefined
        : (await options.sessionSummaries()).filter((row) => row.strategyId !== undefined
          && strategies.items.some((strategy) => strategy.id === row.strategyId));
      send(res, 200, {
        accounts: visibleAccounts,
        strategies,
        executorSessions: [],
        ...(sessionSummaries === undefined ? {} : { sessionSummaries }),
      });
      return true;
    }

    if (path === '/live-session' && (method === 'GET' || method === 'HEAD')) {
      if (options.liveSessionStatus === undefined) {
        send(res, 503, { code: 'not-implemented', message: '这个部署没有实盘执行会话。' });
        return true;
      }
      send(res, 200, await options.liveSessionStatus());
      return true;
    }

    if (path === '/live-session' && method === 'POST') {
      if (options.liveSession === undefined) {
        send(res, 503, { code: 'not-implemented', message: '这个部署没有实盘执行会话。' });
        return true;
      }
      const body = await readJson(req);
      if (!body.ok) {
        send(res, 400, { code: 'bad-args', message: body.message });
        return true;
      }
      const raw = typeof body.value === 'object' && body.value !== null ? body.value as Record<string, unknown> : {};
      const result = await options.liveSession({
        ...(typeof raw['agentSessionId'] === 'string' && raw['agentSessionId'] !== ''
          ? { agentSessionId: raw['agentSessionId'] }
          : {}),
        // 只有显式 true 才强制；字符串 "true" 之类的宽松解析会误伤正常点击。
        ...(raw['force'] === true ? { force: true } : {}),
      });
      if (!result.ok) {
        send(res, 409, {
          code: result.code,
          message: result.message,
          ...(result.owner === undefined ? {} : { owner: result.owner }),
          ...(result.reason === undefined ? {} : { reason: result.reason }),
          ...(result.detail === undefined ? {} : { detail: result.detail }),
        });
        return true;
      }
      send(res, 200, result);
      return true;
    }

    if (path === '/portfolios') {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。组合是只读视图。` });
        return true;
      }
      const { portfolios, failures } = await runtime.portfolioViews();
      send(res, 200, { portfolios, failures });
      return true;
    }

    if ((path === '/accounts' || path === '/strategies') && method !== 'POST') {
      send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
      return true;
    }

    if (path === '/accounts' && method === 'POST') {
      const body = await readJson(req);
      if (!body.ok) {
        send(res, 400, { code: 'bad-args', message: body.message });
        return true;
      }
      const raw = typeof body.value === 'object' && body.value !== null ? body.value as Record<string, unknown> : {};
      const parsed = parseAccount(raw);
      if (!parsed.ok) {
        send(res, 400, { code: 'bad-args', message: parsed.message });
        return true;
      }
      if (parsed.value.mode === 'paper' || parsed.value.executorId.startsWith('paper:')) {
        send(res, 400, { code: 'paper-account-removed', message: 'paper 账户属于每一个执行会话，不再单独创建。' });
        return true;
      }
      const result = await runtime.createAccount(parsed.value, typeof raw.baseRevision === 'number' ? raw.baseRevision : 0, credentialsOf(raw));
      send(res, 200, result);
      return true;
    }

    if (path === '/strategies' && method === 'POST') {
      const body = await readJson(req);
      if (!body.ok) {
        send(res, 400, { code: 'bad-args', message: body.message });
        return true;
      }
      const raw = typeof body.value === 'object' && body.value !== null ? body.value as Record<string, unknown> : {};
      const parsed = parseStrategy(raw);
      if (!parsed.ok) {
        send(res, 400, { code: 'bad-args', message: parsed.message });
        return true;
      }
      const result = await runtime.createStrategy(parsed.value, typeof raw.baseRevision === 'number' ? raw.baseRevision : 0);
      send(res, 200, result);
      return true;
    }

    if (path === '/allocations') {
      if (method === 'GET' || method === 'HEAD') {
        const snapshot = await runtime.allocations.read();
        send(res, 200, { allocations: snapshot.items, revision: snapshot.revision });
        return true;
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        if (!body.ok) {
          send(res, 400, { code: 'bad-args', message: body.message });
          return true;
        }
        const raw = typeof body.value === 'object' && body.value !== null ? body.value as Record<string, unknown> : {};
        if (!Array.isArray(raw.allocations) || typeof raw.baseRevision !== 'number') {
          send(res, 400, { code: 'bad-args', message: 'allocations/baseRevision are required' });
          return true;
        }
        const items: Allocation[] = [];
        for (const entry of raw.allocations) {
          const parsed = parseAllocation(entry);
          if (!parsed.ok) {
            send(res, 400, { code: 'bad-args', message: parsed.message });
            return true;
          }
          items.push(parsed.value);
        }
        const result = await runtime.replaceAllocations(items, raw.baseRevision);
        send(res, 200, { allocations: result.items, revision: result.revision });
        return true;
      }
      send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
      return true;
    }

    const accountTestMatch = /^\/accounts\/([^/]+)\/test$/.exec(path);
    if (accountTestMatch !== null) {
      if (method !== 'POST') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const result = await runtime.testAccount(decodeURIComponent(accountTestMatch[1]!));
      send(res, result.ok ? 200 : statusOf(result.code), result);
      return true;
    }

    const accountSummaryMatch = /^\/accounts\/([^/]+)\/summary$/.exec(path);
    if (accountSummaryMatch !== null) {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      // executorSessionId 是可选的 PnL 基线:同一账户在不同 Executor Session 里的初始资金可以不同。
      const executorSessionId = new URL(req.url ?? '/', 'http://localhost').searchParams.get('executorSessionId') ?? undefined;
      send(res, 200, { summary: await runtime.accountSummary(decodeURIComponent(accountSummaryMatch[1]!), executorSessionId) });
      return true;
    }

    const accountPositionsMatch = /^\/accounts\/([^/]+)\/positions$/.exec(path);
    if (accountPositionsMatch !== null) {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      send(res, 200, { positions: await runtime.accountPositions(decodeURIComponent(accountPositionsMatch[1]!)) });
      return true;
    }

    const accountMatch = /^\/accounts\/([^/]+)$/.exec(path);
    if (accountMatch !== null) {
      if (method === 'DELETE') {
        send(res, 200, await runtime.removeAccount(decodeURIComponent(accountMatch[1]!)));
        return true;
      }
      if (method !== 'PATCH' && method !== 'PUT') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const body = await readJson(req);
      if (!body.ok) {
        send(res, 400, { code: 'bad-args', message: body.message });
        return true;
      }
      const raw = (typeof body.value === 'object' && body.value !== null ? body.value : {}) as Record<string, unknown>;
      if (typeof raw.baseRevision !== 'number' || typeof raw.label !== 'string') {
        send(res, 400, { code: 'bad-args', message: 'label/baseRevision are required' });
        return true;
      }
      const patch: {
        label: string;
        mode?: TradingAccount['mode'];
        executorId?: string;
        credentialRef?: TradingAccount['credentialRef'];
        defaultRiskRuleId?: string;
        leverage?: number;
        marginMode?: TradingAccount['marginMode'];
        positionMode?: TradingAccount['positionMode'];
      } = { label: raw.label };
      if (raw.leverage !== undefined) {
        const leverage = Number(raw.leverage);
        if (!Number.isFinite(leverage) || leverage < 1 || leverage > 125) {
          send(res, 400, { code: 'bad-args', message: 'leverage 必须是 1–125 之间的数字。' });
          return true;
        }
        patch.leverage = leverage;
      }
      if (raw.marginMode !== undefined) {
        if (raw.marginMode !== 'cross' && raw.marginMode !== 'isolated') {
          send(res, 400, { code: 'bad-args', message: 'marginMode 只能是 cross 或 isolated。' });
          return true;
        }
        patch.marginMode = raw.marginMode;
      }
      if (raw.positionMode !== undefined) {
        if (raw.positionMode !== 'one-way' && raw.positionMode !== 'hedge') {
          send(res, 400, { code: 'bad-args', message: 'positionMode 只能是 one-way 或 hedge。' });
          return true;
        }
        patch.positionMode = raw.positionMode;
      }
      if (raw.mode === 'paper') {
        send(res, 400, { code: 'paper-account-removed', message: 'paper 账户属于每一个执行会话，不能改成 paper。' });
        return true;
      }
      if (raw.mode === 'testnet' || raw.mode === 'live') patch.mode = raw.mode;
      if (typeof raw.executorId === 'string' && raw.executorId.trim() !== '') {
        if (raw.executorId.startsWith('paper:')) {
          send(res, 400, { code: 'paper-account-removed', message: 'paper 执行器只服务执行会话自己的纸面账户。' });
          return true;
        }
        patch.executorId = raw.executorId;
      }
      if (typeof raw.credentialRef === 'object' && raw.credentialRef !== null && !Array.isArray(raw.credentialRef)) {
        patch.credentialRef = raw.credentialRef as TradingAccount['credentialRef'];
      }
      const ruleId = typeof raw.riskRuleId === 'string' ? raw.riskRuleId : raw.defaultRiskRuleId;
      if (typeof ruleId === 'string' && ruleId !== '') patch.defaultRiskRuleId = ruleId;
      send(res, 200, await runtime.updateAccount(decodeURIComponent(accountMatch[1]!), patch, credentialsOf(raw)));
      return true;
    }

    const strategyDocumentMatch = /^\/strategies\/([^/]+)\/document$/.exec(path);
    if (strategyDocumentMatch !== null) {
      const strategyId = strategyDocumentMatch[1] as string;
      if (method === 'GET' || method === 'HEAD') {
        const document = await runtime.readStrategyDocument(strategyId);
        send(res, 200, document);
        return true;
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        if (!body.ok) {
          send(res, 400, { code: 'bad-args', message: body.message });
          return true;
        }
        if (typeof body.value !== 'object' || body.value === null || Array.isArray(body.value)
          || typeof (body.value as Record<string, unknown>)['markdown'] !== 'string') {
          send(res, 400, { code: 'bad-args', message: 'markdown 必须是非空字符串。' });
          return true;
        }
        const markdown = (body.value as Record<string, string>)['markdown'] as string;
        const document = await runtime.writeStrategyDocument(strategyId, markdown);
        send(res, 200, document);
        return true;
      }
      send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
      return true;
    }

    /*
     * 策略的信号脚本。没有脚本时回 200 + `configured:false`:详情页要画的是
     * 「还没有 signal.pine」这个正常状态,不是一次读取失败。
     */
    const strategySignalMatch = /^\/strategies\/([^/]+)\/signal$/.exec(path);
    if (strategySignalMatch !== null) {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const strategyId = decodeURIComponent(strategySignalMatch[1] as string);
      const script = await runtime.readSignalScript(strategyId);
      send(res, 200, script === undefined
        ? { configured: false }
        : { configured: true, path: script.path, script: script.script, config: script.config });
      return true;
    }

    // 策略目录的真实清单:详情页文件表的唯一来源,不靠客户端猜两个文件名。
    const strategyFilesMatch = /^\/strategies\/([^/]+)\/files$/.exec(path);
    if (strategyFilesMatch !== null) {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      send(res, 200, await runtime.listStrategyFiles(decodeURIComponent(strategyFilesMatch[1] as string)));
      return true;
    }

    // 策略切片的 NAV/PnL 序列:由成交 + mark 观测派生,不存在组合表里。
    const strategyNavMatch = /^\/strategies\/([^/]+)\/nav$/.exec(path);
    if (strategyNavMatch !== null) {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams;
      const numeric = (name: string): number | undefined => {
        const raw = query.get(name);
        if (raw === null || raw.trim() === '') return undefined;
        const value = Number(raw);
        return Number.isFinite(value) ? value : undefined;
      };
      const from = numeric('from');
      const to = numeric('to');
      const maxPoints = numeric('maxPoints');
      send(res, 200, await runtime.strategyNav(decodeURIComponent(strategyNavMatch[1] as string), {
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(maxPoints === undefined ? {} : { maxPoints }),
      }));
      return true;
    }

    const strategyMatch = /^\/strategies\/([^/]+)\/(attach|detach)$/.exec(path);
    if (strategyMatch !== null) {
      if (method !== 'POST') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const strategyId = decodeURIComponent(strategyMatch[1]!);
      if (strategyMatch[2] === 'attach') {
        const body = await readJson(req);
        const raw = body.ok && typeof body.value === 'object' && body.value !== null ? body.value as Record<string, unknown> : {};
        if (typeof raw.sessionId !== 'string' || raw.sessionId === '') {
          send(res, 400, { code: 'bad-args', message: 'sessionId is required' });
          return true;
        }
        send(res, 200, await runtime.attachStrategy(strategyId, raw.sessionId));
        return true;
      }
      send(res, 200, await runtime.detachStrategy(strategyId));
      return true;
    }

    /*
     * 删除 Strategy:向导在 strategy.md 写入失败时用它回滚。baseRevision 可以放在
     * query 里(DELETE 客户端的默认写法)或 JSON body 里;两者都没有就 400,绝不
     * 用 0 去碰运气 —— 那会在已有 Strategy 的工作区里必然 stale-revision。
     */
    const strategyIdMatch = /^\/strategies\/([^/]+)$/.exec(path);
    if (strategyIdMatch !== null) {
      if (method !== 'DELETE') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams.get('baseRevision');
      const queryRevision = query === null ? undefined : Number(query);
      const body = queryRevision === undefined ? await readJson(req) : undefined;
      const raw = body?.ok === true && typeof body.value === 'object' && body.value !== null
        ? body.value as Record<string, unknown>
        : {};
      const bodyRevision = typeof raw['baseRevision'] === 'number' ? raw['baseRevision'] : undefined;
      const candidate = queryRevision ?? bodyRevision;
      if (candidate === undefined || !Number.isSafeInteger(candidate) || candidate < 0) {
        send(res, 400, { code: 'bad-args', message: 'baseRevision is required' });
        return true;
      }
      const result = await runtime.removeStrategy(decodeURIComponent(strategyIdMatch[1]!), candidate);
      send(res, 200, result);
      return true;
    }

    if (path === '/reconcile-policies') {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      send(res, 200, {
        policies: RECONCILE_POLICIES.map((policy) => ({
          id: policy.id,
          label: policy.label,
          description: policy.description,
          builtin: true,
        })),
      });
      return true;
    }

    if (path === '/risk-rules') {
      if (method !== 'GET' && method !== 'HEAD') {
        send(res, 405, { code: 'method-not-allowed', message: `不支持 ${method}。` });
        return true;
      }
      send(res, 200, {
        rules: runtime.riskRules.list().map((rule) => ({
          id: rule.id,
          ...(rule.version === undefined ? {} : { version: rule.version }),
          ...(rule.label === undefined ? {} : { label: rule.label }),
          ...(rule.description === undefined ? {} : { description: rule.description }),
          ...(rule.builtin === true ? { builtin: true } : {}),
          // 界面用它决定「实盘要不要先勾确认」:规则自己说不需要人时,启动瞬间就会下单。
          ...(rule.requiresHuman === undefined ? {} : { requiresHuman: rule.requiresHuman }),
        })),
      });
      return true;
    }

    send(res, 404, { code: 'not-found', message: `没有这条交易路由:${path}` });
    return true;
  } catch (error) {
    if (error instanceof ExchangeError) {
      // 探针失败要带着四项能力回给界面,否则用户只看到一句「失败」,无从知道
      // 是行情不通还是这把 Key 没有该市场权限。
      send(res, error.code === 'exchange-not-found' ? 404 : error.code === 'exchange-probe-failed' ? 422 : statusOf(error.code), {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      });
      return true;
    }
    const info = errorOf(error);
    send(res, statusOf(info.code), info);
    return true;
  }
}
