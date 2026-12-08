/**
 * 用例的公共夹具:假的出站面 + Gamma 市场记录。
 *
 * 不触网:每个用例自己决定 URL → 响应。`calls` 记录请求过的 URL,用来断言
 * 「缓存有没有命中」「窗口切了几片」这类**请求次数**上的契约。
 */

import type { EgressPort } from 'dsh-invest';

/** 一次响应。 */
export interface FakeResponse {
  readonly status: number;
  readonly body: unknown;
}

/** 记过账的出站面。 */
export interface RecordedPort extends EgressPort {
  readonly calls: string[];
}

/**
 * 造一个假的出站面。
 * @param handler - URL → 响应(可以是抛错,模拟网络失败)。
 * @returns 带 `calls` 的出站面。
 */
export function portOf(handler: (url: string) => FakeResponse): RecordedPort {
  const calls: string[] = [];
  return {
    calls,
    async fetchJson(url: string) {
      calls.push(url);
      return handler(url);
    },
  };
}

/** 两个 CLOB token id(YES / NO)。 */
export const YES_TOKEN = '54533043819946592547517511176940999955633860128497669742211153063842200957669';
export const NO_TOKEN = '87854174148074652060467921081181402357467303721471806610111179101805869578687';

/**
 * 一条 Gamma 市场记录(字段名与上游一致)。
 * @param overrides - 覆盖任意字段。
 * @returns 记录。
 */
export function gammaMarket(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '559652',
    question: 'Will Gavin Newsom win the 2028 Democratic presidential nomination?',
    slug: 'will-gavin-newsom-win-the-2028-democratic-presidential-nomination-568',
    outcomes: '["Yes", "No"]',
    outcomePrices: '["0.1025", "0.8975"]',
    clobTokenIds: JSON.stringify([YES_TOKEN, NO_TOKEN]),
    closed: false,
    active: true,
    enableOrderBook: true,
    acceptingOrders: true,
    endDate: '2028-11-08T04:59:00Z',
    volumeNum: 28758258.43,
    volume24hr: 12475.37,
    liquidityNum: 488929.94,
    oneDayPriceChange: 0.0025,
    orderPriceMinTickSize: 0.001,
    description: 'This market will resolve to "Yes" if Gavin Newsom wins the 2028 Democratic nomination.',
    ...overrides,
  };
}

/**
 * 造一批 Gamma 市场记录。
 * @param count - 条数。
 * @param idOf - 第 i 条的 id。
 * @returns 记录数组。
 */
export function gammaMarkets(count: number, idOf: (index: number) => string = (index) => String(1000 + index)): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => gammaMarket({
    id: idOf(index),
    question: `Market #${String(index)}`,
  }));
}

/**
 * 一段概率点(`{t,p}`,秒)。
 * @param startSeconds - 起点(秒)。
 * @param endSeconds - 终点(秒,含)。
 * @param stepSeconds - 采样步长(秒)。
 * @param priceOf - 时刻 → 概率;缺省 0.5。
 * @returns 点。
 */
export function pricePoints(
  startSeconds: number,
  endSeconds: number,
  stepSeconds: number,
  priceOf: (seconds: number) => number = () => 0.5,
): { t: number; p: number }[] {
  const out: { t: number; p: number }[] = [];
  for (let t = startSeconds; t <= endSeconds; t += stepSeconds) out.push({ t, p: priceOf(t) });
  return out;
}

/**
 * 从 URL 里读一个查询参数。
 * @param url - 请求 URL。
 * @param name - 参数名。
 * @returns 值或 undefined。
 */
export function queryOf(url: string, name: string): string | undefined {
  return new URL(url).searchParams.get(name) ?? undefined;
}
