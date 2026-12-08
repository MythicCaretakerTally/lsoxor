/**
 * 按 e2e 日志审计每一条下载的最终文件内容。
 *
 * 只读：从日志找出 home 与 Intent，再从 `_state/invest.sqlite` 取 Intent 的窗口/标的/周期，
 * 用湖自己的读取器把每条 `symbol × kind × tf` 的落盘内容读出来，逐项核对行数、时间序、
 * 窗口、OHLC/量、1d 日期集合（A 股/ETF 按 provider 日历，加密按每天）与分钟网格。
 *
 *   node --experimental-strip-types scripts/audit-lake-content.mjs --log logs/e2e-xxx.log
 *
 * @module scripts/audit-lake-content
 */

import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSeries } from '../packages/dsh-invest/src/host/lake/read.ts';
import { seriesDir } from '../packages/dsh-invest/src/host/lake/paths.ts';
import { wireSymbolOf } from '../packages/dsh-invest/src/host/lake/symbol-wire.ts';
import { LAKE_CALENDAR as TENCENT_CALENDAR } from '../integrations/dsh-invest-provider-tencent-finance/src/host/lake.ts';
import { LAKE_CALENDAR as SSE_CALENDAR } from '../integrations/dsh-invest-provider-sse/src/host/lake.ts';

const TF_MS = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000,
  '2h': 7_200_000, '4h': 14_400_000, '6h': 21_600_000, '8h': 28_800_000, '12h': 43_200_000, '1d': 86_400_000,
};
const CALENDARS = new Map([['tencent', TENCENT_CALENDAR], ['sse', SSE_CALENDAR]]);

function arg(name) {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
}

