// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, SocketLike, VenueManifest } from 'dsh-invest';
import { responseFrame } from '../src/host/frame.ts';
import { Writer, bytesField, fieldsOf, numberField } from '../src/host/proto.ts';
import { futuManifests } from '../src/shared/manifest.ts';

interface SeedRow {
  readonly market: number;
  readonly code: string;
  readonly name: string;
  readonly delisting?: boolean;
}

/** 一段 `Qot_GetStaticInfo.Response`。 */
function staticInfoResponse(rows: readonly SeedRow[]): Uint8Array {
  let s2c = new Writer();
  for (const row of rows) {
    const security = new Writer().int(1, row.market).string(2, row.code).finish();
    const basic = new Writer()
      .bytes(1, security)
      .int(2, 1)
      .int(3, 100)
      .int(4, 3)
      .string(5, row.name)
      .string(6, '2000-01-01')
      .int(7, row.delisting === true ? 1 : 0)
      .finish();
    s2c = s2c.bytes(1, new Writer().bytes(1, basic).finish());
  }
  return new Writer().int(1, 0).bytes(4, s2c.finish()).finish();
}

function fakeOpener(payload: Uint8Array) {
  const sent: Uint8Array[] = [];
  const queue: Uint8Array[] = [
    responseFrame({ cmd: 1001, body: new Writer().int(1, 0).finish() }),
    responseFrame({ cmd: 3202, body: payload }),
  ];
  const socket: SocketLike = {
    send(bytes) { sent.push(bytes); },
    async receive() {
      const next = queue.shift();
      if (next === undefined) throw new Error('没有更多帧');
      return next;
    },
    close() { /* noop */ },
  };
  return { opener: async (): Promise<SocketLike> => socket, sent };
}

function portOf(opener: (url: string) => Promise<SocketLike>): EgressPort {
  return { fetchJson() { throw new Error('目录不该走 HTTP'); }, openWebSocket: opener };
}

function manifestOf(id: string): VenueManifest {
  const manifest = futuManifests().find((one) => one.id === id);
  if (manifest === undefined) throw new Error(`没有 ${id}`);
  return manifest;
}

/** 请求帧的 C2S 字段。 */
function requestOf(frame: Uint8Array): { cmd: number; market?: number; secType?: number } {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const c2s = bytesField(fieldsOf(frame.subarray(20)), 1);
  const fields = c2s === undefined ? [] : fieldsOf(c2s);
  return { cmd: view.getUint32(8, false), market: numberField(fields, 1), secType: numberField(fields, 2) };
}

describe('Futu 目录', () => {
  it('按 market + secType 拉全市场，写成 venue 后缀', async () => {
    const { opener, sent } = fakeOpener(staticInfoResponse([
      { market: 1, code: '00700', name: '腾讯控股' },
      { market: 1, code: '09988', name: '阿里巴巴-W' },
    ]));
    const rows = await manifestOf('futu.hk').facets.catalog!.list('stock', portOf(opener));
    expect(rows).toEqual([
      { ticker: '00700.HK', description: '腾讯控股', type: 'stock' },
      { ticker: '09988.HK', description: '阿里巴巴-W', type: 'stock' },
    ]);
    expect(requestOf(sent[1]!)).toEqual({ cmd: 3202, market: 1, secType: 3 });
  });

  it('退市行不进目录', async () => {
    const { opener } = fakeOpener(staticInfoResponse([
      { market: 11, code: 'AAPL', name: 'Apple' },
      { market: 11, code: 'OLD', name: 'Old Co', delisting: true },
    ]));
    const rows = await manifestOf('futu.us').facets.catalog!.list('stock', portOf(opener));
    expect(rows.map((row) => row.ticker)).toEqual(['AAPL.US']);
  });

  it('四个 venue 用各自的市场号', async () => {
    const expected: Readonly<Record<string, number>> = {
      'futu.hk': 1, 'futu.us': 11, 'futu.sh': 21, 'futu.sz': 22,
    };
    for (const [id, market] of Object.entries(expected)) {
      const { opener, sent } = fakeOpener(staticInfoResponse([{ market, code: '000001', name: 'x' }]));
      const rows = await manifestOf(id).facets.catalog!.list('stock', portOf(opener));
      expect(rows).toHaveLength(1);
      expect(requestOf(sent[1]!).market).toBe(market);
    }
  });

  it('没有本机 WebSocket 出站时明确失败', async () => {
    const port: EgressPort = { fetchJson() { throw new Error('目录不该走 HTTP'); } };
    await expect(manifestOf('futu.hk').facets.catalog!.list('stock', port))
      .rejects.toThrow(/WebSocket/);
  });

  it('目录行都过得了 venue 的 symbols.matches', async () => {
    const { opener } = fakeOpener(staticInfoResponse([
      { market: 1, code: '00700', name: '腾讯控股' },
      { market: 1, code: 'BRK.B', name: '伯克希尔' },
    ]));
    const manifest = manifestOf('futu.hk');
    const grammar = manifest.markets[0]!.symbols;
    const accepts = typeof grammar === 'object' && 'matches' in grammar ? grammar.matches : () => false;
    const rows = await manifest.facets.catalog!.list('stock', portOf(opener));
    for (const row of rows) {
      expect(row.ticker.trim()).toBe(row.ticker);
      expect(accepts(row.ticker)).toBe(true);
      expect(row.description?.trim()).not.toBe('');
    }
  });
});
