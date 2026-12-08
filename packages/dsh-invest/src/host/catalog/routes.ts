// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/catalog/*` 的 HTTP 面。
 *
 * 只做参数校验与形状转换；搜索、快照、刷新都在 CatalogService。
 * 刷新请求用结构化目标（`venue` + `marketType` + 可选 `assetClass`），由宿主按
 * slot 声明解析，调用方不需要知道 `venue:market` 的拼接规则。
 *
 * @module dsh-invest/host/catalog/routes
 */

import { ASSET_CLASSES, type AssetClass } from '../../shared/market/ids.ts';
import type { CatalogRefreshAccepted, CatalogRow, CatalogSlotDecl } from '../../shared/invest/catalog.ts';
import { readBody, type HttpRequestLike as BodyRequestLike } from '../lake/http.ts';
import { instrumentQueryOf } from '../invest/http-input.ts';
import type { CatalogService } from './service.ts';

/** 请求面。 */
export interface CatalogRequestLike {
  readonly url?: string;
  readonly method?: string;
  /** 已解析的 JSON body；测试替身直接给这一项，生产走 `on` 读流。 */
  readonly body?: unknown;
  on?(event: 'data' | 'end' | 'error', listener: (chunk?: unknown) => void): void;
}

/** 响应面。 */
export interface CatalogResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 路由依赖。 */
export interface CatalogRouteDeps {
  readonly service: CatalogService;
  readonly workspace?: string;
}

const VENUE_ID = /^[a-z][a-z0-9_.-]{0,31}$/;
const LIMIT_MAX = 2_000;
const LIMIT_DEFAULT = 500;
const VENUES_MAX = 128;
const ALTERNATIVES_LIMIT = 200;
/** 一个事件的 outcome 上限:再多也不是一张叠加图能画下的量。 */
const EVENT_ROWS_MAX = 500;
const ALTERNATIVES_RESULT = 8;
/** 刷新请求体上限；一份目标列表几十字节就够。 */
const REFRESH_BODY_LIMIT = 64 * 1024;
/** 一次刷新的目标上限，与 `venues` 查询参数同量级。 */
const TARGETS_MAX = 128;
/** 市场键的形状（`etf` / `linear-usdt` / `option-...-C`）。 */
const MARKET_KEY = /^[a-z][A-Za-z0-9-]{0,63}$/;

/** 刷新目标：调用方手里的结构化身份，不是拼好的 slot id。 */
interface RefreshTarget {
  readonly venue: string;
  readonly marketType?: string;
  readonly assetClass?: AssetClass;
}

/** 刷新请求体解析结果。 */
interface RefreshTargets {
  readonly targets: readonly RefreshTarget[];
  readonly force: boolean;
}

/**
 * 解析刷新请求体。
 *
 * 目标用 `venue` + `marketType`（市场键）+ 可选 `assetClass` 寻址；`market` 是
 * `marketType` 的别名。slot id 由宿主按声明解析，调用方不需要知道拼接规则。
 * @param payload - JSON body。
 * @returns 目标列表与 force；形状不对时 undefined。
 */
function refreshTargetsOf(payload: unknown): RefreshTargets | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const body = payload as Record<string, unknown>;
  const raw = body['targets'];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > TARGETS_MAX) return undefined;
  if (body['force'] !== undefined && typeof body['force'] !== 'boolean') return undefined;

  const targets: RefreshTarget[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return undefined;
    const record = item as Record<string, unknown>;
    const venue = typeof record['venue'] === 'string' ? record['venue'].trim() : '';
    if (!VENUE_ID.test(venue)) return undefined;

    const marketRaw = record['market'];
    const marketTypeRaw = record['marketType'];
    if (typeof marketRaw === 'string' && typeof marketTypeRaw === 'string'
      && marketRaw.trim() !== marketTypeRaw.trim()) return undefined;
    const chosen = marketTypeRaw ?? marketRaw;
    if (chosen !== undefined && typeof chosen !== 'string') return undefined;
    const marketType = chosen === undefined ? undefined : chosen.trim();
    if (marketType !== undefined && !MARKET_KEY.test(marketType)) return undefined;

    const assetClassRaw = record['assetClass'];
    if (assetClassRaw !== undefined && (typeof assetClassRaw !== 'string'
      || !(ASSET_CLASSES as readonly string[]).includes(assetClassRaw.trim()))) return undefined;
    const assetClass = assetClassRaw === undefined ? undefined : assetClassRaw.trim() as AssetClass;

    targets.push({
      venue,
      ...(marketType === undefined ? {} : { marketType }),
      ...(assetClass === undefined ? {} : { assetClass }),
    });
  }
  return { targets, force: body['force'] === true };
}

