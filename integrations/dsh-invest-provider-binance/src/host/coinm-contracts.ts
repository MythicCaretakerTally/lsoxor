/**
 * 币本位合约的每张面值（USD）。
 *
 * dapi 的深度与最优买卖档给的是**张**，面板契约要的是**币**：`张 × 面值 / 价格`。
 * 面值只在 `dapi/exchangeInfo` 里，按 TTL 缓存（一张表覆盖全部合约，一次请求就够）。
 *
 * @module dsh-invest-provider-binance/host/coinm-contracts
 */

import type { EgressPort } from 'dsh-invest';
import { COINM_BASE } from '../shared/descriptor.ts';

const TTL_MS = 10 * 60_000;

let cached: { readonly at: number; readonly sizes: ReadonlyMap<string, number> } | undefined;

/** 清掉面值缓存（测试用；生产按 TTL 失效）。 */
export function clearCoinmContractSizesCache(): void {
  cached = undefined;
}

/** 读一个对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 读全部币本位合约的每张面值。
 *
 * 读不到就抛：调用方宁可让这条订阅可重试地失败，也不要把「张」当「币」画出来。
 * @param port - 宿主出站面。
 * @param now - 时钟（测试注入）。
 * @returns DAPI 合约符号（大写）→ 每张 USD 面值。
 */
export async function coinmContractSizes(port: EgressPort, now = Date.now()): Promise<ReadonlyMap<string, number>> {
  if (cached !== undefined && now - cached.at < TTL_MS) return cached.sizes;
  const response = await port.fetchJson(`${COINM_BASE}/dapi/v1/exchangeInfo`);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`币本位 exchangeInfo HTTP ${response.status}`);
  }
  const body = recordOf(response.body);
  const rows = body !== undefined && Array.isArray(body['symbols']) ? body['symbols'] : [];
  const sizes = new Map<string, number>();
  for (const raw of rows) {
    const row = recordOf(raw);
    if (row === undefined || typeof row['symbol'] !== 'string') continue;
    const size = Number(row['contractSize']);
    if (Number.isFinite(size) && size > 0) sizes.set(row['symbol'].toUpperCase(), size);
  }
  if (sizes.size === 0) throw new Error('币本位 exchangeInfo 没有合约面值。');
  cached = { at: now, sizes };
  return sizes;
}
