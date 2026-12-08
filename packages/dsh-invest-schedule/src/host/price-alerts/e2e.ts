// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * e2e 的确定性行情源：只有 `DSH_E2E_PRICE_ALERT=1` 的隔离 DSH 才会构造它。
 *
 * 生产分支永不进入；它让价格预警故事不依赖公网、也不依赖真实波动：read 播种 99，
 * 订阅后发一根 101 的收盘 bar 穿过 100。
 *
 * @module dsh-invest-schedule/host/price-alerts/e2e
 */

import type { InvestMarketWatch, InvestMarketWatchBar, InvestMarketWatchEvent, InvestMarketWatchSubject } from 'dsh-invest';

function bar(time: number, close: number): InvestMarketWatchBar {
  return { time, open: close, high: close, low: close, close };
}

/** 让播种 bar 与订阅周期对齐：1h 预警也能拿到两根已收盘。 */
function timeframeMs(timeframe: InvestMarketWatchSubject['timeframe']): number {
  if (timeframe === '1h') return 60 * 60_000;
  if (timeframe === '30m') return 30 * 60_000;
  if (timeframe === '15m') return 15 * 60_000;
  if (timeframe === '5m') return 5 * 60_000;
  return 60_000;
}

/** 造一个 e2e 假行情面。 */
export function createE2eMarketWatch(): InvestMarketWatch {
  return {
    async read(subject) {
      const now = Date.now();
      const step = timeframeMs(subject.timeframe);
      return { bars: [bar(now - 3 * step, 98), bar(now - 2 * step, 99)], asOf: now };
    },
    supports(_subject: InvestMarketWatchSubject) {
      return { ok: true };
    },
    subscribe(subject, onEvent) {
      const timer = setTimeout(() => {
        const event: InvestMarketWatchEvent = {
          subject,
          bar: bar(Date.now(), 101),
          closed: true,
          transport: 'polling',
        };
        onEvent(event);
      }, 400);
      (timer as { unref?: () => void }).unref?.();
      return {
        stop() { clearTimeout(timer); },
        transport: () => 'polling' as const,
      };
    },
  };
}
