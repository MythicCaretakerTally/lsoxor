/**
 * 真实网络冒烟(不进 CI,不进 `check:all`)。
 *
 * 单测用假端口钉住协议;这个脚本回答另一个问题:**上游今天还在不在、字段还对不对**。
 * 它真的读一次 Gamma 目录、一段 CLOB 概率序列、一份快照与一份简况。
 *
 * 依赖 `lib/index.js`(先 `pnpm run build`)。网络受限时用
 * `node --use-env-proxy scripts/network-smoke.mjs`(让 Node 走 `https_proxy`)。
 *
 * 退出码不是 0 的条件:目录为空、某段概率序列只有 ≤1 根 K 线、四个面里任何一个抛错。
 */
import { polymarketManifests } from '../lib/index.js';

/** 真出站面:把 fetch 包成 EgressPort 的形状。 */
const port = {
  async fetchJson(url) {
    const response = await fetch(url, { headers: { accept: 'application/json' } });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: response.status, body };
  },
};

/** 打印一行。 */
const say = (message) => console.log(message);

const [manifest] = polymarketManifests();
if (manifest === undefined) {
  console.error('manifest 工厂没有返回任何 venue');
  process.exit(1);
}

try {
  const rows = await manifest.facets.catalog.list('spot', port);
  say(`catalog: ${rows.length} 个 outcome`);
  if (rows.length === 0) throw new Error('目录为空');
  for (const row of rows.slice(0, 3)) say(`  · ${row.ticker} — ${row.description}`);

  const ticker = rows[0].ticker;
  const page = await manifest.facets.history.fetch({
    series: { venue: 'polymarket', family: 'spot', symbol: ticker, timeframe: '1d' },
    limit: 30,
  }, port);
  say(`history: ${ticker} 日线 ${page.bars.length} 根`);
  if (page.bars.length <= 1) throw new Error(`日线只有 ${page.bars.length} 根(回溯分页会断)`);
  const first = page.bars[0];
  const last = page.bars.at(-1);
  say(`  第一根 ${new Date(first.eventTime).toISOString()} close=${first.close}`);
  say(`  最后一根 ${new Date(last.eventTime).toISOString()} close=${last.close}`);

  const hourly = await manifest.facets.history.fetch({
    series: { venue: 'polymarket', family: 'spot', symbol: ticker, timeframe: '1h' },
    limit: 48,
  }, port);
  say(`history: 1h ${hourly.bars.length} 根`);
  if (hourly.bars.length <= 1) throw new Error('1h 只有 ≤1 根');

  const snapshot = await manifest.facets.snapshot.read(port);
  say(`snapshot: ${snapshot.tickers.length} 行;第一条 ${JSON.stringify(snapshot.tickers[0])}`);

  const profile = await manifest.facets.detail.profile({
    venue: 'polymarket',
    ticker,
    locale: 'zh',
  }, { fetchJson: port.fetchJson, now: () => Date.now(), warn: (message) => console.warn(message) });
  if (!profile.ok) throw new Error(`详情失败:${profile.code} ${profile.message}`);
  say(`detail: ${profile.data.title}(${profile.data.sections.length} 段)`);

  say('冒烟通过');
} catch (error) {
  console.error(`冒烟失败:${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
}
