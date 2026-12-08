// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createSseEtfDriver } from '../src/host/lake.ts';

/*
 * 驱动只实现日线，所以必须**声明**只有 1d：市场元数据从 timeframes 生成，
 * 漏声明时界面会给出 1m/1h 的下载，选中即 fatal。
 */
describe('sse 湖驱动的能力声明', () => {
  const driver = createSseEtfDriver(async () => {
    throw new Error('能力声明的用例不该发请求');
  }, () => Date.now());

  it('湖日历把周末与休市日标成 closed', () => {
    // 2026-10-03 是周六、2026-10-01 是国庆；不列出来时日线下载会永远差这些天。
    expect(driver.calendar?.holidays).toContain('2026-10-03');
    expect(driver.calendar?.holidays).toContain('2026-10-01');
    expect(driver.calendar?.holidays).not.toContain('2026-10-08');
  });

  it('只声明日线', () => {
    expect(driver.timeframes).toEqual(['1d']);
  });

  it('非日线的请求在驱动入口就被拒绝', async () => {
    await expect(driver.fetchBars({
      venue: 'sse',
      marketType: 'etf',
      symbol: '510300',
      kind: 'trade',
      tf: '1h',
      from: 0,
      to: 1,
      limit: 10,
    } as never)).rejects.toThrow(/日线/);
  });
});
