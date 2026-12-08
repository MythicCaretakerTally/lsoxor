// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { HistoryQuery, SocketLike } from 'dsh-invest';
import { responseFrame } from '../src/host/frame.ts';
import { Writer } from '../src/host/proto.ts';
import { futuHistoryFacet } from '../src/host/venue.ts';

const NOW = Date.UTC(2026, 10, 25, 6, 0);

const query: HistoryQuery = {
  series: { venue: 'futu.hk', family: 'stock', symbol: '700.HK', timeframe: '1h' },
  from: NOW - 3_600_000,
  to: NOW,
  limit: 1,
};

/** 一次成功会话要的两帧：初始化 + 一根 K 线。 */
function okSocket(): SocketLike {
  const queue = [
    responseFrame({ cmd: 1001, body: new Writer().int(1, 0).finish() }),
    responseFrame({
      cmd: 3103,
      body: new Writer()
        .int(1, 0)
        .bytes(4, new Writer()
          .bytes(2, new Writer()
            .string(1, '2026-11-25 14:00:00')
            .int(2, 0)
            .double(3, 11)
            .double(4, 10)
            .double(5, 9)
            .double(6, 10)
            .finish())
          .finish())
        .finish(),
    }),
  ];
  return {
    send() { /* 请求体有独立用例 */ },
    async receive() {
      const next = queue.shift();
      if (next === undefined) throw new Error('没有更多帧');
      return next;
    },
    close() { /* noop */ },
  };
}

describe('OpenD 连接的生命周期', () => {
  it('首次连接失败后下一次会重连，不沿用上一次的失败', async () => {
    let attempts = 0;
    const facet = futuHistoryFacet({
      now: () => NOW,
      openWebSocket: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('WebSocket 连接失败');
        return okSocket();
      },
    });

    await expect(facet.fetch(query, {} as never)).rejects.toThrow('WebSocket 连接失败');
    const page = await facet.fetch(query, {} as never);
    expect(attempts).toBe(2);
    expect(page.bars).toHaveLength(1);
  });

  it('连接失败不留下未消费的拒绝', async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown): void => { rejections.push(reason); };
    process.on('unhandledRejection', onRejection);
    try {
      const facet = futuHistoryFacet({
        now: () => NOW,
        openWebSocket: async () => { throw new Error('WebSocket 连接失败'); },
      });
      await expect(facet.fetch(query, {} as never)).rejects.toThrow('WebSocket 连接失败');
      // 未消费的拒绝在微任务队列清空后才上报，等一拍再判定。
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    expect(rejections).toEqual([]);
  });
});
