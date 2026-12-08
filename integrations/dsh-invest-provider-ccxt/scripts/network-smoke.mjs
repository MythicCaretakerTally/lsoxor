/**
 * 真实公网烟测：对每个声明 `has.fetchOHLCV` 的 ccxt 交易所拉 5 根 1h K 线。
 *
 * 这是**可达性报告**，不是 CI 门禁：地区封锁、Cloudflare、需要 Key 的私有端点都会
 * 让某一家失败。报告逐所写清 ok / fail / 原因，用来区分「代码路径坏」与「这台机器
 * 到不了那家交易所」。
 *
 * 用法：node scripts/network-smoke.mjs [--concurrency 6] [--timeout 15000]
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? Number(args[index + 1]) : fallback;
};
const CONCURRENCY = Math.max(1, option('concurrency', 6));
const TIMEOUT = Math.max(1000, option('timeout', 15_000));

const module = await import('ccxt');
const table = module.default ?? module;
const ids = [...table.exchanges];

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => { setTimeout(() => reject(new Error(`timeout ${ms}ms`)), ms); }),
  ]);
}

async function one(id) {
  const started = Date.now();
  const Constructor = table[id];
  if (typeof Constructor !== 'function') return { id, status: 'skip', reason: 'no constructor' };
  try {
    const exchange = new Constructor({ enableRateLimit: true });
    if (exchange.has?.fetchOHLCV !== true && exchange.has?.fetchOHLCV !== 'emulated') {
      return { id, status: 'skip', reason: 'fetchOHLCV unsupported' };
    }
    await withTimeout(exchange.loadMarkets(), TIMEOUT);
    const markets = Object.values(exchange.markets ?? {});
    const spot = markets.find((market) => market.spot === true && market.active !== false);
    const perp = markets.find((market) => (market.contract === true || market.swap === true) && market.active !== false);
    const market = spot ?? perp;
    if (market === undefined) return { id, status: 'skip', reason: 'no active market' };
    // 有些交易所(pacifica)要求 since;给 24h 前,与实际 venue 的调用形状一致。
    const since = Date.now() - 24 * 3_600_000;
    const rows = await withTimeout(exchange.fetchOHLCV(market.symbol, '1h', since, 5), TIMEOUT);
    const bars = Array.isArray(rows) ? rows.length : 0;
    return { id, status: bars > 0 ? 'ok' : 'fail', symbol: market.symbol, bars, ms: Date.now() - started };
  } catch (error) {
    return {
      id,
      status: 'fail',
      reason: error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 200) : String(error).slice(0, 200),
      ms: Date.now() - started,
    };
  }
}

const queue = [...ids];
const results = [];
async function worker() {
  for (;;) {
    const id = queue.shift();
    if (id === undefined) return;
    const result = await one(id);
    results.push(result);
    console.info(`[ccxt-smoke] ${result.status.padEnd(4)} ${id}${result.reason === undefined ? '' : ` — ${result.reason}`}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
results.sort((a, b) => a.id.localeCompare(b.id));

const summary = {
  at: new Date().toISOString(),
  total: ids.length,
  ok: results.filter((one) => one.status === 'ok').length,
  fail: results.filter((one) => one.status === 'fail').length,
  skip: results.filter((one) => one.status === 'skip').length,
};
const out = join(ROOT, 'artifacts', 'ccxt-network');
await mkdir(out, { recursive: true });
await writeFile(join(out, 'report.json'), `${JSON.stringify({ summary, results }, null, 2)}\n`, 'utf8');
console.info(`\n[ccxt-smoke] ${JSON.stringify(summary)}`);
console.info(`[ccxt-smoke] report: ${join(out, 'report.json')}`);
