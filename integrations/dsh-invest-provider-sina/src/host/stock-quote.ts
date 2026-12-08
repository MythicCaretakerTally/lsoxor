// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 沪深代码报价：新浪 `hq.sinajs.cn/list=` 的 GBK 文本。
 *
 * 一行 `var hq_str_sh600519="名称,开,昨收,现价,高,低,...";`：价格字段 3、昨收 2、
 * 开 1、高 4、低 5、量 8、额 9、日期 30、时间 31。日期/时间是北京时间。
 *
 * @module dsh-invest-provider-sina/host/stock-quote
 */

import type { EgressPort, QuoteBatch, QuoteFacet, QuoteRow, QuoteTarget, StreamTicker } from 'dsh-invest';
import { USER_AGENT } from '../shared/datasets.ts';
import { sinaStockAccepts } from '../shared/stock.ts';
import { assignmentMap, gbkText } from './datasets.ts';

/** 端点；测试/镜像可换。 */
const QUOTE_BASE = 'https://hq.sinajs.cn/list=';

function numberOf(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 一根 A 股行情字段 → `StreamTicker`（WS 与 quote 共用同一套列序）。
 * @param fields - `hq_str` 逗号分隔字段。
 * @returns 最新价/昨收/开高低/量额/时间；价格或昨收缺失时 undefined。
 */
export function stockTickerOf(fields: readonly string[] | undefined): StreamTicker | undefined {
  if (fields === undefined) return undefined;
  const last = numberOf(fields[3]);
  const prevClose = numberOf(fields[2]);
  if (last === undefined || last <= 0 || prevClose === undefined || prevClose <= 0) return undefined;
  const open = numberOf(fields[1]);
  const high = numberOf(fields[4]);
  const low = numberOf(fields[5]);
  const baseVolume = numberOf(fields[8]);
  const quoteVolume = numberOf(fields[9]);
  return {
    last,
    prevClose,
    changePct: ((last - prevClose) / prevClose) * 100,
    ...(open === undefined ? {} : { open }),
    ...(high === undefined ? {} : { high }),
    ...(low === undefined ? {} : { low }),
    ...(baseVolume === undefined ? {} : { baseVolume }),
    ...(quoteVolume === undefined ? {} : { quoteVolume }),
    timestamp: timeOf(fields[30], fields[31]) ?? Date.now(),
  };
}

/** `YYYY-MM-DD` + `HH:mm:ss`（北京时间）→ epoch。 */
function timeOf(date: string | undefined, time: string | undefined): number | undefined {
  if (date === undefined || time === undefined) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date.trim());
  const clock = /^(\d{2}):(\d{2}):(\d{2})$/u.exec(time.trim());
  if (match === null || clock === null) return undefined;
  return Date.UTC(
    Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(clock[1]) - 8, Number(clock[2]), Number(clock[3]),
  );
}

/**
 * 沪深代码报价切面。
 * @param base - 端点前缀（测试注入）。
 * @returns 报价切面。
 */
export function sinaStockQuoteFacet(base: string = QUOTE_BASE): QuoteFacet {
  return {
    caps: { fields: ['amount', 'volume'] },
    async quote(targets: readonly Parameters<QuoteFacet['quote']>[0][number][], port: EgressPort): Promise<QuoteBatch> {
      const wanted = targets
        .map((target) => target.ticker.trim().toLowerCase())
        .filter((ticker) => sinaStockAccepts(ticker));
      const unique = [...new Set(wanted)];
      const asOf = Date.now();
      if (unique.length === 0) return { rows: [], asOf, missing: targets };
      const response = await port.fetchJson(`${base}${unique.join(',')}`, {
        binary: true,
        headers: { referer: 'https://finance.sina.com.cn/', 'user-agent': USER_AGENT },
      });
      if (response.status < 200 || response.status >= 300 || !(response.bytes instanceof Uint8Array)) {
        throw new Error(`新浪报价返回 HTTP ${response.status}。`);
      }
      const fieldsOf = assignmentMap(gbkText(response.bytes));
      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      for (const target of targets) {
        const ticker = target.ticker.trim().toLowerCase();
        const fields = fieldsOf.get(ticker);
        const price = numberOf(fields?.[3]);
        const prevClose = numberOf(fields?.[2]);
        if (price === undefined || price <= 0 || prevClose === undefined || prevClose <= 0) {
          missing.push(target);
          continue;
        }
        const open = numberOf(fields?.[1]);
        const high = numberOf(fields?.[4]);
        const low = numberOf(fields?.[5]);
        const volume = numberOf(fields?.[8]);
        const amount = numberOf(fields?.[9]);
        const chg = price - prevClose;
        rows.push({
          ...target,
          price,
          prevClose,
          chg,
          pct: (chg / prevClose) * 100,
          ...(amount === undefined ? {} : { amount }),
          ...(volume === undefined ? {} : { volume }),
          cells: {
            ...(open === undefined ? {} : { open }),
            ...(high === undefined ? {} : { high }),
            ...(low === undefined ? {} : { low }),
          },
          timestamp: timeOf(fields?.[30], fields?.[31]) ?? asOf,
        });
      }
      return { rows, asOf, missing };
    },
  };
}
