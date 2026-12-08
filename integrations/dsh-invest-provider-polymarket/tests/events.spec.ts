import { describe, expect, it } from 'vitest';
import { parseEventPage, parsePredictionEvent, walkPredictionEvents } from '../src/host/events.ts';
import { gammaMarket, portOf } from './helpers.ts';

describe('parsePredictionEvent', () => {
  it('任何带 market 的事件都收,不再要求 negRisk 与 3 个 market', () => {
    expect(parsePredictionEvent({ id: '1', title: 'Fed', markets: [{ id: 'a' }] })).toMatchObject({
      id: '1', title: 'Fed', marketIds: ['a'],
    });
    expect(parsePredictionEvent({
      id: 2, title: 'Binary', negRisk: false, markets: [{ id: 'b' }, { id: 'c' }],
    })).toMatchObject({ id: '2', title: 'Binary', marketIds: ['b', 'c'] });
  });

  it('坏形状跳过', () => {
    expect(parsePredictionEvent(null)).toBeUndefined();
    expect(parsePredictionEvent({ id: 1, title: '', markets: [{ id: 'a' }] })).toBeUndefined();
    expect(parsePredictionEvent({ id: 1, title: 't', markets: [] })).toBeUndefined();
  });
});

describe('parseEventPage', () => {
  it('读 events 与 next_cursor', () => {
    const page = parseEventPage({
      events: [{ id: '1', title: 't', markets: [{ id: 'a' }] }],
      next_cursor: 'c1',
    });
    expect(page.events).toHaveLength(1);
    expect(page.next).toBe('c1');
  });

  it('空游标 / null 都按到底处理', () => {
    expect(parseEventPage({ events: [], next_cursor: '' }).next).toBeUndefined();
    expect(parseEventPage({ events: [], next_cursor: null }).next).toBeUndefined();
    expect(parseEventPage(null).events).toEqual([]);
  });
});

describe('walkPredictionEvents', () => {
  it('沿 next_cursor 走到底', async () => {
    const port = portOf((url) => {
      if (url.includes('cursor=c1')) {
        return { status: 200, body: { events: [{ id: '2', title: 'b', markets: [{ id: 'm2' }] }], next_cursor: 'c2' } };
      }
      if (url.includes('cursor=c2')) {
        return { status: 200, body: { events: [{ id: '3', title: 'c', markets: [{ id: 'm3' }] }] } };
      }
      return { status: 200, body: { events: [{ id: '1', title: 'a', markets: [{ id: 'm1' }] }], next_cursor: 'c1' } };
    });
    const events: string[] = [];
    for await (const page of walkPredictionEvents(port, { intervalMs: 0 })) {
      events.push(...page.map((one) => one.id));
    }
    expect(events).toEqual(['1', '2', '3']);
    expect(port.calls).toHaveLength(3);
    expect(port.calls[0]).toContain('/events/keyset');
    expect(port.calls[1]).toContain('cursor=c1');
  });

  it('游标指回自己就停下(不死循环)', async () => {
    const port = portOf(() => ({
      status: 200,
      body: { events: [{ id: '1', title: 'a', markets: [{ id: 'm1' }] }], next_cursor: 'same' },
    }));
    let pages = 0;
    for await (const _page of walkPredictionEvents(port, { intervalMs: 0 })) pages += 1;
    // 第二页看见「游标没前进」就停,不会无限请求。
    expect(pages).toBe(2);
  });

  it('上游失败在重试后抛错,不返回半份目录', async () => {
    const port = portOf(() => ({ status: 500, body: null }));
    const error = await (async () => {
      for await (const _page of walkPredictionEvents(port, { intervalMs: 0 })) { /* 不该有页 */ }
      return undefined;
    })().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(port.calls).toHaveLength(3);
  });

  it('目录行从事件里的 market 直接建出来,并带上事件标题', async () => {
    const port = portOf(() => ({
      status: 200,
      body: { events: [{ id: 'e1', title: 'Next PM', markets: [gammaMarket()] }] },
    }));
    const { createPolymarketCatalog } = await import('../src/host/catalog.ts');
    const rows = await createPolymarketCatalog().list('prediction', port);
    expect(rows.length).toBe(2);
    expect(rows[0]).toMatchObject({ eventId: 'e1', eventTitle: 'Next PM', outcomeIndex: 0 });
    expect(rows[1]).toMatchObject({ eventId: 'e1', outcomeIndex: 1 });
  });
});
