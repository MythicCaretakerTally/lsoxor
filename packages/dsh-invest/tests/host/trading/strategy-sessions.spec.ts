// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordStrategySession } from '../../../src/host/trading/strategy-sessions.ts';
import { createTradingStores } from '../../../src/host/trading/trading-stores.ts';
import { parseStrategy } from '../../../src/shared/trading/index.ts';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-strategy-sessions-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** 建一个只有一条策略的工作区，返回策略集合。 */
async function strategiesWithOne() {
  const stores = createTradingStores({ root });
  const parsed = parseStrategy({ id: 's1', name: '动量', slug: 'momentum' });
  if (!parsed.ok) throw new Error(parsed.message);
  await stores.strategies.create(parsed.value, 0);
  return stores.strategies;
}

describe('策略 → 执行会话索引', () => {
  it('按创建顺序写进 strategies.json，重复记同一条不追加', async () => {
    const strategies = await strategiesWithOne();

    await expect(recordStrategySession(strategies, 's1', 'es_a')).resolves.toBe(true);
    await expect(recordStrategySession(strategies, 's1', 'es_b')).resolves.toBe(true);
    await expect(recordStrategySession(strategies, 's1', 'es_a')).resolves.toBe(true);

    expect((await strategies.read()).items[0]?.executorSessionIds).toEqual(['es_a', 'es_b']);
    const body = JSON.parse(await readFile(join(root, 'strategies.json'), 'utf8')) as {
      strategies: Array<{ executorSessionIds?: readonly string[] }>;
    };
    expect(body.strategies[0]?.executorSessionIds).toEqual(['es_a', 'es_b']);
  });

  it('策略不存在时返回 false，不建文件也不告警', async () => {
    const stores = createTradingStores({ root });
    const warnings: string[] = [];

    await expect(recordStrategySession(stores.strategies, 'missing', 'es_a', (message) => warnings.push(message))).resolves.toBe(false);
    expect(warnings).toEqual([]);
    await expect(readFile(join(root, 'strategies.json'), 'utf8')).rejects.toThrow();
  });
});
