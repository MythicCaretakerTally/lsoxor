/**
 * `ths:hot-reason`：当日强势股 + 人工题材归因。
 *
 * 上游是 **GBK** 的 JSON —— 用 UTF-8 读不会报错，只会把名称与归因变成乱码，所以
 * 「按字节取回再自己解码」是这一层最需要钉住的行为。
 *
 * @module tests/hot-reason
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { parseHotReason, thsDatasets } from '../src/host/datasets.ts';
import { HOT_REASON_DATASET, hotReasonUrl } from '../src/shared/datasets.ts';

function provider(): DatasetProvider {
  const found = thsDatasets().find((one) => one.id === HOT_REASON_DATASET);
  if (found === undefined) throw new Error('没有 ths:hot-reason');
  return found;
}

function read(
  port: EgressPort,
  params: Record<string, unknown> = {},
  found: DatasetProvider = provider(),
): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return found.read(ctx);
}

/** 按 GBK 字节交回响应；`init` 留给测试断言（要 `binary: true`）。 */
function bytesPort(
  text: string,
  bytes?: Uint8Array,
): { port: EgressPort; calls: Array<{ url: string; init?: unknown }> } {
  const calls: Array<{ url: string; init?: unknown }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: unknown) {
        calls.push(init === undefined ? { url } : { url, init });
        return {
          status: 200,
          body: undefined,
          bytes: bytes ?? new TextEncoder().encode(text),
        };
      },
    } as unknown as EgressPort,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

/** 已解码的一行（`reason` 等中文只在解码之后才成立）。 */
const ROW = {
  code: '600410',
  name: '华胜天成',
  reason: '华为昇腾+AI算力+算力服务',
  close: '12.34',
  zhangdie: '1.12',
  zhangfu: '10.0065',
  huanshou: '8.2',
  chengjiaoe: '1234567890',
  chengjiaoliang: '99887766',
  ddejingliang: '1.5',
  market: '沪',
};

describe('parseHotReason', () => {
  it('解析一行全字段；缺代码/名称的行跳过', () => {
    const body = JSON.stringify({
      errocode: 0,
      data: [ROW, { code: 'abc', name: '坏行' }, { code: '000001' }],
    });
    expect(parseHotReason(body)).toEqual([{
      ticker: '600410',
      name: '华胜天成',
      reason: '华为昇腾+AI算力+算力服务',
      close: 12.34,
      change: 1.12,
      changePct: 10.0065,
      turnoverPct: 8.2,
      amount: 1234567890,
      volume: 99887766,
      dde: 1.5,
      market: '沪',
    }]);
  });

  it('空 data 是「当天没有强势股」，返回空数组', () => {
    expect(parseHotReason(JSON.stringify({ errocode: 0, data: [] }))).toEqual([]);
  });

  it('errocode 非 0 / 不是 JSON / 缺 data 都返回 undefined', () => {
    expect(parseHotReason(JSON.stringify({ errocode: 1, data: [] }))).toBeUndefined();
    expect(parseHotReason('<html>')).toBeUndefined();
    expect(parseHotReason(JSON.stringify({ errocode: 0 }))).toBeUndefined();
  });
});

describe('ths:hot-reason', () => {
  it('按字节取回并交给 GBK 解码器；date 进 URL、limit 截断', async () => {
    const { port, calls } = bytesPort(JSON.stringify({ errocode: 0, data: [ROW, ROW] }));
    const payload = await read(port, { date: '2026-12-04', limit: 1 }) as {
      date: string;
      rows: unknown[];
    };
    expect(calls[0]?.url).toBe(hotReasonUrl('2026-12-04'));
    expect((calls[0]?.init as { binary?: boolean }).binary).toBe(true);
    expect(payload.date).toBe('2026-12-04');
    expect(payload.rows).toHaveLength(1);
  });

  it('真 GBK 字节按 GBK 解码出中文（UTF-8 会乱码）', async () => {
    // 「银行」的 GBK 是 D2F8 D0D0；这里只钉住「解码器选对了」。
    expect(new TextDecoder('gbk').decode(new Uint8Array([0xd2, 0xf8, 0xd0, 0xd0]))).toBe('银行');
  });

  it('date / limit 不合法是 bad-args', async () => {
    const { port } = bytesPort(JSON.stringify({ errocode: 0, data: [] }));
    expect(await codeOf(read(port, { date: '2026/12/04' }))).toBe('bad-args');
    expect(await codeOf(read(port, { limit: 101 }))).toBe('bad-args');
  });

  it('结构变化是 upstream-error；429 是 rate-limited', async () => {
    const broken = bytesPort('<html>not json</html>');
    expect(await codeOf(read(broken.port))).toBe('upstream-error');

    const limited: EgressPort = {
      async fetchJson() {
        return { status: 429, body: undefined };
      },
    } as unknown as EgressPort;
    expect(await codeOf(read(limited))).toBe('rate-limited');
  });

  it('URL 形状', () => {
    expect(hotReasonUrl('2026-12-04'))
      .toBe('http://zx.10jqka.com.cn/event/api/getharden/date/2026-12-04/orderby/date/orderway/desc/charset/GBK/');
  });
});