const logPath = arg('--log');
if (logPath === undefined) throw new Error('用法：node scripts/audit-lake-content.mjs --log <e2e 日志> [--json <输出>]');
const text = readFileSync(logPath, 'utf8');
const homeMatch = /[^\s"']*dsh-invest-e2e-home-[A-Za-z0-9]+/.exec(text);
if (homeMatch === null) throw new Error('日志里找不到 e2e home');
const home = homeMatch[0];
const lake = join(home, 'invest', 'lake');

function diskBytesOf(dir) {
  let bytes = 0;
  let files = 0;
  for (const name of readdirSync(dir)) {
    const at = join(dir, name);
    const stat = statSync(at);
    if (stat.isDirectory()) {
      const sub = diskBytesOf(at);
      bytes += sub.bytes;
      files += sub.files;
    } else {
      bytes += stat.size;
      files += 1;
    }
  }
  return { bytes, files };
}

function dayOf(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function expectedDays(venue, first, last) {
  const calendar = CALENDARS.get(venue);
  const holidays = calendar === undefined ? undefined : new Set(calendar.holidays);
  const days = [];
  for (let at = Date.parse(`${first}T00:00:00Z`); at <= Date.parse(`${last}T00:00:00Z`); at += 86_400_000) {
    const day = dayOf(at);
    if (holidays !== undefined && holidays.has(day)) continue;
    days.push(day);
  }
  return days;
}

const state = new DatabaseSync(join(lake, '_state', 'invest.sqlite'), { readOnly: true });
const intents = JSON.parse(String(state.prepare("SELECT value FROM object WHERE key='intents'").get().value)).intents;
state.close();
const byId = new Map(intents.map((one) => [one.id, one]));

const cases = [];
for (const line of text.split('\n')) {
  const match = /\[dl2\] (\S+) (\S+) -> (in_[0-9a-f-]+)/.exec(line);
  if (match !== null) cases.push({ market: match[1], name: match[2], id: match[3] });
}

const results = [];
for (const entry of cases) {
  const intent = byId.get(entry.id);
  if (intent === undefined) {
    results.push({ ...entry, verdict: 'intent 不存在', series: [], issues: ['intent 不存在'] });
    continue;
  }
  const window = { from: intent.target.from, ...(intent.target.to === undefined ? {} : { to: intent.target.to }) };
  const issues = [];
  const series = [];
  let totalRows = 0;
  let totalBytes = 0;
  let first = Infinity;
  let last = -Infinity;
  for (const symbol of intent.selector.symbols) {
    for (const kind of intent.kinds) {
      for (const tf of intent.tfs) {
        const key = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
        const tfMs = TF_MS[tf] ?? 0;
        let bars = [];
        try {
          bars = await readSeries({ root: lake }, key, window);
        } catch (error) {
          issues.push(`${symbol} ${tf} 读取失败：${String(error)}`);
          continue;
        }
        let disk = { bytes: 0, files: 0 };
        try {
          disk = diskBytesOf(seriesDir(lake, key));
        } catch {
          issues.push(`${symbol} ${tf} 没有落盘目录`);
        }
        const seen = new Set();
        let previous = -Infinity;
        let bad = 0;
        for (const bar of bars) {
          if (!(bar.eventTime > previous)) bad += 1;
          if (seen.has(bar.eventTime)) bad += 1;
          seen.add(bar.eventTime);
          previous = bar.eventTime;
          if (bar.eventTime < window.from - tfMs) bad += 1;
          if (window.to !== undefined && bar.eventTime > window.to + tfMs) bad += 1;
          const finite = Number.isFinite(bar.open) && Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.close);
          if (!finite || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) bad += 1;
          if (bar.volume !== undefined && (!Number.isFinite(bar.volume) || bar.volume < 0)) bad += 1;
        }
        if (bars.length === 0) issues.push(`${symbol} ${tf} 内容为空`);
        if (disk.bytes === 0) issues.push(`${symbol} ${tf} 文件为 0 字节`);
        if (bad > 0) issues.push(`${symbol} ${tf} 行内容异常×${bad}`);
        if (bars.length > 0 && tf === '1d') {
          const dates = [...new Set(bars.map((bar) => dayOf(bar.eventTime)))].sort();
          const expected = expectedDays(intent.venue, dates[0], dates[dates.length - 1]);
          if (expected.length > 0 && (dates.length !== expected.length || dates.some((day, index) => day !== expected[index]))) {
            issues.push(`${symbol} ${tf} 1d 日期集合与日历不符`);
          }
        }
        if (bars.length > 1 && tf !== '1d') {
          for (let index = 1; index < bars.length; index += 1) {
            const previousBar = bars[index - 1];
            const current = bars[index];
            if (dayOf(previousBar.eventTime) === dayOf(current.eventTime) && current.eventTime - previousBar.eventTime !== tfMs) {
              issues.push(`${symbol} ${tf} 日内网格断档 @${dayOf(previousBar.eventTime)}`);
              break;
            }
          }
        }
        totalRows += bars.length;
        totalBytes += disk.bytes;
        if (bars.length > 0) {
          first = Math.min(first, bars[0].eventTime);
          last = Math.max(last, bars[bars.length - 1].eventTime);
        }
        series.push({ symbol: wireSymbolOf(symbol), kind, tf, rows: bars.length, bytes: disk.bytes, files: disk.files });
      }
    }
  }
  const expectedSeries = intent.selector.symbols.length * intent.kinds.length * intent.tfs.length;
  if (series.length !== expectedSeries) issues.push(`序列数 ${series.length} != 请求 ${expectedSeries}`);
  results.push({
    ...entry, action: intent.target.kind,
    window: { from: new Date(window.from).toISOString(), to: window.to === undefined ? 'latest' : new Date(window.to).toISOString() },
    series, totalRows, totalBytes,
    first: Number.isFinite(first) ? new Date(first).toISOString() : '—',
    last: Number.isFinite(last) ? new Date(last).toISOString() : '—',
    issues, verdict: issues.length === 0 ? 'ok' : 'FAIL',
  });
}

const out = arg('--json');
if (out !== undefined) writeFileSync(out, JSON.stringify(results, null, 1));

console.log('| 市场 / 用例 | 序列（行数 / 文件字节） | 首根 → 末根 |');
console.log('|---|---|---|');
for (const result of results) {
  const cells = result.series.map((one) => `${one.symbol} ${one.tf}: ${one.rows} 行 / ${one.bytes}B`).join('<br>');
  console.log(`| \`${result.market}\` ${result.name} | ${cells || '—'} | ${result.first.slice(0, 10)} → ${result.last.slice(0, 10)} |`);
}
const failed = results.filter((one) => one.verdict !== 'ok');
console.log(`\n${results.length - failed.length}/${results.length} 条通过；${failed.length} 条失败`);
for (const result of failed) console.log(`- ${result.market} ${result.name}: ${result.issues.join('；')}`);
process.exit(failed.length === 0 ? 0 : 1);
