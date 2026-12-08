// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHECK_COLUMNS,
  checkKeyOf,
  checksPath,
  parseChecksCsv,
  readChecks,
  seriesPathOf,
  upsertCheck,
  type CheckRow,
} from '../../../src/host/lake/checks.ts';
import { csvOf } from '../../../src/host/lake/csv.ts';

const market = { venue: 'binance', marketType: 'usdm' };
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0);
const TF = 300_000;

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function makeRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'lake-checks-'));
  return root;
}

function row(over: Partial<CheckRow> = {}): CheckRow {
  return {
    venue: 'binance',
    marketType: 'usdm',
    symbol: 'BTCUSDT',
    kind: 'trade',
    timeframe: '5m',
    from: T0,
    to: T0 + TF,
    reasonType: 'exchange-outage',
    reason: '交易所维护',
    verified: true,
    ...over,
  };
}

const HEADER = CHECK_COLUMNS.join(',');

describe('lake checks（缺口台账 CSV）', () => {
  it('升档后读回：时间以 ISO-8601 落盘、读回是 epoch 毫秒，seriesPath 按路径补齐', async () => {
    await makeRoot();
    await upsertCheck(root, row());

    const text = await readFile(checksPath(root, market), 'utf8');
    expect(text.split('\n')[0]).toBe(HEADER);
    expect(text).toContain('2026-10-26T00:00:00.000Z');
    expect(text).toContain('2026-10-26T00:05:00.000Z');

    expect(await readChecks(root, market)).toEqual([
      {
        ...row(),
        seriesPath: 'binance/usdm/BTCUSDT/trade/5m',
      },
    ]);
  });

  it('空文件 / 目录不存在都是空数组', async () => {
    await makeRoot();
    expect(await readChecks(root, market)).toEqual([]);
  });

  it('同键（seriesPath,kind,timeframe,from,to）替换，不追加', async () => {
    await makeRoot();
    await upsertCheck(root, row());
    await upsertCheck(root, row({ reason: '改过的原因', verified: false }));

    const rows = await readChecks(root, market);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reason).toBe('改过的原因');
    expect(rows[0]?.verified).toBe(false);
  });

  it('重写保留无法解析的行（原样、只一次）', async () => {
    await makeRoot();
    const path = checksPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    const garbage = 'this-is-not,a,check,row';
    const existing = `${[
      'binance', 'usdm', 'ETHUSDT', 'trade', '5m',
      '2026-10-26T00:00:00.000Z', '2026-10-26T00:05:00.000Z',
      'delisted', '下架', 'true', '', 'binance/usdm/ETHUSDT/trade/5m',
    ].join(',')}`;
    await writeFile(path, `${HEADER}\n${garbage}\n${existing}\n`, 'utf8');

    await upsertCheck(root, row());

    const text = await readFile(path, 'utf8');
    expect(text.split('\n').filter((line) => line === garbage)).toHaveLength(1);
    const rows = await readChecks(root, market);
    expect(rows.map((value) => value.symbol).sort()).toEqual(['BTCUSDT', 'ETHUSDT']);
  });

  it('没有表头的老文件：行仍可读，写回补上表头', async () => {
    await makeRoot();
    const path = checksPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      'binance,usdm,BTCUSDT,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other,手写,true,,\n',
      'utf8',
    );
    expect(await readChecks(root, market)).toHaveLength(1);

    await upsertCheck(root, row({ symbol: 'ETHUSDT' }));

    const text = await readFile(path, 'utf8');
    expect(text.split('\n')[0]).toBe(HEADER);
    expect(await readChecks(root, market)).toHaveLength(2);
  });

  it('逗号、引号与换行外的空白都能往返', async () => {
    await makeRoot();
    const tricky = row({ reason: '维护, 含 "引号"', evidenceUrl: 'https://example.com/a?x=1,2' });
    await upsertCheck(root, tricky);

    const [read] = await readChecks(root, market);
    expect(read?.reason).toBe(tricky.reason);
    expect(read?.evidenceUrl).toBe(tricky.evidenceUrl);
  });

  it('kind/timeframe 不在白名单的行算无法解析，读不出来但保留在文件里', async () => {
    await makeRoot();
    const path = checksPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    const bad = 'binance,usdm,BTCUSDT,tick,3s,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other,x,true,,';
    await writeFile(path, `${HEADER}\n${bad}\n`, 'utf8');

    expect(await readChecks(root, market)).toEqual([]);
    await upsertCheck(root, row());
    expect((await readFile(path, 'utf8')).split('\n')).toContain(bad);
  });

  it('其它行按字节保留（空行、手写排版、读不懂的行都不重排）', async () => {
    await makeRoot();
    const path = checksPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    const handWritten = 'binance,usdm,ETHUSDT ,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other,手写 ,true, ,';
    const garbage = 'not,a,row';
    await writeFile(path, `${HEADER}\n\n${garbage}\n${handWritten}\n`, 'utf8');

    // 新增一条（BTCUSDT）：已有行一个字都不该动。
    await upsertCheck(root, row());
    expect((await readFile(path, 'utf8')).split('\n')).toEqual([
      HEADER,
      '',
      garbage,
      handWritten,
      'binance,usdm,BTCUSDT,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,exchange-outage,交易所维护,true,,binance/usdm/BTCUSDT/trade/5m',
      '',
    ]);

    // 命中同键时才规范化那一行；别的行仍然原样。
    await upsertCheck(root, row({ symbol: 'ETHUSDT', reason: '核对过了' }));
    const after = (await readFile(path, 'utf8')).split('\n');
    expect(after.slice(0, 3)).toEqual([HEADER, '', garbage]);
    expect(after).toContain('binance,usdm,ETHUSDT,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,exchange-outage,核对过了,true,,binance/usdm/ETHUSDT/trade/5m');
    expect(after).not.toContain(handWritten);
  });

  it('字段含换行在写入口就被拒（CSV 是一行一条记录，写成两行会静默少一条）', async () => {
    await makeRoot();
    await expect(upsertCheck(root, row({ reason: '第一行\n第二行' }))).rejects.toThrow(TypeError);
    expect(() => csvOf(['a\nb'])).toThrow(TypeError);
  });

  it('超出可表示范围的时间是 400 级错误，不是 toISOString 的 500', async () => {
    await makeRoot();
    await expect(upsertCheck(root, row({ from: 9e15, to: 9e15 }))).rejects.toThrow(TypeError);
    expect(parseChecksCsv(`${HEADER}\nbinance,usdm,BTCUSDT,trade,5m,+275760-09-14T00:00:00.000Z,+275760-09-15T00:00:00.000Z,other,x,true,,\n`)).toEqual([]);
  });

  it('引号闭合后又跟字符（"x"y）或引号内的空白都按规矩处理', () => {
    const quoted = 'binance,usdm,BTCUSDT,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other," a, b ",true,,';
    expect(parseChecksCsv(`${HEADER}\n${quoted}`)[0]?.reason).toBe(' a, b ');
    const broken = 'binance,usdm,BTCUSDT,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other,"x"y,true,,';
    expect(parseChecksCsv(`${HEADER}\n${broken}`)).toEqual([]);
  });

  it('引号前的排版空白不算进值；闭合引号到分隔符之间的空白同样是排版', () => {
    const line = 'binance,usdm,BTCUSDT,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other, "quoted, value" ,true, ,binance/usdm/BTCUSDT/trade/5m';
    const [parsed] = parseChecksCsv(`${HEADER}\n${line}`);
    expect(parsed?.reason).toBe('quoted, value');
    expect(parsed?.evidenceUrl).toBeUndefined();
    expect(parsed?.symbol).toBe('BTCUSDT');

    // 引号内首尾空白仍然是内容；引号外首尾空白是排版。
    const [spaced] = parseChecksCsv(`${HEADER}\nbinance,usdm, " BTCUSDT " ,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other," a, b ",true,,`);
    expect(spaced?.symbol).toBe(' BTCUSDT ');
    expect(spaced?.reason).toBe(' a, b ');

    // 闭合引号后跟非空白仍然不是合法字段。
    expect(parseChecksCsv(`${HEADER}\nbinance,usdm,BTCUSDT,trade,5m,2026-10-26T00:00:00.000Z,2026-10-26T00:05:00.000Z,other,"x"y,true,,`)).toEqual([]);
  });

  it('from > to 的行不合法（parse 返回空），checkKeyOf 含系列/周期/两端', () => {
    expect(parseChecksCsv(`${HEADER}\nbinance,usdm,BTCUSDT,trade,5m,2026-10-26T00:05:00.000Z,2026-10-26T00:00:00.000Z,other,x,true,,\n`)).toEqual([]);
    expect(checkKeyOf(row())).toBe(checkKeyOf(row({ reason: 'x' })));
    expect(seriesPathOf(row())).toBe('binance/usdm/BTCUSDT/trade/5m');
    expect(seriesPathOf(row({ seriesPath: 'binance/usdm/BTCUSDT/trade/5m/' }))).toBe('binance/usdm/BTCUSDT/trade/5m');
  });
});
