// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStore } from '../../../src/host/trading/file-store.ts';
import { createExecutorSessionJournal, type ExecutorSessionJournal } from '../../../src/host/trading/journal.ts';

let root = '';
let journal: ExecutorSessionJournal;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-journal-'));
  journal = createExecutorSessionJournal({ store: createFileStore({ root }), executorSessionId: 'session_1', now: () => 1000 });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('ExecutorSessionJournal', () => {
  it('folds transaction.csv rows back into intent/fill records with seq', async () => {
    await expect(journal.append('transactions', {
      type: 'intent',
      intent: {
        clientOrderId: 'c1', executorSessionId: 'session_1', accountId: 'a1',
        instrument: { venue: 'binance', ticker: 'BTC/USDT' },
        side: 'buy', type: 'limit', qty: 1, limitPrice: 100, basis: 'breakout', exitPlan: 'stop 95',
      },
    })).resolves.toBe(2);
    await expect(journal.append('transactions', {
      type: 'fill',
      fill: { clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 1, price: 100, notional: 100, feeNotional: 0.1, at: 1000 },
    })).resolves.toBe(2);
    const read = await journal.read('transactions');
    expect(read.records.map((record) => record.seq)).toEqual([1, 2]);
    expect(read.records[0]).toMatchObject({ executorSessionId: 'session_1', at: 1000, type: 'intent' });
    expect(read.records[1]).toMatchObject({ type: 'fill', fill: { clientOrderId: 'c1', qty: 1, price: 100 } });
  });

  it('tolerates one bad tail line and reports it', async () => {
    await journal.append('events', { type: 'bar' });
    const store = createFileStore({ root });
    await store.append('sessions/session_1/events.jsonl', '{"seq":2');
    const read = await journal.read('events');
    expect(read.records).toHaveLength(1);
    expect(read.badTail).toBe(true);
  });

  it('treats a non-object tail as a bad tail', async () => {
    const store = createFileStore({ root });
    await store.append('sessions/session_1/events.jsonl', '[]');
    const read = await journal.read('events');
    expect(read.badTail).toBe(true);
    expect(read.records).toEqual([]);
  });

  it('rethrows a non-ENOENT read error', async () => {
    await mkdir(join(root, 'sessions', 'session_1', 'events.jsonl'), { recursive: true });
    await expect(journal.read('events')).rejects.toThrow();
  });

  it('exposes the last sequence', async () => {
    await expect(journal.lastSeq('events')).resolves.toBe(0);
    await journal.append('events', { type: 'one' });
    await expect(journal.lastSeq('events')).resolves.toBe(1);
  });

  it('rejects a corrupt middle line', async () => {
    const store = createFileStore({ root });
    await store.append('sessions/session_1/events.jsonl', 'not-json\n{"seq":1}\n');
    await expect(journal.read('events')).rejects.toThrow('journal corrupt at line 1');
  });

  it('replaces and reads snapshots', async () => {
    await journal.replaceSnapshot('checkpoint.json', { status: 'created' });
    await expect(journal.readSnapshot('checkpoint.json')).resolves.toEqual({ status: 'created' });
    await expect(journal.readSnapshot('result.json')).resolves.toBeUndefined();
  });

  it('returns an empty journal when the file is absent', async () => {
    await expect(journal.read('positions')).resolves.toEqual({ records: [], lastSeq: 0, badTail: false });
  });

  it('writes the human log without a seq', async () => {
    await journal.log('session.started');
    const store = createFileStore({ root });
    await expect(store.readText('sessions/session_1/session.log')).resolves.toBe('session.started\n');
  });
});
