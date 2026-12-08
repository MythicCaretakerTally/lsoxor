// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import type { ExecutorSessionPersistence } from './contract.ts';

/** 契约套件共用的有效 header。 */
export function sampleHeader(sessionId = 'exs_1', createdAt = 1762596180000): ExecutorSessionHeader {
  return parseExecutorSessionHeader({
    v: 4,
    kind: 'header',
    sessionId,
    seq: 0,
    createdAt,
    by: 'human:lxy',
    timezone: 'Asia/Shanghai',
    restore: 'auto',
    agents: [],
    accounts: [{
      executorId: 'paper:binance:spot',
      pluginId: 'binance',
      kind: 'perp',
      mode: 'paper',
      venue: 'binance',
      accountId: 'acc-1',
      accountRef: 'vault:binance-paper-01',
      instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
    }],
    policies: {},
    generation: 1,
  });
}

export interface ExecutorSessionPersistenceContractHarness {
  readonly label: string;
  setup(): Promise<{ persistence: ExecutorSessionPersistence; dispose(): Promise<void> }>;
}

const ev = (seq: number): ExecutorEvent => ({
  v: 2,
  seq,
  at: 1762596180000 + seq,
  type: 'session/started',
  data: {},
});

/** 每个 backend（memory / JSONL / …）都必须通过这 8 条契约。 */
export function describeExecutorSessionPersistenceContract(
  harness: ExecutorSessionPersistenceContractHarness,
): void {
  describe(`ExecutorSessionPersistence contract: ${harness.label}`, () => {
    let persistence: ExecutorSessionPersistence;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      const created = await harness.setup();
      persistence = created.persistence;
      dispose = created.dispose;
    });

    afterEach(async () => {
      await dispose();
    });

    test('creates, appends, flushes, reads and lists', async () => {
      const header = sampleHeader('exs_1');
      const writer = await persistence.create(header);
      await writer.append([ev(1), ev(2)]);
      await writer.flush();
      expect(await persistence.list()).toEqual([{
        sessionId: 'exs_1',
        createdAt: header.createdAt,
        lastSeq: 2,
        state: 'running',
        agents: [],
        updatedAt: 1762596180002,
      }]);
      expect((await persistence.read('exs_1')).map((event) => event.seq)).toEqual([1, 2]);
      expect(await persistence.stat('exs_1')).toEqual({
        lastSeq: 2,
        state: 'running',
        agents: [],
        updatedAt: 1762596180002,
      });
      await writer.close();
    });

    test('create rejects a duplicate id', async () => {
      await persistence.create(sampleHeader('exs_1'));
      await expect(persistence.create(sampleHeader('exs_1'))).rejects.toMatchObject({
        code: 'duplicate',
      });
    });

    test('open rejects a missing session', async () => {
      await expect(persistence.open('missing')).rejects.toMatchObject({ code: 'not-found' });
      expect(await persistence.list()).toEqual([]);
    });

    test('one writer per session', async () => {
      const writer = await persistence.create(sampleHeader('exs_1'));
      await writer.append([ev(1)]);
      await expect(persistence.open('exs_1')).rejects.toMatchObject({ code: 'duplicate' });
      await writer.close();
      const reopened = await persistence.open('exs_1');
      await reopened.append([ev(2)]);
      expect((await persistence.read('exs_1')).map((event) => event.seq)).toEqual([1, 2]);
      await reopened.close();
    });

    test('append is contiguous', async () => {
      const writer = await persistence.create(sampleHeader('exs_1'));
      await writer.append([ev(1)]);
      await expect(writer.append([ev(3)])).rejects.toMatchObject({ code: 'duplicate' });
      expect((await persistence.read('exs_1')).map((event) => event.seq)).toEqual([1]);
      await writer.append([ev(2)]);
      expect((await persistence.read('exs_1')).map((event) => event.seq)).toEqual([1, 2]);
      await writer.close();
    });

    test('reads a bounded range and a checkpoint round-trips', async () => {
      const writer = await persistence.create(sampleHeader('exs_range'));
      await writer.append([ev(1), ev(2), ev(3), ev(4)]);
      expect((await persistence.read('exs_range', { fromSeq: 2, toSeq: 3 })).map((event) => event.seq)).toEqual([2, 3]);
      expect((await persistence.read('exs_range', { limit: 2 })).map((event) => event.seq)).toEqual([1, 2]);
      expect(await persistence.readCheckpoint('exs_range')).toBeUndefined();
      await persistence.writeCheckpoint({
        sessionId: 'exs_range',
        asOfSeq: 4,
        kind: 'full',
        stateVersion: 1,
        headerDigest: 'sha256:x',
        snapshot: { asOfSeq: 4 },
        chatBaseline: { projectionAsOfSeq: 4 },
      });
      await persistence.writeCheckpoint({
        sessionId: 'exs_range',
        asOfSeq: 2,
        kind: 'anchor',
        stateVersion: 1,
        headerDigest: 'sha256:x',
        snapshot: {},
        chatBaseline: { projectionAsOfSeq: 2 },
      });
      expect((await persistence.readCheckpoint('exs_range'))?.snapshot).toEqual({ asOfSeq: 4 });
      expect((await persistence.readCheckpointAt('exs_range', 3))?.asOfSeq).toBe(2);
      expect((await persistence.readCheckpointAt('exs_range', 4))?.asOfSeq).toBe(4);
      await writer.close();
    });

    test('append does not alias the caller', async () => {
      const writer = await persistence.create(sampleHeader('exs_1'));
      const data = { qty: 1 };
      await writer.append([{ ...ev(1), data }]);
      data.qty = 2;
      const [stored] = await persistence.read('exs_1');
      expect(stored?.data).toEqual({ qty: 1 });
      (stored as { data: { qty: number } }).data.qty = 3;
      expect((await persistence.read('exs_1'))[0]?.data).toEqual({ qty: 1 });
      await writer.close();
    });

    test('close is idempotent and writes reject afterwards', async () => {
      const writer = await persistence.create(sampleHeader('exs_2'));
      await writer.append([ev(1)]);
      await writer.close();
      await writer.close();
      await expect(writer.append([])).rejects.toMatchObject({ code: 'closed' });
      await expect(writer.flush()).rejects.toMatchObject({ code: 'closed' });
      expect((await persistence.read('exs_2')).map((event) => event.seq)).toEqual([1]);
      expect(await persistence.list()).toHaveLength(1);
    });

    test('reopen continues the sequence', async () => {
      const writer = await persistence.create(sampleHeader('exs_3'));
      await writer.append([ev(1)]);
      await writer.close();
      const reopened = await persistence.open('exs_3');
      await reopened.append([ev(2)]);
      expect((await persistence.read('exs_3')).map((event) => event.seq)).toEqual([1, 2]);
      await reopened.close();
    });
  });
}
