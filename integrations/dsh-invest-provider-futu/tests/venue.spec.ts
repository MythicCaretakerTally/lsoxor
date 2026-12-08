// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { HistoryQuery, SocketLike } from 'dsh-invest';
import { responseFrame } from '../src/host/frame.ts';
import { Writer } from '../src/host/proto.ts';
import { futuHistoryFacet } from '../src/host/venue.ts';

const NOW = Date.UTC(2026, 10, 25, 6, 0);

/** 一条 KLine 的 protobuf。 */
function kl(time: string, close: number): Uint8Array {
  return new Writer()
    .string(1, time)
    .int(2, 0)
    .double(3, close + 1)
    .double(4, close)
    .double(5, close - 1)
    .double(6, close)
    .int(8, 100)
    .finish();
}

function historyResponse(rows: Uint8Array[]): Uint8Array {
  const s2c = new Writer().bytes(2, rows[0]!).bytes(2, rows[1]!).finish();
  return new Writer().int(1, 0).bytes(4, s2c).finish();
}

function fakeOpener(frames: Uint8Array[]) {
  const queue = [...frames];
  const socket: SocketLike = {
    send() { /* 不校验请求体：帧编解码有独立用例 */ },
    async receive() {
      const next = queue.shift();
      if (next === undefined) throw new Error('没有更多帧');
      return next;
    },
    close() { /* noop */ },
  };
  return async (): Promise<SocketLike> => socket;
}

const query = (symbol = '700.HK', timeframe: HistoryQuery['series']['timeframe'] = '1h'): HistoryQuery => ({
  series: { venue: 'futu.hk', family: 'stock', symbol, timeframe },
  from: NOW - 3_600_000,
  to: NOW,
  limit: 2,
});

describe('futuHistoryFacet', () => {
  it('初始化后解析 KLine，按窗口裁并留尾部', async () => {
    const opener = fakeOpener([
      responseFrame({ cmd: 1001, body: new Writer().int(1, 0).finish() }),
      responseFrame({ cmd: 3103, body: historyResponse([kl('2026-11-25 13:00:00', 10), kl('2026-11-25 14:00:00', 11)]) }),
    ]);
    const facet = futuHistoryFacet({ openWebSocket: opener, now: () => NOW });
    const page = await facet.fetch(query(), {} as never);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 10, 25, 5, 0),
      Date.UTC(2026, 10, 25, 6, 0),
    ]);
  });

  it('没有 openWebSocket 的部署是 not-covered', async () => {
    const facet = futuHistoryFacet({ now: () => NOW });
    await expect(facet.fetch(query(), {} as never)).rejects.toMatchObject({ notCovered: true });
    expect(facet.classifyError!(new Error('x'))).toBeUndefined();
  });

  it('retType != 0 抛可分类错误', async () => {
    const opener = fakeOpener([
      responseFrame({ cmd: 1001, body: new Writer().int(1, 0).finish() }),
      responseFrame({ cmd: 3103, body: new Writer().int(1, -1).string(2, '没有权限').finish() }),
    ]);
    const facet = futuHistoryFacet({ openWebSocket: opener, now: () => NOW });
    await expect(facet.fetch(query(), {} as never)).rejects.toThrow(/没有权限/);
  });
});
