// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CALENDAR_COLUMNS,
  calendarPath,
  readCalendar,
  readCalendarRows,
  writeCalendar,
  type CalendarRow,
} from '../../../src/host/lake/calendar.ts';
import type { MarketCalendar } from '../../../src/host/lake/venues/types.ts';

const market = { venue: 'binance', marketType: 'usdm' };
const HEADER = CALENDAR_COLUMNS.join(',');

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function makeRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'lake-calendar-'));
  return root;
}

function row(over: Partial<CalendarRow> = {}): CalendarRow {
  return { venue: 'binance', marketType: 'usdm', date: '2026-01-02', isOpen: true, ...over };
}

describe('lake calendar（交易日历 CSV）', () => {
  it('没有文件时沿用注册日历；连注册日历都没有就是 7×24', async () => {
    await makeRoot();
    const base: MarketCalendar = {
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '15:00' }],
      holidays: ['2026-01-01'],
    };
    expect(await readCalendar(root, market, base)).toEqual(base);
    expect(await readCalendar(root, market)).toEqual({
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
      holidays: [],
    });
  });

  it('open 行给 sessions，closed 行给 holidays；时区取行内值，注册假期合并', async () => {
    await makeRoot();
    await writeCalendar(root, market, [
      row({ date: '2026-01-02', openTime: '09:30', closeTime: '15:00', timezone: 'Asia/Shanghai' }),
      row({ date: '2026-01-05', isOpen: false, note: '元旦调休' }),
    ]);
    const base: MarketCalendar = {
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
      holidays: ['2025-12-25'],
    };

    expect(await readCalendar(root, market, base)).toEqual({
      timezone: 'Asia/Shanghai',
      sessions: [{ open: '09:30', close: '15:00' }],
      holidays: ['2025-12-25', '2026-01-05'],
    });
  });

  it('写回整表替换解析行，但保留无法解析的行', async () => {
    await makeRoot();
    const path = calendarPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    const garbage = '这不是,一行,日历';
    await writeFile(path, `${HEADER}\n2026-01-02,true,00:00,24:00,UTC,\n${garbage}\n`, 'utf8');

    await writeCalendar(root, market, [row({ date: '2026-02-02', isOpen: false, note: '春节' })]);

    const text = await readFile(path, 'utf8');
    expect(text.split('\n')).toContain(garbage);
    expect(text).not.toContain('2026-01-02,true');
    const rows = await readCalendarRows(root, market);
    expect(rows).toEqual([row({ date: '2026-02-02', isOpen: false, note: '春节' })]);
  });

  it('读回的行带 venue/marketType，可直接回灌 PUT', async () => {
    await makeRoot();
    const rows = [
      row({ date: '2026-03-02', openTime: '09:30', closeTime: '15:00', timezone: 'Asia/Shanghai', note: 'x' }),
      row({ date: '2026-03-03', isOpen: false }),
    ];
    await writeCalendar(root, market, rows);
    expect(await readCalendarRows(root, market)).toEqual(rows);
  });

  it('坏日期、单边的开收盘时间、未知时区都拒绝写', async () => {
    await makeRoot();
    await expect(writeCalendar(root, market, [row({ date: '2026/01/02' })])).rejects.toThrow(TypeError);
    await expect(writeCalendar(root, market, [row({ openTime: '09:30' })])).rejects.toThrow(TypeError);
    // 收盘早于开盘不是「当天内」的 session。
    await expect(
      writeCalendar(root, market, [row({ openTime: '15:00', closeTime: '09:30' })]),
    ).rejects.toThrow(TypeError);
    await expect(writeCalendar(root, market, [row({ timezone: 'Mars/Base' })])).rejects.toThrow(TypeError);
  });

  it('isOpen=true 但没有时段的行不给 session（沿用注册日历）', async () => {
    await makeRoot();
    await writeCalendar(root, market, [row({ date: '2026-04-01', isOpen: true })]);
    const base: MarketCalendar = {
      timezone: 'UTC',
      sessions: [{ open: '14:00', close: '21:00' }],
      holidays: [],
    };
    const calendar = await readCalendar(root, market, base);
    expect(calendar.sessions).toEqual([{ open: '14:00', close: '21:00' }]);
    expect(calendar.holidays).toEqual([]);
    expect(calendar.timezone).toBe('UTC');
  });

  it('手改出来的坏时段/坏时区/反向时段是读不懂的行：不进日历，但写别的行时原样保留', async () => {
    await makeRoot();
    const path = calendarPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    const badTime = '2026-01-02,true,9:30,15:00,UTC,';
    const reversed = '2026-01-03,true,15:00,09:30,UTC,';
    const badZone = '2026-01-04,true,09:30,15:00,Mars/Base,';
    await writeFile(path, [HEADER, badTime, reversed, badZone].join('\n') + '\n', 'utf8');

    expect(await readCalendarRows(root, market)).toEqual([]);
    const base: MarketCalendar = {
      timezone: 'UTC',
      sessions: [{ open: '14:00', close: '21:00' }],
      holidays: ['2026-01-05'],
    };
    expect(await readCalendar(root, market, base)).toEqual(base);

    await writeCalendar(root, market, [row({ date: '2026-02-02', isOpen: false })]);
    expect((await readFile(path, 'utf8')).split('\n')).toEqual(expect.arrayContaining([badTime, reversed, badZone]));
  });

  it('逐日不同时段（半日市）写入口拒绝；手写文件读入口退回注册日历的时段', async () => {
    await makeRoot();
    await expect(writeCalendar(root, market, [
      row({ date: '2026-01-02', openTime: '09:30', closeTime: '15:00' }),
      row({ date: '2026-01-05', openTime: '09:30', closeTime: '12:00' }),
    ])).rejects.toThrow(/时段不一致/);
    // 同一天写两套时段也是多时段写法，同样拒绝（按「后写覆盖」会静默少一段）。
    await expect(writeCalendar(root, market, [
      row({ date: '2026-01-02', openTime: '09:30', closeTime: '11:30' }),
      row({ date: '2026-01-02', openTime: '13:00', closeTime: '15:00' }),
    ])).rejects.toThrow(/时段不一致/);

    // 绕开写入口手写的文件：读入口不能把两套时段并成「每天都开两段」。
    const path = calendarPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      [HEADER, '2026-01-02,true,09:30,15:00,UTC,', '2026-01-05,true,09:30,12:00,UTC,'].join('\n') + '\n',
      'utf8',
    );
    const base: MarketCalendar = { timezone: 'UTC', sessions: [{ open: '09:30', close: '15:00' }], holidays: [] };
    expect(await readCalendar(root, market, base)).toEqual(base);
  });

  it('时区不一致写入口拒绝（一个市场只能有一个时区）', async () => {
    await makeRoot();
    await expect(writeCalendar(root, market, [
      row({ date: '2026-01-02', timezone: 'UTC' }),
      row({ date: '2026-01-03', timezone: 'Asia/Shanghai' }),
    ])).rejects.toThrow(/timezone 不一致/);
  });

  it('同一日期多行时后写的说了算（表格越靠下越新）', async () => {
    await makeRoot();
    await writeCalendar(root, market, [
      row({ date: '2026-01-02', isOpen: false }),
      row({ date: '2026-01-02', isOpen: true }),
    ]);
    const base: MarketCalendar = {
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
      holidays: ['2026-01-02'],
    };
    expect((await readCalendar(root, market, base)).holidays).toEqual([]);
  });

  it('引号字段前后的排版空白不算进值（, "Asia/Shanghai", 能读回）', async () => {
    await makeRoot();
    const path = calendarPath(root, market);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${HEADER}\n2026-01-02,true,09:30,15:00, "Asia/Shanghai" ,备注\n`, 'utf8');

    expect(await readCalendarRows(root, market)).toEqual([
      {
        venue: 'binance',
        marketType: 'usdm',
        date: '2026-01-02',
        isOpen: true,
        openTime: '09:30',
        closeTime: '15:00',
        timezone: 'Asia/Shanghai',
        note: '备注',
      },
    ]);
    expect((await readCalendar(root, market)).timezone).toBe('Asia/Shanghai');
  });

  it('字段含换行拒绝写（CSV 一行一条记录）', async () => {
    await makeRoot();
    await expect(writeCalendar(root, market, [row({ note: '第一行\n第二行' })])).rejects.toThrow(TypeError);
  });
});
