// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from 'vitest';
import { PersistenceError } from '../src/errors.ts';
import { createMemoryExecutorSessionPersistence } from '../src/memory.ts';
import { sampleHeader } from '../src/testing.ts';

test('close is idempotent and read/list stay usable', async () => {
  const persistence = createMemoryExecutorSessionPersistence();
  const writer = await persistence.create(sampleHeader('exs_1'));
  await writer.append([{ v: 2, seq: 1, at: 1, type: 'session/started', data: {} }]);
  await writer.flush();
  await writer.close();
  await writer.close();
  expect((await persistence.read('exs_1')).map((event) => event.seq)).toEqual([1]);
  expect(await persistence.list()).toHaveLength(1);
});

test('error messages keep the code prefix', () => {
  expect(new PersistenceError('closed').message).toBe('closed');
  expect(new PersistenceError('io', 'disk full').message).toBe('io: disk full');
});
