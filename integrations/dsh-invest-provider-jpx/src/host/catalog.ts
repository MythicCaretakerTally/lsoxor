/**
 * 目录切面:一次取「上場銘柄一覧」的 xlsx,解出三个内国股票板块。
 *
 * 名录是交易所发布的 Excel,免 Key;ETF・ETN、REIT 等板块不在这个市场里。
 *
 * @module dsh-invest-provider-jpx/host/catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import * as XLSX from 'dsh-invest-shared';
import { LIST_URL, USER_AGENT } from '../shared/descriptor.ts';
import { JpxError, classifyJpxError } from './errors.ts';
import { catalogRowsOf } from './parse.ts';

/** 目录的可注入面。 */
export interface CatalogOptions {
  /** 名录文件地址;测试注入。 */
  readonly url?: string;
}

/**
 * 造目录切面。
 * @param options - 名录地址(测试)。
 * @returns `CatalogFacet`。
 */
export function jpxCatalogFacet(options: CatalogOptions = {}): CatalogFacet {
  const url = options.url ?? LIST_URL;

  return {
    caps: { names: true },

    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      // xlsx 是二进制:要原始字节,不能让出站层按 UTF-8 解成文本。
      const response = await port.fetchJson(url, {
        headers: { 'user-agent': USER_AGENT },
        binary: true,
      });
      if (response.status === 429) {
        throw new JpxError('rate-limited', 'JPX 名录限流(HTTP 429),请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new JpxError('upstream-error', `JPX 名录返回 HTTP ${response.status}`);
      }
      const bytes = response.bytes;
      if (bytes === undefined || bytes.byteLength === 0) {
        throw new JpxError('upstream-error', 'JPX 名录没有返回文件内容');
      }

      let sheetRows: unknown[][];
      try {
        const workbook = XLSX.read(bytes, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ''];
        if (sheet === undefined) throw new Error('工作簿里没有工作表');
        sheetRows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true }) as unknown[][];
      } catch (error) {
        throw new JpxError(
          'upstream-error',
          `JPX 名录不是能读的 xlsx:${error instanceof Error ? error.message : String(error)}`,
        );
      }

      const rows = catalogRowsOf(sheetRows).map((row): SymbolRow => ({
        ticker: row.ticker,
        description: row.name,
        type: 'stock',
      }));
      // 名录永远有股票行:一行都没有说明拿到的是别的东西(比如错误页),不能让目录静默变空。
      if (rows.length === 0) {
        throw new JpxError('upstream-error', 'JPX 名录里没有解出一行股票,文件形状可能变了');
      }
      return rows;
    },

    classifyError: classifyJpxError,
  };
}
