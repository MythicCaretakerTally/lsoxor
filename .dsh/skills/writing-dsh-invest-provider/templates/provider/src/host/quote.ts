// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 批量报价切面的样例。
 *
 * 接线：在 `src/shared/manifest.ts` 的 `facets` 里加 `quote: quoteOf()`，或在下单/自选
 * 这类场景里只对需要的 venue 挂它。规则见
 * https://docs.dsh-invest.com/provider-snapshot-detail 与 /provider-streams。
 *
 * 三条容易写错的：未覆盖的 id 放 `missing`（不要抛整批）；`caps.batch` 是上游单次真实
 * 上限（核心**不按它分片**）；核心靠抛错对象上的 `code` 判断「上游暂时不可用」。
 *
 * `quote()` 的入参是报价目标：`ticker` 已由调用方给出，直接用它，
 * 不要从 `instrumentId` 里剥 venue 前缀。
 */
import type { EgressPort, MarketKey, QuoteBatch, QuoteFacet, QuoteRow } from 'dsh-invest';

/*
 * 目标形状的本地重述：0.5.0 的入口还没有导出 `QuoteTarget`，而 `QuoteFacet`
 * 的参数已经有这些字段。等下一版导出后可以换成 `import type`。
 */
interface QuoteTargetLike {
  /** `<venue>[:<market>]:<ticker>`；回填到 `QuoteRow.instrumentId`。 */
  readonly instrumentId: string;
  /** 这一批所属的 venue（facet 已按它分组）。 */
  readonly venue: string;
  /** 源侧 ticker。 */
  readonly ticker: string;
  /** 规范市场键；同一 venue 多市场时用它。 */
  readonly market?: MarketKey;
}

/** TODO: 换成本源的真实单次上限。 */
const BATCH_LIMIT = 50;

/** 上游一行 → 契约行。`instrumentId` 原样回填调用方给的那一个。 */
function toRow(raw: unknown, target: QuoteTargetLike): QuoteRow | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const row = raw as Record<string, unknown>;
  const price = row['price'];
  if (typeof price !== 'number' || !Number.isFinite(price)) return undefined;
  const timestamp = typeof row['time'] === 'number' ? row['time'] : Date.now();
  return {
    instrumentId: target.instrumentId,
    price,
    timestamp,
    ...(typeof row['prev_close'] === 'number' ? { prevClose: row['prev_close'] } : {}),
    // 非基础字段进 cells；caps.fields 没声明的字段会被核心丢弃。
    cells: {
      ...(typeof row['turnover'] === 'number' ? { turnover: row['turnover'] } : {}),
      ...(typeof row['pe'] === 'number' ? { pe: row['pe'] } : {}),
    },
  };
}

/** 按上游上限切批；核心不会替你切。 */
function batchesOf(targets: readonly QuoteTargetLike[]): readonly (readonly QuoteTargetLike[])[] {
  const out: QuoteTargetLike[][] = [];
  for (let at = 0; at < targets.length; at += BATCH_LIMIT) out.push(targets.slice(at, at + BATCH_LIMIT));
  return out;
}

/** 报价切面。 */
export function quoteOf(): QuoteFacet {
  return {
    caps: {
      // batch 是上游单次真实上限；fields 只写真正能填的额外字段。
      batch: BATCH_LIMIT,
      fields: ['turnover', 'pe'],
    },
    async quote(targets: readonly QuoteTargetLike[], port: EgressPort): Promise<QuoteBatch> {
      const rows: QuoteRow[] = [];
      const missing: string[] = [];
      for (const batch of batchesOf(targets)) {
        const tickers = batch.map((target) => target.ticker);
        // TODO: 换成真实端点与参数名。
        const url = `https://api.example.com/quotes?ids=${tickers.map(encodeURIComponent).join(',')}`;
        const { status, body } = await port.fetchJson(url);
        if (status === 429) {
          // 暂时性失败要带 code，核心据此跳过 bars 兜底；字符串错误会被当成永久失败。
          throw Object.assign(new Error('rate limited'), { code: 'rate-limited' });
        }
        if (status !== 200) throw Object.assign(new Error(`HTTP ${status}`), { code: 'upstream-error' });

        const byTicker = new Map<string, unknown>();
        const list = Array.isArray((body as { data?: unknown }).data) ? (body as { data: unknown[] }).data : [];
        for (const raw of list) {
          if (typeof raw === 'object' && raw !== null) {
            const ticker = (raw as Record<string, unknown>)['symbol'];
            if (typeof ticker === 'string') byTicker.set(ticker, raw);
          }
        }
        for (const target of batch) {
          const raw = byTicker.get(target.ticker);
          const row = raw === undefined ? undefined : toRow(raw, target);
          if (row === undefined) missing.push(target.instrumentId);
          else rows.push(row);
        }
      }
      return { rows, asOf: Date.now(), ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
