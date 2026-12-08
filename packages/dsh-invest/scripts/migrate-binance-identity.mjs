/**
 * 一次性数据迁移：把旧 Binance venue/ticker 改写成合并身份后的写法。
 *
 * 这不是运行时兼容层 —— 核心已经不再认识 `binancefutures` / `binancecoinm` / `.P`。
 * 这个脚本只改**用户工作区里已有的文件**（图库与自选），改完就结束：
 *   BINANCEFUTURES:BTCUSDT  → BINANCE:linear-usdt:BTCUSDT
 *   BINANCE:BTCUSDT.P       → BINANCE:linear-usdt:BTCUSDT
 *   BINANCECOINM:BTCUSD_PERP→ BINANCE:BTCUSD_PERP
 *
 * 用法：
 *   node packages/dsh-invest/scripts/migrate-binance-identity.mjs <workspace...> [--dry-run]
 *
 * 默认只打印将要改的文件；加 `--write` 才落盘（原子写，原文件留 `.bak-identity`）。
 */

import { access, readdir, readFile, rename, copyFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/** 报价资产；长的在前（`FDUSD` 先于 `USD`）。 */
const QUOTES = [
  'FDUSD', 'USDT', 'USDC', 'TUSD', 'BUSD', 'DAI',
  'BTC', 'ETH', 'BNB',
  'EUR', 'TRY', 'BRL', 'ARS', 'ZAR', 'GBP', 'AUD', 'JPY', 'RUB', 'UAH', 'NGN',
  'PLN', 'RON', 'MXN', 'CZK', 'IDRT', 'BIDR', 'USD',
].sort((left, right) => right.length - left.length);

const DAPI = /^[A-Z0-9]+_(?:PERP|\d{6})$/;

/** 连写 ticker → `{ base, quote }`；拆不出时 undefined。 */
function pairOf(symbol) {
  const quote = QUOTES.find((one) => symbol.length > one.length && symbol.endsWith(one));
  if (quote === undefined) return undefined;
  return { base: symbol.slice(0, symbol.length - quote.length), quote };
}

/** 上游写法 → 规范标的（`BTCUSDT` → `BTC/USDT`、`BTCUSD_PERP` → `BTC/USD:BTC`）。 */
function canonicalOf(market, raw) {
  const symbol = String(raw).trim().toUpperCase();
  if (market === 'inverse-btc') {
    if (DAPI.test(symbol)) {
      const match = /^(.*)USD(?:_(PERP|\d{6}))?$/.exec(symbol);
      if (match === null) return symbol;
      const expiry = match[2];
      return `${match[1]}/USD:${match[1]}${expiry === undefined || expiry === 'PERP' ? '' : `-${expiry}`}`;
    }
    return symbol.includes('/') ? symbol : symbol;
  }
  if (symbol.includes('/')) {
    const [pair = '', settle = ''] = symbol.split(':');
    if (market === 'spot') return pair;
    return `${pair}:${settle === '' ? (pair.split('/')[1] ?? '') : settle}`;
  }
  const pair = pairOf(symbol);
  if (pair === undefined) return symbol;
  return market === 'spot'
    ? `${pair.base}/${pair.quote}`
    : `${pair.base}/${pair.quote}:${pair.quote}`;
}

/**
 * 旧字符串 → 新字符串；只认完整的 instrument 片段。
 *
 * 目标形状是「市场键 + 规范标的」：`BINANCE:spot:BTC/USDT`、
 * `BINANCE:linear-usdt:BTC/USDT:USDT`、`BINANCE:inverse-btc:BTC/USD:BTC`。
 * 已经是新形状的输入原样返回（幂等）。
 * @param value - 可能带 instrument 的字符串。
 * @returns 迁移后的字符串；不是 instrument 时原样返回。
 */
export function migrateInstrument(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  const match = /^([A-Za-z0-9_.-]+):(.+)$/.exec(text);
  if (match === null) return value;
  const venue = match[1].toUpperCase();
  let rest = match[2];
  let market;
  if (venue === 'BINANCEFUTURES') {
    market = 'linear-usdt';
  } else if (venue === 'BINANCECOINM') {
    market = 'inverse-btc';
  } else if (venue === 'BINANCE') {
    if (/\.P$/i.test(rest)) {
      return `BINANCE:linear-usdt:${canonicalOf('linear-usdt', rest.slice(0, -2))}`;
    }
    const keyed = /^(spot|linear-usdt|inverse-btc):(.+)$/i.exec(rest);
    if (keyed !== null) {
      market = keyed[1].toLowerCase();
      rest = keyed[2];
    } else {
      market = DAPI.test(rest.toUpperCase()) ? 'inverse-btc' : 'spot';
    }
  } else {
    return value;
  }
  return `BINANCE:${market}:${canonicalOf(market, rest)}`;
}

/** 递归改写对象里所有看起来像 instrument 的字符串（只动值，不动键）。 */
export function migrateValue(value) {
  if (typeof value === 'string') return migrateInstrument(value);
  if (Array.isArray(value)) return value.map((one) => migrateValue(one));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, migrateValue(one)]));
  }
  return value;
}

/** 解析 argv：目录 + 是否落盘。 */
export function parseArgs(argv) {
  const write = argv.includes('--write');
  const dirs = argv.filter((one) => !one.startsWith('--'));
  return { write, dirs: dirs.length === 0 ? ['.'] : dirs };
}

/** 收集一个工作区里的数据文件（图库 + 自选）。 */
export async function collectFiles(root) {
  const base = resolve(root, '.dsh', 'invest');
  const files = [];
  const charts = join(base, 'charts');
  let entries = [];
  try { entries = await readdir(charts, { withFileTypes: true }); } catch { entries = []; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = join(charts, entry.name, 'chart.json');
    try { await access(file); files.push(file); } catch { /* 没有文档 */ }
  }
  const watchlist = join(base, 'watchlist.json');
  try { await access(watchlist); files.push(watchlist); } catch { /* 没有自选 */ }
  return files;
}

/** 原子写 + 首次改写留备份。 */
async function writeAtomic(file, text) {
  const backup = `${file}.bak-identity`;
  try { await access(backup); } catch { await copyFile(file, backup); }
  const temp = `${file}.tmp-${process.pid}`;
  await writeFile(temp, text);
  await rename(temp, file);
}

/** CLI 入口。 */
async function main() {
  const { write, dirs } = parseArgs(process.argv.slice(2));
  let changed = 0;
  for (const root of dirs) {
    for (const file of await collectFiles(root)) {
      let parsed;
      try { parsed = JSON.parse(await readFile(file, 'utf8')); } catch {
        console.warn(`跳过（不是 JSON）: ${file}`);
        continue;
      }
      const next = migrateValue(parsed);
      if (JSON.stringify(next) === JSON.stringify(parsed)) continue;
      changed += 1;
      console.log(`${write ? '改写' : '将改写'}: ${file}`);
      if (write) await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
    }
  }
  console.log(`${write ? '已改写' : '需要改写'} ${changed} 个文件。${write ? '' : ' 加 --write 落盘。'}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
