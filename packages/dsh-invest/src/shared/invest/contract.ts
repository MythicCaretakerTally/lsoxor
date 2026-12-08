// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 订阅 key 里的合约条款校验。
 *
 * 按 `family` 判**必填**，而不是只查「给了的字段形状对不对」：`future` 没有
 * expiry、`option` 没有 strike/right 时，Hub 的 `marketKey` 会抛一个原始 TypeError
 * —— 浏览器只能看到一条没有码的异常，而它其实是订阅参数错。
 *
 * 这条规则同时被旧的行情通道与新的 mux
 * 行情 kind 使用，所以放在 shared 而不是任一传输实现里：两边各写一份的结果是
 * 「旧通道接受、新通道拒绝」这种只在某条路径上出现的差异。
 *
 * @module dsh-invest/shared/invest/contract
 */

import type { ContractSpec, MarketFamily } from './identity.ts';

/**
 * 校验一个契约条款。
 * @param value - 原始 JSON 值。
 * @param family - 市场族；调用方已经把缺省补成 `spot`。
 * @returns `undefined` = 没给；`null` = 形状不合法；否则规整后的合约。
 */
export function contractOf(value: unknown, family: MarketFamily): ContractSpec | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const margin = row['margin'];
  if (margin !== 'linear' && margin !== 'inverse') return null;
  const settle = row['settle'];
  if (typeof settle !== 'string' || settle.trim() === '') return null;
  const expiry = row['expiry'];
  if (expiry !== undefined && (typeof expiry !== 'number' || !Number.isFinite(expiry))) return null;
  const strike = row['strike'];
  if (strike !== undefined && (typeof strike !== 'number' || !Number.isFinite(strike) || strike <= 0)) return null;
  const right = row['right'];
  if (right !== undefined && right !== 'call' && right !== 'put') return null;
  if (family === 'future' && expiry === undefined) return null;
  if (family === 'option' && (strike === undefined || right === undefined)) return null;
  return {
    margin,
    settle: settle.trim(),
    ...(expiry === undefined ? {} : { expiry }),
    ...(strike === undefined ? {} : { strike }),
    ...(right === undefined ? {} : { right }),
  };
}

/**
 * 把合约折成身份段。
 *
 * 字段顺序固定、缺省段留空：两个「内容相同但键序不同」的对象必须得到同一个身份，
 * 否则同一个市场会被开成两条上游订阅。
 * @param contract - 已规整的合约。
 * @returns 身份段；没有合约时为空串。
 */
export function contractIdentity(contract: ContractSpec | undefined): string {
  if (contract === undefined) return '';
  return [
    contract.margin,
    contract.settle,
    contract.expiry ?? '',
    contract.strike ?? '',
    contract.right ?? '',
  ].join(':');
}
