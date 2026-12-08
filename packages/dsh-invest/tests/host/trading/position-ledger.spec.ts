// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCsv } from '../../../src/host/trading/csv.ts';
import { createFileStore } from '../../../src/host/trading/file-store.ts';
import { createPositionLedger, POSITION_HEADERS } from '../../../src/host/trading/position-ledger.ts';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-position-ledger-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('position.csv', () => {
  it('writes one position row per holding plus a Cash row, and reads it back', async () => {
    const ledger = createPositionLedger({ store: createFileStore({ root }), path: 'position.csv' });
    await ledger.append({
      at: 1000,
      cash: 900,
      positions: [
        { instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' }, qty: 1, avgPrice: 100, markPrice: 110, notional: 110, leverage: 10 },
        { instrument: { venue: 'binance', ticker: 'ETH/USDT' }, qty: -2, avgPrice: 50, markPrice: 40, notional: -80 },
      ],
    });

    const table = parseCsv(await readFile(join(root, 'position.csv'), 'utf8'));
    expect(table[0]).toEqual([...POSITION_HEADERS]);
    // 两个持仓 + Cash。
    expect(table).toHaveLength(4);
    const cash = table.find((row) => row[2] === 'Cash')!;
    expect(cash[9]).toBe('889');
    expect(cash[17]).toBe('830');
    const btc = table.find((row) => row[2] === 'BTCUSDT')!;
    expect(btc[3]).toBe('binance');
    expect(btc[4]).toBe('spot');
    expect(btc[5]).toBe('多');
    expect(btc[8]).toBe('110');
    expect(btc[9]).toBe('110');
    expect(btc[13]).toBe('11');
    expect(btc[17]).toBe('830');
    const eth = table.find((row) => row[2] === 'ETHUSDT')!;
    expect(eth[3]).toBe('binance');
    expect(eth[4]).toBe('-');
    expect(eth[5]).toBe('空');
    expect(eth[9]).toBe('-80');

    const snapshots = await ledger.readSnapshots();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ at: 1000, cash: 889 });
    expect(snapshots[0]!.positions).toHaveLength(2);
    expect(snapshots[0]!.positions.find((position) => position.instrument.ticker === 'BTC/USDT')).toMatchObject({
      instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' }, qty: 1, avgPrice: 100, markPrice: 110,
    });

    // 读侧不是直接抄 `总资产`:现货按市值、带杠杆按保证金 + 浮盈。
    await expect(ledger.readEquity()).resolves.toEqual([{ at: 1000, cash: 889, positionsValue: -59, equity: 830 }]);
  });

  it('uses account equity as the futures total and writes free cash', async () => {
    const ledger = createPositionLedger({ store: createFileStore({ root }), path: 'position.csv' });
    await ledger.append({
      at: 1000,
      cash: 9.89516775,
      equity: 9.89516775,
      positions: [{
        instrument: { venue: 'binance', ticker: 'ETH/USDT', market: 'linear-usdt' },
        qty: -0.023,
        avgPrice: 2313,
        markPrice: 2313,
        notional: 53.199,
        leverage: 125,
      }],
    });
    const table = parseCsv(await readFile(join(root, 'position.csv'), 'utf8'));
    const cash = table.find((row) => row[2] === 'Cash')!;
    const eth = table.find((row) => row[2] === 'ETHUSDT')!;
    expect(cash[9]).toBe('9.46957575');
    expect(cash[17]).toBe('9.89516775');
    expect(eth[3]).toBe('binance');
    expect(eth[4]).toBe('linear-usdt');
    expect(Number(eth[13])).toBeCloseTo(0.425592, 12);
    expect(eth[17]).toBe('9.89516775');
    expect(eth[19]).toBe('可用');
    const [equityPoint] = await ledger.readEquity();
    expect(equityPoint).toMatchObject({ at: 1000, cash: 9.46957575, equity: 9.89516775 });
    expect(equityPoint!.positionsValue).toBeCloseTo(0.425592, 12);
  });

  it('keeps at most two identical frames and moves the second time forward', async () => {
    const ledger = createPositionLedger({ store: createFileStore({ root }), path: 'position.csv' });
    await ledger.append({ at: 1000, cash: 900, positions: [] });
    await ledger.append({ at: 2000, cash: 900, positions: [] });
    const twoFrames = (await readFile(join(root, 'position.csv'), 'utf8')).split('\n').length;
    expect(await ledger.lastSeq()).toBe(2);
    // 第三帧相同:不追加,只把第二帧的时间推到 3000。
    await ledger.append({ at: 3000, cash: 900, positions: [] });
    expect(await ledger.lastSeq()).toBe(2);
    expect((await readFile(join(root, 'position.csv'), 'utf8')).split('\n').length).toBe(twoFrames);
    const snapshots = await ledger.readSnapshots();
    expect(snapshots.map((snapshot) => snapshot.at)).toEqual([1000, 3000]);
  });

  it('keeps a leveraged snapshot deduped after reading margin back from CSV', async () => {
    const ledger = createPositionLedger({ store: createFileStore({ root }), path: 'position.csv' });
    const position = { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 100, markPrice: 110, notional: 110, leverage: 10 };
    await ledger.append({ at: 1000, cash: 900, positions: [position] });
    await ledger.append({ at: 2000, cash: 900, positions: [position] });
    await ledger.append({ at: 3000, cash: 900, positions: [position] });
    const snapshots = await ledger.readSnapshots();
    expect(snapshots).toHaveLength(2);
    expect(snapshots.map((snapshot) => snapshot.at)).toEqual([1000, 3000]);
  });

  it('updates the last cash instead of appending when positions are unchanged', async () => {
    const ledger = createPositionLedger({ store: createFileStore({ root }), path: 'position.csv' });
    const position = { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 100, markPrice: 110, notional: 110, leverage: 10 };
    await ledger.append({ at: 1000, cash: 900, positions: [position] });
    await ledger.append({ at: 2000, cash: 901, positions: [position] });
    await ledger.append({ at: 3000, cash: 902, positions: [position] });
    const snapshots = await ledger.readSnapshots();
    expect(snapshots.map((snapshot) => snapshot.at)).toEqual([1000, 3000]);
    expect(snapshots[1]!.cash).toBe(891);
    const table = parseCsv(await readFile(join(root, 'position.csv'), 'utf8'));
    const cashRows = table.filter((row) => row[2] === 'Cash');
    expect(cashRows).toHaveLength(2);
    expect(cashRows[1]![9]).toBe('891');
    expect(cashRows[1]![17]).toBe('912');
  });

  it('appends pages in time order and reports snapshot count as lastSeq', async () => {
    const ledger = createPositionLedger({ store: createFileStore({ root }), path: 'position.csv' });
    await ledger.initialize();
    expect(await ledger.lastSeq()).toBe(0);
    await ledger.append({ at: 2000, cash: 100, positions: [] });
    await ledger.append({ at: 1000, cash: 90, positions: [] });
    const snapshots = await ledger.readSnapshots();
    expect(snapshots.map((snapshot) => snapshot.at)).toEqual([1000, 2000]);
    expect(await ledger.lastSeq()).toBe(2);
    expect((await ledger.readEquity()).map((point) => point.equity)).toEqual([90, 100]);
  });
});
