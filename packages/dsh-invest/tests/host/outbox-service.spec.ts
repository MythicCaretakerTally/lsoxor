// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * outbox 宿主库：落盘、幂等、已读与保留上限。
 */

import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createOutboxService, OutboxInputError } from '../../src/host/outbox/service.ts';
import type { OutboxEvent } from '../../src/shared/invest/outbox.ts';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function fileOf(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-outbox-'));
  dirs.push(dir);
  return join(dir, 'outbox.sqlite');
}

describe('outbox 宿主库', () => {
  it('写入后按时间倒序读回,重启仍在', async () => {
    const file = await fileOf();
    const first = createOutboxService({ file, now: () => Date.parse('2026-12-09T01:00:00.000Z') });
    first.push({ kind: 'price-alert', title: 'old', at: '2026-12-09T01:00:00.000Z' });
    first.push({ kind: 'event-alert', title: 'new', at: '2026-12-09T02:00:00.000Z' });
    expect(first.list().items.map((one) => one.title)).toEqual(['new', 'old']);
    expect(first.list().unread).toBe(2);
    first.dispose();

    const second = createOutboxService({ file });
    expect(second.list().items.map((one) => one.title)).toEqual(['new', 'old']);
    second.dispose();
  });

  it('读路径不创建库文件', async () => {
    const file = await fileOf();
    const store = createOutboxService({ file });
    expect(store.list()).toEqual({ items: [], unread: 0 });
    expect(existsSync(file)).toBe(false);
    store.dispose();
  });

  it('同 id / 同 dedupeKey 幂等,不再发消息事件', async () => {
    const store = createOutboxService({ file: await fileOf() });
    const events: OutboxEvent[] = [];
    store.subscribe((event) => { events.push(event); });
    const one = store.push({ id: 'msg-1', kind: 'system', title: 'once' });
    const again = store.push({ id: 'msg-1', kind: 'system', title: 'changed' });
    const dedupe = store.push({ kind: 'chart-alert', title: 'dedupe', dedupeKey: 'chart:1' });
    const dedupeAgain = store.push({ kind: 'chart-alert', title: 'dedupe again', dedupeKey: 'chart:1' });
    expect(again).toEqual(one);
    expect(dedupeAgain).toEqual(dedupe);
    expect(store.list().items).toHaveLength(2);
    expect(events.filter((event) => event.type === 'message')).toHaveLength(2);
    store.dispose();
  });

  it('标记单条与全部已读,并发布读事件', async () => {
    const store = createOutboxService({ file: await fileOf() });
    const events: OutboxEvent[] = [];
    store.subscribe((event) => { events.push(event); });
    store.push({ id: 'msg-1', kind: 'price-alert', title: 'one' });
    store.push({ id: 'msg-2', kind: 'price-alert', title: 'two' });
    expect(store.markRead(['msg-1'])).toEqual({ updated: 1, unread: 1 });
    expect(store.list().items.find((one) => one.id === 'msg-1')?.readAt).toBeTypeOf('string');
    expect(store.markRead('all')).toEqual({ updated: 1, unread: 0 });
    expect(store.unread()).toBe(0);
    expect(events.filter((event) => event.type === 'read')).toHaveLength(2);
    store.dispose();
  });

  it('只保留最近 500 条', async () => {
    const store = createOutboxService({ file: await fileOf() });
    for (let index = 0; index < 505; index += 1) {
      store.push({
        kind: 'system',
        title: `m${String(index)}`,
        at: new Date(Date.UTC(2026, 11, 9, 0, 0, index)).toISOString(),
      });
    }
    const items = store.list({ limit: 500 }).items;
    expect(items).toHaveLength(500);
    expect(items[0]?.title).toBe('m504');
    expect(items.some((one) => one.title === 'm0')).toBe(false);
    store.dispose();
  });

  it('拒绝空标题与未知 kind', async () => {
    const store = createOutboxService({ file: await fileOf() });
    expect(() => store.push({ kind: 'system', title: '  ' })).toThrow(OutboxInputError);
    expect(() => store.push({ kind: 'nope' as never, title: 'x' })).toThrow(/kind/);
    store.dispose();
  });
});
