import { expect, it, vi } from 'vitest';
import { futuManifests } from '../src/shared/manifest.ts';
import { createFutuClient } from '../src/host/client.ts';
import { responseFrame } from '../src/host/frame.ts';
import { Writer, fieldsOf, bytesField, numberField } from '../src/host/proto.ts';

function setup(channel: 'orderbook' | 'trades', response: Writer, denied = false) {
  const stream = futuManifests()[0]!.facets.stream!;
  const signal = new AbortController().signal;
  const replies = [
    responseFrame({ cmd: 1001, body: new Writer().int(1, 0).finish() }),
    responseFrame({ cmd: 3001, body: denied ? new Writer().int(1, -1).string(2, '没有行情权限').finish() : new Writer().int(1, 0).finish() }),
    responseFrame({ cmd: channel === 'orderbook' ? 3012 : 3010, body: new Writer().int(1, 0).bytes(4, response.finish()).finish() }),
  ];
  const sent: Uint8Array[] = [];
  const close = vi.fn();
  const connect = () => stream.connect({
    signal, connKey: 'hk',
    specs: [{ key: 'k', series: { venue: 'futu.hk', family: 'stock', symbol: '700.HK', timeframe: '1m' }, channel }],
    port: {
      fetchJson: async () => { throw new Error('unexpected HTTP'); },
      openWebSocket: async () => ({ send: (data) => { sent.push(data); }, receive: async () => replies.shift()!, close }),
    },
  });
  return { connect, sent, close };
}

it('OpenD 订阅盘口，保留服务器时间、买卖方向与小数股，关闭会话', async () => {
  const { connect, sent, close } = setup('orderbook', new Writer()
    .bytes(2, new Writer().double(1, 11).int(2, 5).double(5, 5.5).finish())
    .bytes(3, new Writer().double(1, 10).int(2, 8).finish()).double(5, 1800000000));
  const driver = await connect();
  const sub = fieldsOf(bytesField(fieldsOf(sent[1]!.subarray(20)), 1)!);
  expect([2, 3, 4].map((n) => numberField(sub, n))).toEqual([2, 1, 0]);
  expect(await driver.frames[Symbol.asyncIterator]().next()).toMatchObject({ value: { key: 'k', payload: {
    asks: [{ price: 11, volume: 5.5 }], bids: [{ price: 10, volume: 8 }], asOf: 1800000000000,
  } } });
  await driver.close();
  expect(close).toHaveBeenCalledOnce();
});

it('OpenD 仅保留正常主动成交，同秒相邻的 64 位序号独立去重', async () => {
  const row = (byte: number, direction = 2, type = 1) => Uint8Array.from([
    16, byte, 128, 128, 128, 128, 128, 128, 16,
    ...new Writer().string(1, '2026-11-25 14:00:00').int(3, direction).double(4, 10).int(5, 100).int(8, type).finish(),
  ]);
  const { connect } = setup('trades', new Writer()
    .bytes(2, row(130, 3)).bytes(2, row(131, 1, 7))
    .bytes(2, row(128)).bytes(2, row(128)).bytes(2, row(129, 1)));
  const driver = await connect();
  const frames = driver.frames[Symbol.asyncIterator]();
  expect(await frames.next()).toMatchObject({ value: { payload: { side: 'sell', price: 10, amount: 100, timestamp: Date.UTC(2026, 10, 25, 6) } } });
  expect(await frames.next()).toMatchObject({ value: { payload: { side: 'buy' } } });
  await driver.close();
});

it('OpenD 拒绝订阅时释放连接并明确标记不覆盖', async () => {
  const { connect, close } = setup('trades', new Writer(), true);
  await expect(connect()).rejects.toMatchObject({ code: 'not-covered' });
  expect(close).toHaveBeenCalledOnce();
});

it('长连接在下一批行情之前按握手间隔串行发心跳', async () => {
  vi.useFakeTimers();
  const commands: number[] = [];
  const client = createFutuClient({
    openWebSocket: async () => ({
      send(data) { commands.push(new DataView(data.buffer, data.byteOffset).getUint32(8)); },
      async receive() {
        const cmd = commands.at(-1)!;
        const body = new Writer().int(1, 0).bytes(4, cmd === 1001 ? new Writer().int(5, 10).finish() : new Uint8Array()).finish();
        return responseFrame({ cmd, body });
      },
      close() {},
    }),
  });
  try {
    const read = await client.subscribe({ marketCode: 11, market: 'US', code: 'AAPL' }, 'trades');
    await read();
    vi.advanceTimersByTime(6000);
    await read();
    expect(commands).toEqual([1001, 3001, 3010, 1004, 3010]);
  } finally {
    client.close();
    vi.useRealTimers();
  }
});
