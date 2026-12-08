// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * HTTP 查询里的标的入参：只有 `venue/ticker/market` 三个字段。
 *
 * @module dsh-invest/host/invest/http-input
 */

/** 查询里的一个标的。 */
export interface InstrumentQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/**
 * 读 `venue/ticker/market`。
 * @param params - 查询参数。
 * @returns 结构化标的；缺少 venue 或 ticker 时 undefined。
 */
export function instrumentQueryOf(params: URLSearchParams): InstrumentQuery | undefined {
  const venue = (params.get('venue') ?? '').trim();
  const ticker = (params.get('ticker') ?? '').trim();
  const market = (params.get('market') ?? '').trim();
  if (venue === '' || ticker === '') return undefined;
  return { venue, ticker, ...(market === '' ? {} : { market }) };
}
