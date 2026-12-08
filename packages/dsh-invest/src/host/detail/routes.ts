// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `GET /dsh-invest/detail/:venue/:ticker/:section`。
 *
 * 这里只做三件事：解析/校验路径与 query、把请求交给 `DetailService`、把结果折成
 * HTTP 信封。provider 选择、缓存、单飞都在 service 里。
 *
 * @module dsh-invest/host/detail/routes
 */

import { isAssetClass } from '../../shared/market/ids.ts';
import { MARKET_FAMILIES } from '../../shared/invest/identity.ts';
import {
  DETAIL_SECTIONS,
  type DetailErrorCode,
  type DetailQuery,
  type DetailResponse,
  type DetailSection,
} from '../../shared/detail.ts';
import type { WorkspaceHints } from '../workspace.ts';
import type { DetailService } from './service.ts';

/** 请求面（只用到这两个字段）。 */
export interface DetailRequestLike {
  readonly url?: string;
  readonly method?: string;
}

/** 响应面。 */
export interface DetailResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 失败码 → HTTP 状态。 */
const STATUS: Readonly<Record<DetailErrorCode, number>> = {
  'not-covered': 404,
  'bad-args': 400,
  'rate-limited': 429,
  'upstream-error': 502,
  unavailable: 503,
};

/** 写 JSON。 */
function send(res: DetailResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** 写一个参数错误。 */
function badArgs(res: DetailResponseLike, message: string): void {
  send(res, 400, { ok: false, code: 'bad-args', message, retryable: false });
}

/** 路径段解码；坏编码返回 undefined。 */
function decode(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/** 是否是合法 section。 */
function isSection(value: string): value is DetailSection {
  return (DETAIL_SECTIONS as readonly string[]).includes(value);
}

/**
 * 处理一条 detail 路由。
 * @param req - 请求面。
 * @param res - 响应面。
 * @param route - 已去掉前缀、已去掉 query 的路径。
 * @param service - 读取编排。
 * @param hints - 本次请求的工作区线索。
 * @returns 接住了返回 true；不是 detail 路径返回 false。
 */
export async function handleDetailRoute(
  req: DetailRequestLike,
  res: DetailResponseLike,
  route: string,
  service: DetailService,
  hints: WorkspaceHints,
): Promise<boolean> {
  if (route !== '/detail' && !route.startsWith('/detail/')) return false;

  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    send(res, 405, { ok: false, code: 'bad-args', message: `不支持 ${method}。`, retryable: false });
    return true;
  }

  const segments = route.split('/').filter((one) => one !== '');
  if (segments.length !== 4 || segments[0] !== 'detail') {
    send(res, 404, { ok: false, code: 'not-covered', message: '未知的详情接口。', retryable: false });
    return true;
  }

  const venue = decode(segments[1] as string);
  const ticker = decode(segments[2] as string);
  const section = segments[3] as string;
  if (venue === undefined || ticker === undefined) {
    badArgs(res, 'venue/ticker 的 URL 编码不合法。');
    return true;
  }
  if (venue.trim() === '' || ticker.trim() === '' || venue.length > 128 || ticker.length > 128) {
    badArgs(res, 'venue/ticker 不能为空且不能超过 128 个字符。');
    return true;
  }
  if (!isSection(section)) {
    send(res, 404, {
      ok: false,
      code: 'not-covered',
      message: `未知的 section：${section}。`,
      retryable: false,
    });
    return true;
  }
  const raw = req.url ?? '';
  const at = raw.indexOf('?');
  const params = new URLSearchParams(at >= 0 ? raw.slice(at + 1) : '');

  const localeRaw = params.get('locale');
  if (localeRaw !== null && localeRaw !== 'zh' && localeRaw !== 'en') {
    badArgs(res, 'locale 只支持 zh / en。');
    return true;
  }

  let limit: number | undefined;
  const limitRaw = params.get('limit');
  if (limitRaw !== null) {
    if (!/^\d+$/.test(limitRaw)) {
      badArgs(res, 'limit 必须是正整数。');
      return true;
    }
    limit = Number(limitRaw);
    if (limit < 1 || limit > 50) {
      badArgs(res, 'limit 必须在 1–50 之间。');
      return true;
    }
  }

  const cursor = params.get('cursor') ?? undefined;
  if (cursor !== undefined && cursor.length > 128) {
    badArgs(res, 'cursor 不能超过 128 个字符。');
    return true;
  }

  const assetClassRaw = params.get('assetClass')?.trim() ?? '';
  if (assetClassRaw !== '' && !isAssetClass(assetClassRaw)) {
    badArgs(res, 'assetClass 不是已知品种类别。');
    return true;
  }
  const familyRaw = params.get('family')?.trim() ?? '';
  if (familyRaw !== '' && !(MARKET_FAMILIES as readonly string[]).includes(familyRaw)) {
    badArgs(res, 'family 不是已知市场家族。');
    return true;
  }
  const marketRaw = params.get('market')?.trim() ?? '';

  const query: DetailQuery = {
    venue,
    ticker,
    ...(assetClassRaw === '' ? {} : { assetClass: assetClassRaw as DetailQuery['assetClass'] }),
    ...(marketRaw === '' ? {} : { market: marketRaw }),
    ...(familyRaw === '' ? {} : { family: familyRaw as DetailQuery['family'] }),
    locale: localeRaw === 'en' ? 'en' : 'zh',
    ...(section === 'news' && limit !== undefined ? { limit } : {}),
    ...(section === 'news' && cursor !== undefined ? { cursor } : {}),
  };

  let result: DetailResponse<unknown>;
  try {
    result = await service.read(section, query, hints);
  } catch (error) {
    send(res, 502, {
      ok: false,
      code: 'upstream-error',
      message: error instanceof Error ? error.message : String(error),
      retryable: true,
    });
    return true;
  }

  if (result.ok === true) {
    send(res, 200, result);
    return true;
  }
  send(res, STATUS[result.code] ?? 500, result);
  return true;
}
