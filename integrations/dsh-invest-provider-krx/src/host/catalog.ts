// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录切面:KIND 的「상장법인목록」下载,一次拿全部上市公司。
 *
 * 下载文件是 EUC-KR 编码的表格(Excel 外壳),所以按字节取、用 `euc-kr` 解码,再从
 * `<table>` 里读行。免 Key;交易所每个交易日更新。
 *
 * @module dsh-invest-provider-krx/host/catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import { LIST_URL, USER_AGENT } from '../shared/descriptor.ts';
import { KrxError, classifyKrxError } from './errors.ts';
import { listedRowsOf } from './parse.ts';

/** 目录的可注入面。 */
export interface CatalogOptions {
  /** 名录地址;测试注入。 */
  readonly url?: string;
}

/**
 * 造目录切面。
 * @param options - 名录地址(测试)。
 * @returns `CatalogFacet`。
 */
export function krxCatalogFacet(options: CatalogOptions = {}): CatalogFacet {
  const url = options.url ?? LIST_URL;

  return {
    caps: { names: true },

    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const response = await port.fetchJson(url, {
        headers: { 'user-agent': USER_AGENT, referer: 'https://kind.krx.co.kr/' },
        binary: true,
      });
      if (response.status === 429) {
        throw new KrxError('rate-limited', 'KRX 名录限流(HTTP 429),请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new KrxError('upstream-error', `KRX 名录返回 HTTP ${response.status}`);
      }
      const bytes = response.bytes;
      if (bytes === undefined || bytes.byteLength === 0) {
        throw new KrxError('upstream-error', 'KRX 名录没有返回文件内容');
      }

      let text: string;
      try {
        text = new TextDecoder('euc-kr').decode(bytes);
      } catch {
        throw new KrxError('upstream-error', 'KRX 名录不是能解码的 EUC-KR 文本');
      }
      const rows = listedRowsOf(text).map((row): SymbolRow => ({
        ticker: row.ticker,
        description: row.name,
        type: 'stock',
      }));
      // 名录永远有行:一行都没有说明拿到的是别的东西,不能让目录静默变空。
      if (rows.length === 0) {
        throw new KrxError('upstream-error', 'KRX 名录里没有解出一行股票,文件形状可能变了');
      }
      return rows;
    },

    classifyError: classifyKrxError,
  };
}
