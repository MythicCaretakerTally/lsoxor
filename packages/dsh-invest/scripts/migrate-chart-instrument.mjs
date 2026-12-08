/**
 * 一次性迁移：给旧 `chart.json` 补上结构化 `instrument`，并升到 schema 2。
 *
 * 新文档以 `instrument: { venue, market?, ticker, type?, name? }` 为唯一身份，
 * 不再落盘派生 `symbol`。旧文件没有 `instrument`（schema 0）或还带 `symbol`
 * （schema 1）—— 在启用新版本之前跑这个脚本改写一次。
 *
 * 幂等：已是 schema 2 且没有 `symbol` 的文件直接跳过；改写前留一份
 * `chart.json.pre-instrument.bak`（只留第一次的那份）。
 *
 * 用法（先 `pnpm run build`，脚本要用构建产物里的唯一解析实现）：
 *
 *   node packages/dsh-invest/scripts/migrate-chart-instrument.mjs <workspace>...
 *
 * 不给参数时用当前目录。
 *
 * @module dsh-invest/scripts/migrate-chart-instrument
 */

import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/*
 * 迁移脚本是一次性边界解析器：它不认识 venue manifest（旧文件里也没有），只能按
 * 全局市场键词表判断第二段是不是市场键。词表与 `shared/invest/identity.ts` 的
 * `marketOfKey` 同源；这里冻结一份，脚本不依赖构建产物，能在新版本启动之前跑。
 */
const MARKET_FAMILIES = new Set(['spot', 'margin', 'perp', 'future', 'option', 'stock', 'etf', 'fund', 'fx', 'prediction']);
const MARKET_PREFIXES = ['linear-', 'inverse-', 'future-', 'option-'];

/** 这一段是不是规范市场键。 */
function isMarketKey(key) {
  const value = key.trim().toLowerCase();
  return MARKET_FAMILIES.has(value) || MARKET_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/**
 * `VENUE[:MARKET]:TICKER` → `{ venue, market?, ticker }`。
 * @param symbol - 旧文档里的标的。
 * @returns 结构化身份；写法不认识时 undefined。
 */
function parseInstrumentRef(symbol) {
  const value = symbol.trim();
  const at = value.indexOf(':');
  if (at <= 0 || at === value.length - 1) return undefined;
  const venue = value.slice(0, at).trim().toLowerCase();
  const rest = value.slice(at + 1).trim();
  if (venue === '' || rest === '') return undefined;
  const colon = rest.indexOf(':');
  if (colon <= 0) return { venue, ticker: rest };
  const head = rest.slice(0, colon).trim();
  const ticker = rest.slice(colon + 1).trim();
  if (ticker === '' || !isMarketKey(head)) return { venue, ticker: rest };
  return { venue, market: head, ticker };
}

/** 结构化身份 → Vela 串（市场轴不进串）。 */
function velaSymbolOf(parts) {
  return `${parts.venue}:${parts.ticker}`;
}

/** 一个文件是否是普通对象。 */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 目录里的 slug（点开头跳过）。 */
async function chartSlugs(chartsDir) {
  try {
    const entries = await readdir(chartsDir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * 迁移一个文件。
 * @param file - `chart.json` 的绝对路径。
 * @returns `'migrated'` / `'skipped'` / `'failed'`。
 */
async function migrateFile(file) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return 'skipped';
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    console.warn(`跳过（不是 JSON）：${file}`);
    return 'failed';
  }
  if (!isRecord(doc)) {
    console.warn(`跳过（不是对象）：${file}`);
    return 'failed';
  }
  const structured = isRecord(doc.instrument)
    && typeof doc.instrument.venue === 'string'
    && typeof doc.instrument.ticker === 'string';
  if (structured && doc.schemaVersion === 2 && doc.symbol === undefined) return 'skipped';
  if (!structured && (typeof doc.symbol !== 'string' || doc.symbol.trim() === '')) {
    console.warn(`跳过（没有 symbol）：${file}`);
    return 'failed';
  }
  const parts = structured ? doc.instrument : parseInstrumentRef(doc.symbol);
  if (parts === undefined) {
    console.warn(`跳过（symbol 不认识）：${file}`);
    return 'failed';
  }
  const instrument = {
    venue: parts.venue,
    ...(parts.market === undefined ? {} : { market: parts.market }),
    ticker: parts.ticker,
  };
  const workspaceInstruments = {};
  const workspace = isRecord(doc.workspace) && Array.isArray(doc.workspace.charts)
    ? {
      ...doc.workspace,
      charts: doc.workspace.charts.map((cell) => {
        if (!isRecord(cell) || typeof cell.id !== 'string' || typeof cell.symbol !== 'string') return cell;
        const cellParts = parseInstrumentRef(cell.symbol);
        if (cellParts === undefined) return cell;
        const cellInstrument = {
          venue: cellParts.venue,
          ...(cellParts.market === undefined ? {} : { market: cellParts.market }),
          ticker: cellParts.ticker,
        };
        workspaceInstruments[cell.id] = cellInstrument;
        return { ...cell, symbol: velaSymbolOf(cellInstrument) };
      }),
    }
    : doc.workspace;
  const next = {
    ...doc,
    schemaVersion: 2,
    instrument,
    ...(workspace === undefined ? {} : { workspace }),
    ...(Object.keys(workspaceInstruments).length === 0 ? {} : { workspaceInstruments }),
  };
  delete next.symbol;
  try {
    await stat(`${file}.pre-instrument.bak`);
  } catch {
    await writeFile(`${file}.pre-instrument.bak`, raw);
  }
  const temp = `${file}.tmp-migrate`;
  await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`);
  await rename(temp, file);
  return 'migrated';
}

const roots = process.argv.slice(2).map((one) => resolve(one));
if (roots.length === 0) roots.push(process.cwd());

const counts = { migrated: 0, skipped: 0, failed: 0 };
for (const target of roots) {
  // 也接受单个 chart.json（e2e 固定件这类不在工作区里的文件）。
  if (target.endsWith('.json')) {
    const outcome = await migrateFile(target);
    counts[outcome] += 1;
    if (outcome === 'migrated') console.log(`迁移 ${target}`);
    continue;
  }
  const chartsDir = join(target, '.dsh', 'invest', 'charts');
  const slugs = await chartSlugs(chartsDir);
  if (slugs.length === 0) {
    console.log(`(没有图) ${chartsDir}`);
    continue;
  }
  for (const slug of slugs) {
    const file = join(chartsDir, slug, 'chart.json');
    const outcome = await migrateFile(file);
    counts[outcome] += 1;
    if (outcome === 'migrated') console.log(`迁移 ${file}`);
  }
}
console.log(`完成：迁移 ${counts.migrated}，跳过 ${counts.skipped}，失败 ${counts.failed}`);
