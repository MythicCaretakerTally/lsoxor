// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 的指数成分 / ETF 持仓 dataset。
 *
 * 两个端点都返回数组，Key 只放 `apikey` 头；失败按 `FmpError` 分类（401/402/404/
 * 429/5xx），空数组是合法空表。
 *
 * @module dsh-invest-provider-fmp/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import { API_BASE } from '../shared/descriptor.ts';
import type { FmpAuth } from './auth.ts';
import { FmpError, classifyFmpError, credentialMissingError, httpStatusError } from './errors.ts';

/** 指数成分 `/stable/sp500-constituent` 等。 */
export const FMP_INDEX_CONSTITUENTS_DATASET = 'fmp:index-constituents';
/** ETF 持仓 `/stable/etf-holdings?symbol=`。 */
export const FMP_ETF_HOLDINGS_DATASET = 'fmp:etf-holdings';

/** 成分/持仓的公共行。 */
export interface FmpConstituentRow {
  readonly code: string;
  readonly name: string;
  readonly weightPercent?: number;
}

/** 三个内置指数 → FMP 的 constituent 路径。 */
const INDEX_PATHS: Readonly<Record<string, string>> = {
  '^GSPC': '/sp500-constituent',
  '^IXIC': '/nasdaq-constituent',
  '^DJI': '/dowjones-constituent',
  SPX: '/sp500-constituent',
  IXIC: '/nasdaq-constituent',
  DJI: '/dowjones-constituent',
};

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 数字或数字字符串。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const parsed = Number(value.replace(/[%,]/g, '').trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 按当前 Key 读一个 FMP 数组端点。
 *
 * 导出给同包的其它 dataset（活跃榜）共用：Key 只进 `apikey` 头，状态码统一折叠。
 */
export async function readArray(
  auth: FmpAuth,
  port: EgressPort,
  path: string,
  what: string,
): Promise<unknown[]> {
  let apiKey: string;
  try {
    apiKey = await auth.resolve();
  } catch (error) {
    if (error instanceof FmpError) throw error;
    throw credentialMissingError('FMP_API_KEY');
  }
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(`${API_BASE}${path}`, {
      headers: { apikey: apiKey, accept: 'application/json' },
    });
  } catch (error) {
    throw new FmpError(
      'upstream-error',
      `${what}请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw httpStatusError(response.status, what);
  }
  if (!Array.isArray(response.body)) {
    throw new FmpError('upstream-error', `${what}返回的不是数组（接口可能已变）。`);
  }
  return response.body;
}

/** 成分行。 */
function constituentRows(payload: readonly unknown[]): FmpConstituentRow[] {
  const out: FmpConstituentRow[] = [];
  for (const raw of payload) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const code = textOf(row['symbol']) ?? textOf(row['asset']);
    const name = textOf(row['name']);
    if (code === undefined || name === undefined) continue;
    const weight = numberOf(row['weightPercentage']) ?? numberOf(row['weight']);
    out.push({ code, name, ...(weight === undefined ? {} : { weightPercent: weight }) });
  }
  return out;
}

/** 造 FMP 的两个 dataset。 */
export function fmpDatasets(options: { readonly auth: FmpAuth }): readonly DatasetProvider[] {
  const indexConstituents: DatasetProvider = {
    id: FMP_INDEX_CONSTITUENTS_DATASET,
    title: { zh: 'FMP 指数成分', en: 'FMP index constituents' },
    description: { zh: '标普500 / 纳指 / 道指成分（需 Key）', en: 'S&P 500 / Nasdaq / Dow constituents (key required)' },
    minIntervalMs: 60_000,
    cacheTtlMs: 600_000,
    classifyError: classifyFmpError,
    params: { index: { type: 'string', description: '^GSPC / ^IXIC / ^DJI' } },
    async read(ctx) {
      const raw = ctx.params['index'];
      const index = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
      const path = INDEX_PATHS[index];
      if (path === undefined) {
        throw new FmpError('not-covered', `FMP 没有 ${index || '(空)'} 的成分端点。`);
      }
      const rows = constituentRows(await readArray(options.auth, ctx.port, path, 'FMP 指数成分'));
      return { index, rows };
    },
  };

  const etfHoldings: DatasetProvider = {
    id: FMP_ETF_HOLDINGS_DATASET,
    title: { zh: 'FMP ETF 持仓', en: 'FMP ETF holdings' },
    description: { zh: '美股 ETF 持仓（需 Key）', en: 'US ETF holdings (key required)' },
    minIntervalMs: 60_000,
    cacheTtlMs: 600_000,
    classifyError: classifyFmpError,
    params: { ticker: { type: 'string', description: 'ETF ticker，如 SPY' } },
    async read(ctx) {
      const raw = ctx.params['ticker'];
      const ticker = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
      if (!/^[A-Z0-9.^-]{1,16}$/.test(ticker)) {
        throw new FmpError('not-covered', `FMP 不认这个 ETF 代码：${ticker || '(空)'}`);
      }
      const rows = constituentRows(await readArray(
        options.auth,
        ctx.port,
        `/etf-holdings?symbol=${encodeURIComponent(ticker)}`,
        'FMP ETF 持仓',
      ));
      return { ticker, rows };
    },
  };

  return [indexConstituents, etfHoldings];
}