/**
 * 把目标解析成已注册的 slot 声明。
 * @param targets - 结构化目标。
 * @param decls - 当前已注册的 slot 声明。
 * @returns 命中的声明与未命中的目标。
 */
function resolveTargets(
  targets: readonly RefreshTarget[],
  decls: readonly CatalogSlotDecl[],
): { readonly slots: readonly CatalogSlotDecl[]; readonly skipped: readonly { target: RefreshTarget; reason: string }[] } {
  const slots: CatalogSlotDecl[] = [];
  const skipped: { target: RefreshTarget; reason: string }[] = [];
  for (const target of targets) {
    const matches = decls.filter((slot) =>
      slot.venue === target.venue
      && (target.marketType === undefined || slot.market === target.marketType)
      && (target.assetClass === undefined || slot.assetClass === target.assetClass));
    if (matches.length === 0) {
      skipped.push({ target, reason: 'unknown-slot' });
      continue;
    }
    slots.push(...matches);
  }
  return { slots, skipped };
}

/**
 * 把被接受的 slot 声明投影成响应里的结构化身份。
 * @param slots - 命中的声明。
 * @param accepted - 协调器实际接受的 slot id。
 * @returns 只含被接受项的结构化列表。
 */
function acceptedOf(
  slots: readonly CatalogSlotDecl[],
  accepted: readonly string[],
): readonly Record<string, string>[] {
  const wanted = new Set(accepted);
  const seen = new Set<string>();
  const rows: Record<string, string>[] = [];
  for (const slot of slots) {
    if (!wanted.has(slot.id) || seen.has(slot.id)) continue;
    seen.add(slot.id);
    rows.push({
      slot: slot.id,
      venue: slot.venue,
      marketType: slot.market,
      ...(slot.assetClass === undefined ? {} : { assetClass: slot.assetClass }),
    });
  }
  return rows;
}

/**
 * 读刷新请求体。
 * @param req - 请求。
 * @returns JSON 值；读不到或不是 JSON 时给出状态码与可读说明。
 */
async function refreshBodyOf(req: CatalogRequestLike): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly status: number; readonly message: string }> {
  if (req.body !== undefined) return { ok: true, value: req.body };
  const text = await readBody(req as BodyRequestLike, REFRESH_BODY_LIMIT);
  if (text === undefined) return { ok: false, status: 413, message: `请求体超过 ${REFRESH_BODY_LIMIT / 1024} KB。` };
  if (text.trim() === '') return { ok: false, status: 400, message: '缺少请求体。' };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, message: '请求体不是合法 JSON。' };
  }
}

/** 查询参数形式的目标；区分「没有」与「有但不合法」。 */
type QueryTarget =
  | { readonly kind: 'target'; readonly target: RefreshTarget }
  | { readonly kind: 'bad' };

/**
 * 从查询参数读一个目标。
 *
 * `?venue=tencent&marketType=etf&assetClass=etf&force=1` 与 JSON body 是同一套字段，
 * 只是单目标时的简写。
 * @param url - 请求 URL。
 * @returns 目标、坏参数或 undefined（没有查询目标）。
 */
