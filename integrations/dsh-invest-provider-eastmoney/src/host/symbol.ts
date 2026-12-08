/**
 * 东财代码归一化（venue 先行）。
 *
 * 每个市场一个 venue（`eastmoney.sh` / `.sz` / `.bj`），所以市场由 venue 决定；
 * 裸 6 位代码只校验它是否属于该市场的代码段，**不再跨市场猜**。显式 `sh`/`sz`
 * 前缀仍必须与 venue 的市场一致，否则会打出不存在的 secid。
 *
 * @module dsh-invest-provider-eastmoney/host/symbol
 */

import { venueDeclOf } from '../shared/descriptor.ts';

/** 东财的市场号：1 = 沪市，0 = 深市（北交所也走 0）。 */
export type EastmoneyMarket = 0 | 1;

/** 归一化结果。 */
export interface EastmoneySymbol {
  /** 裸 6 位代码。 */
  readonly code: string;
  /** 市场号。 */
  readonly market: EastmoneyMarket;
}

/** 显式前缀（大小写不敏感）。 */
const EXPLICIT = /^(sh|sz)(\d{6})$/;

/** 裸 6 位代码。 */
const BARE = /^\d{6}$/;

/**
 * venue → secid 市场号。
 * @param venue - `eastmoney.<exchange>.<type>`。
 * @returns 市场号；不认识的 venue 为 undefined。
 */
export function marketOfVenue(venue: string): EastmoneyMarket | undefined {
  return venueDeclOf(venue)?.market;
}

/**
 * venue 的品种 + 交易所 → 允许的代码段。
 * @param venue - venue id。
 * @returns 前缀白名单；不认识的 venue 为空。
 */
function segmentsOf(venue: string): readonly string[] {
  const decl = venueDeclOf(venue);
  if (decl === undefined) return [];
  if (decl.marketType === 'etf') return decl.exchange === 'sh' ? ['5'] : ['15', '16', '18'];
  if (decl.exchange === 'sh') return ['6', '11'];
  if (decl.exchange === 'bj') return ['4', '8', '920'];
  return ['0', '2', '3', '12', '13'];
}

/**
 * 把用户写法折成东财的 `(market, code)`。
 *
 * 市场由 venue 决定；品种决定代码段；显式 `sh`/`sz` 前缀仍必须与市场一致。
 * @param venue - `eastmoney.<exchange>.<type>`。
 * @param raw - `600519` / `SH600519` / `sh510050` / `sz159915`。
 * @returns 归一化结果；venue 不认识、代码段不属于该品种、或前缀与市场冲突时为 undefined。
 */
export function eastmoneySymbolOf(venue: string, raw: string): EastmoneySymbol | undefined {
  const decl = venueDeclOf(venue);
  if (decl === undefined) return undefined;
  const text = raw.trim().toLowerCase();
  const explicit = EXPLICIT.exec(text);
  const code = explicit !== null ? explicit[2]! : text;
  if (!BARE.test(code)) return undefined;
  if (explicit !== null) {
    const prefix = explicit[1]!;
    if ((prefix === 'sh' ? 1 : 0) !== decl.market) return undefined;
  }
  if (!segmentsOf(venue).some((segment) => code.startsWith(segment))) return undefined;
  return { code, market: decl.market };
}

/**
 * 跨 venue 的详情路径用：从裸代码推断（不指定 venue）。
 *
 * detail 认的是「目标标的」而非本 venue 自己的市场（tencent/sse/szse 上的
 * A 股/场内基金），所以它拿不到东财的 venue；显式 `sh`/`sz` 前缀仍必须与
 * 推断出的市场一致。
 * @param raw - 裸代码或带前缀的代码。
 * @returns 归一化结果；代码段不认识或前缀冲突时为 undefined。
 */
export function eastmoneySymbolOfAny(raw: string): EastmoneySymbol | undefined {
  const text = raw.trim().toLowerCase();
  const explicit = EXPLICIT.exec(text);
  const code = explicit !== null ? explicit[2]! : text;
  if (!BARE.test(code)) return undefined;
  const venue = (['eastmoney.sh.etf', 'eastmoney.sz.etf', 'eastmoney.sh.stock', 'eastmoney.bj.stock', 'eastmoney.sz.stock'] as const)
    .find((candidate) => segmentsOf(candidate).some((segment) => code.startsWith(segment)));
  if (venue === undefined) return undefined;
  const market = venueDeclOf(venue)!.market;
  if (explicit !== null) {
    const prefix = explicit[1]!;
    if ((prefix === 'sh' ? 1 : 0) !== market) return undefined;
  }
  return { code, market };
}

/**
 * 目录里的 `f13`(市场号)→ 是否我们能用的那一半。
 * @param raw - 上游字段。
 * @returns 市场号，或 undefined。
 */
export function marketOfField(raw: unknown): EastmoneyMarket | undefined {
  if (raw === 1 || raw === '1') return 1;
  if (raw === 0 || raw === '0') return 0;
  return undefined;
}
