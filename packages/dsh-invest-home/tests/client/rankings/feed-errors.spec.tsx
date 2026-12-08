// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 榜单失败的文案：宿主失败是 `{ code, message, retryable }` 的普通对象，不是 Error。
 * 这里钉住「把宿主那句可读的说明原样交给用户」，以及数据面/连接断开时不再吐
 * 「数据面未就绪」这种内部词。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { useRankingFeed, type RankingFeed } from '../../../src/client/rankings/feed.ts';
import type { RankingEntry } from '../../../src/client/rankings/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;
let latest: RankingFeed | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  latest = undefined;
});

const ENTRY: RankingEntry = {
  id: 'demo:rows',
  label: { zh: '榜', en: 'Board' },
  category: 'a-share',
  dataset: { id: 'demo:rows' },
  itemsPath: 'items',
  row: { idPath: 'id', namePath: 'name' },
  columns: [{ key: 'c', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent' }],
};

interface Fake {
  readonly api: InvestDataApi;
  fail(error: unknown): void;
  down(): void;
}

function makeData(): Fake {
  let onError: ((error: unknown) => void) | undefined;
  let onStatus: ((value: string) => void) | undefined;
  const subscribe = vi.fn((
    _dataset: string,
    _params: unknown,
    _next: unknown,
    failure?: (error: unknown) => void,
    status?: (value: string) => void,
  ) => {
    onError = failure;
    onStatus = status;
    status?.('live');
    return vi.fn();
  });
  return {
    api: {
      subscribe: subscribe as unknown as InvestDataApi['subscribe'],
      refresh: vi.fn(),
      peek: vi.fn(),
      scene: {
        subscribe: subscribe as unknown as InvestDataApi['subscribe'],
        refresh: vi.fn(),
        peek: vi.fn(),
      },
      status: () => 'live' as const,
    },
    fail(error) { onError?.(error); },
    down() { onStatus?.('down'); },
  };
}

function Probe(props: { data: InvestDataApi }): ReactElement {
  const feed = useRankingFeed({ data: props.data, entry: ENTRY, active: true });
  latest = feed;
  return createElement('span', null, feed.state.status);
}

describe('榜单失败的文案', () => {
  it('宿主给普通对象时，原样显示那句可读说明', async () => {
    const fake = makeData();
    mounted = mount(createElement(Probe, { data: fake.api }));
    await flush(() => {
      fake.fail({
        code: 'rate-limited',
        message: '东方财富接口正在退避（push2.eastmoney.com 疑似限流/风控），约 9 秒后自动重试。',
        retryable: true,
      });
    });
    expect(latest?.state).toMatchObject({
      status: 'error',
      code: 'rate-limited',
      message: '东方财富接口正在退避（push2.eastmoney.com 疑似限流/风控），约 9 秒后自动重试。',
    });
  });

  it('数据面断开时说「行情源暂时不可用」，不说「数据面未就绪」', async () => {
    const fake = makeData();
    mounted = mount(createElement(Probe, { data: fake.api }));
    await flush(() => { fake.down(); });
    expect(latest?.state).toMatchObject({ status: 'error' });
    const message = latest?.state.status === 'error' ? latest.state.message : '';
    expect(message).toContain('行情源暂时不可用');
    expect(message).not.toContain('数据面未就绪');
  });
});
