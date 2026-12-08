// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { openStateDb } from '../../../src/host/lake/state.ts';

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

it('缺身份列的真实旧事件表被 ALTER 补上，新事件带身份', async () => {
  root = await mkdtemp(join(tmpdir(), 'lake-state-mig-'));
  const path = join(root, '_state', 'state.sqlite');
  const first = openStateDb(path);
  first.appendEvent({
    type: 'attempt', intentId: 'i1', seriesId: 'binance:spot:BTCUSDT:trade:1m',
    venue: 'binance', marketType: 'spot', from: 1, to: 2, at: 3, outcome: 'bars',
  });
  first.close();

  // 真的把列删掉：只测「读到旧行」的话，ensureEventColumns 的 ALTER 分支跑不到。
  const raw = new DatabaseSync(path);
  raw.exec('ALTER TABLE event DROP COLUMN venue');
  raw.exec('ALTER TABLE event DROP COLUMN market_type');
  raw.close();

  const reopened = openStateDb(path);
  expect(reopened.events()[0]).not.toHaveProperty('venue');
  reopened.appendEvent({
    type: 'attempt', intentId: 'i2', seriesId: 'binance:spot:ETHUSDT:trade:1m',
    venue: 'binance', marketType: 'spot', from: 1, to: 2, at: 4, outcome: 'bars',
  });
  expect(reopened.events()[1]).toMatchObject({ venue: 'binance', marketType: 'spot' });
  reopened.close();
});