function queryTargetOf(url: URL): QueryTarget | undefined {
  const venue = (url.searchParams.get('venue') ?? '').trim();
  const marketRaw = url.searchParams.get('market');
  const marketTypeRaw = url.searchParams.get('marketType');
  const assetClassRaw = url.searchParams.get('assetClass');
  if (venue === '' && marketRaw === null && marketTypeRaw === null && assetClassRaw === null) return undefined;
  if (!VENUE_ID.test(venue)) return { kind: 'bad' };
  if (marketRaw !== null && marketTypeRaw !== null && marketRaw.trim() !== marketTypeRaw.trim()) {
    return { kind: 'bad' };
  }
  const chosen = marketTypeRaw ?? marketRaw;
  const marketType = chosen === null ? undefined : chosen.trim();
  if (marketType !== undefined && !MARKET_KEY.test(marketType)) return { kind: 'bad' };
  const assetClass = assetClassRaw === null ? undefined : assetClassRaw.trim();
  if (assetClass !== undefined && !(ASSET_CLASSES as readonly string[]).includes(assetClass)) {
    return { kind: 'bad' };
  }
  return {
    kind: 'target',
    target: {
      venue,
      ...(marketType === undefined ? {} : { marketType }),
      ...(assetClass === undefined ? {} : { assetClass: assetClass as AssetClass }),
    },
  };
}

function sendJson(res: CatalogResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

function intOf(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return undefined;
  const value = Number(raw.trim());
  return Number.isFinite(value) ? value : Number.NaN;
}

function venuesOf(url: URL): readonly string[] | undefined | 'bad' {
  const raw = url.searchParams.get('venues');
  if (raw === null) return undefined;
  const list = raw.split(',').map((one) => one.trim()).filter((one) => one !== '');
  if (list.length > VENUES_MAX || list.some((one) => !VENUE_ID.test(one))) return 'bad';
  return list;
}

function classesOf(url: URL): readonly AssetClass[] | 'bad' {
  const raw = url.searchParams.get('classes');
  if (raw === null) return [];
  const list = raw.split(',').map((one) => one.trim()).filter((one) => one !== '');
  if (list.some((one) => !(ASSET_CLASSES as readonly string[]).includes(one))) return 'bad';
  return list as AssetClass[];
}

function nameOf(row: CatalogRow): string | undefined {
  if (row.name !== undefined && row.name.trim() !== '') return row.name.trim();
  if (row.description !== undefined && row.description.trim() !== '' && row.description !== row.ticker) {
    return row.description.trim();
  }
  return undefined;
}

/** 兼容旧客户端的 status 形状；sources 只在显式要求时返回。 */
function statusBody(service: CatalogService, withSources = false): Record<string, unknown> {
  const slots = service.slots();
  const rows = slots.reduce((sum, slot) => sum + slot.rows, 0);
  const byVenue = new Map<string, { rows: number; fetchedAt: number }>();
  for (const slot of slots) {
    const current = byVenue.get(slot.venue) ?? { rows: 0, fetchedAt: 0 };
    byVenue.set(slot.venue, {
      rows: current.rows + slot.rows,
      fetchedAt: Math.max(current.fetchedAt, slot.asOf),
    });
  }
  const scheduler = service.scheduler();
  const running = scheduler.active > 0;
  return {
    ok: true,
    revision: service.revision(),
    slots,
    ...(withSources ? { sources: service.report().sources } : {}),
    scheduler,
    index: {
      available: service.available(),
      rows,
      venues: [...byVenue.entries()].map(([venue, value]) => ({ venue, ...value })),
    },
    warming: {
      running,
      total: slots.length,
      done: slots.filter((slot) => slot.blocked === true
        || (slot.state !== 'refreshing' && slot.state !== 'failed')).length,
      failed: slots.filter((slot) => slot.state === 'failed' && slot.blocked !== true).length,
      blocked: slots.filter((slot) => slot.blocked === true).length,
      pending: scheduler.pending,
      active: scheduler.active,
      failures: slots
        .filter((slot) => slot.lastError !== undefined)
        .map((slot) => ({
          venue: slot.id,
          message: slot.lastError!.message,
          ...(slot.blocked === true ? { blocked: true } : {}),
        })),
    },
  };
}

/**
 * 处理一条 catalog 路径。
 * @param req - 请求。
 * @param res - 响应。
 * @param route - 相对路径。
 * @param deps - 服务。
 * @returns 是否接管。
 */
export async function handleCatalogRoute(
  req: CatalogRequestLike,
  res: CatalogResponseLike,
  route: string,
  deps: CatalogRouteDeps,
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();
  const url = new URL(req.url ?? route, 'http://dsh-invest.local');
  const path = url.pathname.startsWith('/dsh-invest/')
    ? url.pathname.slice('/dsh-invest'.length)
    : url.pathname;
  if (path !== '/catalog' && !path.startsWith('/catalog/')) return false;
  const service = deps.service;

  if (path === '/catalog/search') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { code: 'method-not-allowed', message: '只接受 GET。' });
      return true;
    }
    if (!service.available()) {
      sendJson(res, 503, { code: 'unavailable', message: '目录索引不可用' });
      return true;
    }
    const venues = venuesOf(url);
    const classes = classesOf(url);
    if (venues === 'bad' || classes === 'bad') {
      sendJson(res, 400, { code: 'bad-args', message: 'venues/classes 不合法。' });
      return true;
    }
    const market = (url.searchParams.get('market') ?? '').trim();
    if (market !== '' && !MARKET_KEY.test(market)) {
      sendJson(res, 400, { code: 'bad-args', message: 'market 不合法。' });
      return true;
    }
    const limit = intOf(url, 'limit');
    const offset = intOf(url, 'offset');
    const page = service.search({
      q: url.searchParams.get('q') ?? '',
      limit: limit === undefined ? LIMIT_DEFAULT : Math.min(LIMIT_MAX, Math.max(1, Math.trunc(limit))),
      ...(url.searchParams.get('cursor') === null ? {} : { cursor: url.searchParams.get('cursor')! }),
      ...(offset === undefined ? {} : { offset: Math.max(0, Math.trunc(offset)) }),
      ...(venues === undefined ? {} : { venues }),
      ...(classes.length === 0 ? {} : { classes }),
      ...(market === '' ? {} : { market }),
    });
    sendJson(res, 200, { ok: true, ...page });
    return true;
  }

  if (path === '/catalog/event') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { code: 'method-not-allowed', message: '只接受 GET。' });
      return true;
    }
    const venue = (url.searchParams.get('venue') ?? '').trim();
    const ticker = (url.searchParams.get('ticker') ?? '').trim();
    const market = (url.searchParams.get('market') ?? '').trim();
    if (!VENUE_ID.test(venue) || ticker === '' || ticker.length > 128) {
      sendJson(res, 400, { code: 'bad-args', message: 'venue / ticker 不合法。' });
      return true;
    }
    const rows = service.eventRows(venue, ticker, market === '' ? undefined : market);
    if (rows === undefined) {
      sendJson(res, 404, { code: 'not-found' });
      return true;
    }
    sendJson(res, 200, { ok: true, rows: rows.slice(0, EVENT_ROWS_MAX) });
    return true;
  }

  if (path === '/catalog/instrument' || path === '/catalog/symbol') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { code: 'method-not-allowed', message: '只接受 GET。' });
      return true;
    }
    const venue = (url.searchParams.get('venue') ?? '').trim();
    const ticker = (url.searchParams.get('ticker') ?? '').trim();
    const market = (url.searchParams.get('market') ?? '').trim();
    if (!VENUE_ID.test(venue) || ticker === '' || ticker.length > 128) {
      sendJson(res, 400, { code: 'bad-args', message: 'venue / ticker 不合法。' });
      return true;
    }
    const hit = service.get({
      venue, ticker, ...(market === '' ? {} : { market }),
    });
    if (hit === undefined) {
      sendJson(res, 404, { code: 'not-found' });
      return true;
    }
    sendJson(res, 200, { ok: true, ...hit.row, asOf: hit.asOf, stale: hit.stale, generation: hit.generation });
    return true;
  }

  if (path === '/catalog/slots' || path === '/catalog/status') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { code: 'method-not-allowed', message: '只接受 GET。' });
      return true;
    }
    sendJson(res, 200, statusBody(service, url.searchParams.get('sources') === '1'));
    return true;
  }

  if (path === '/catalog/warm') {
    if (method !== 'POST') {
      sendJson(res, 405, { code: 'method-not-allowed', message: '只接受 POST。' });
      return true;
    }
    /*
     * 预热只回报后台刷新到哪了,不排队。前台只读数据库:全量目录一次要走几十页,
     * 让一次页面加载顺带起刷新,请求会被拖到分钟级,而且与后台定时任务撞车。
     */
    sendJson(res, 202, {
      ok: true,
      accepted: [],
      skipped: [],
      warming: statusBody(service)['warming'],
    });
    return true;
  }

  if (path === '/catalog/refresh') {
    if (method !== 'POST') {
      sendJson(res, 405, { code: 'method-not-allowed', message: '只接受 POST。' });
      return true;
    }
    const query = queryTargetOf(url);
    let parsed: RefreshTargets | undefined;
    if (query !== undefined) {
      if (query.kind === 'bad') {
        sendJson(res, 400, { code: 'bad-args', message: 'venue / marketType / assetClass 不合法。' });
        return true;
      }
      const force = url.searchParams.get('force');
      parsed = {
        targets: [query.target],
        force: force === '1' || force === 'true',
      };
    } else {
      const body = await refreshBodyOf(req);
      if (!body.ok) {
        sendJson(res, body.status, { code: body.status === 413 ? 'payload-too-large' : 'bad-args', message: body.message });
        return true;
      }
      parsed = refreshTargetsOf(body.value);
    }
    if (parsed === undefined) {
      sendJson(res, 400, {
        code: 'bad-args',
        message: 'targets 必须是非空数组，每项给 venue，可选 marketType / market 与 assetClass。',
      });
      return true;
    }
    const resolved = resolveTargets(parsed.targets, service.slotDecls());
    const ids = [...new Set(resolved.slots.map((slot) => slot.id))];
    const accepted: CatalogRefreshAccepted = ids.length === 0
      ? { accepted: [], skipped: [] }
      : service.refresh(ids, {
        force: parsed.force,
        ...(deps.workspace === undefined ? {} : { workspace: deps.workspace }),
      });
    sendJson(res, 202, {
      ok: true,
      accepted: acceptedOf(resolved.slots, accepted.accepted),
      skipped: [
        ...resolved.skipped,
        ...accepted.skipped.map((one) => ({ slot: one.slot, reason: one.reason })),
      ],
      warming: statusBody(service)['warming'],
    });
    return true;
  }

  if (path === '/catalog/alternatives') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { code: 'method-not-allowed', message: '只接受 GET。' });
      return true;
    }
    /* 只读 `venue`+`ticker`+`market`；市场段单独进查询，不把它当 ticker 去目录里比。 */
    const parsed = instrumentQueryOf(url.searchParams);
    if (parsed === undefined) {
      sendJson(res, 400, { code: 'bad-args', message: 'instrument 或 venue+ticker 必填。' });
      return true;
    }
    const row = service.get({
      venue: parsed.venue,
      ticker: parsed.ticker,
      ...(parsed.market === undefined ? {} : { market: parsed.market }),
    })?.row;
    const name = row === undefined ? undefined : nameOf(row);
    if (row === undefined || name === undefined) {
      sendJson(res, 200, { ok: true, candidates: [] });
      return true;
    }
    const picked = new Map<string, CatalogRow & { venue: string }>();
    for (const candidate of service.search({ q: name, limit: ALTERNATIVES_LIMIT }).rows) {
      if (candidate.venue === parsed.venue) continue;
      const candidateName = nameOf(candidate);
      if (candidateName !== name) continue;
      if (row.type !== undefined && candidate.type !== undefined && candidate.type !== row.type) continue;
      if (!picked.has(candidate.venue)) picked.set(candidate.venue, candidate);
    }
    const candidates = [...picked.values()].slice(0, ALTERNATIVES_RESULT).map((candidate) => ({
      venue: candidate.venue,
      ticker: candidate.ticker,
      ...(candidate.market === undefined || candidate.market === '' ? {} : { market: candidate.market }),
      ...(candidate.type === undefined ? {} : { type: candidate.type }),
    }));
    sendJson(res, 200, { ok: true, name, candidates });
    return true;
  }

  sendJson(res, 404, { code: 'not-found', message: `没有这条 catalog 路由:${path}` });
  return true;
}
