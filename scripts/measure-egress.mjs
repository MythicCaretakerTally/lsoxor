#!/usr/bin/env node
/**
 * 出站流量采样:读本机代理的控制面,按 host 汇总最近 N 秒的字节与连接数。
 *
 * 为什么要有它:「插件把流量烧光了」只能靠一个可复跑的数字说清,而
 * `/health` 里的计量只覆盖「经过我们出站面的请求」。这个脚本从**代理**那一侧看,
 * 所以它同时能证明「不是我们在拉」。
 *
 * 用法:
 *   node scripts/measure-egress.mjs [--host fapi.binance.com] [--seconds 60] [--controller http://127.0.0.1:39798]
 *
 * 注意:采样间隔 0.4 秒,**短于一个间隔就开合的连接会漏计** —— 所以输出是下限。
 */

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const value = process.argv[index];
  if (value?.startsWith('--')) args.set(value.slice(2), process.argv[index + 1]);
}

const controller = args.get('controller') ?? process.env['DSH_PROXY_CONTROLLER'] ?? 'http://127.0.0.1:39798';
const onlyHost = args.get('host');
const seconds = Number(args.get('seconds') ?? 60);
const INTERVAL_MS = 400;

if (!Number.isFinite(seconds) || seconds <= 0) {
  console.error('--seconds 必须是正数');
  process.exit(2);
}

/** 读一次连接表;控制面不可达时给一句人话。 */
async function readConnections() {
  try {
    const response = await fetch(`${controller}/connections`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    console.error(`读不到代理控制面 ${controller}:${error instanceof Error ? error.message : String(error)}`);
    console.error('代理没开时这是预期结果;开了的话用 --controller 指向它的 external-controller。');
    process.exit(1);
  }
}

const last = new Map();
let bytes = 0;
const byHost = new Map();
const startedAt = Date.now();

while (Date.now() - startedAt < seconds * 1_000) {
  const snapshot = await readConnections();
  const seen = new Set();
  for (const connection of snapshot.connections ?? []) {
    const host = connection?.metadata?.host ?? '';
    if (onlyHost !== undefined && host !== onlyHost) continue;
    const id = connection.id;
    const download = Number(connection.download ?? 0);
    const previous = last.get(id) ?? 0;
    const delta = Math.max(0, download - previous);
    last.set(id, download);
    seen.add(id);
    bytes += delta;
    byHost.set(host, (byHost.get(host) ?? 0) + delta);
  }
  // 关掉的连接不再跟踪:它的字节已经计过。
  for (const id of [...last.keys()]) if (!seen.has(id)) last.delete(id);
  await new Promise((resolve) => { setTimeout(resolve, INTERVAL_MS); });
}

const elapsed = (Date.now() - startedAt) / 1_000;
const mbPerMinute = bytes / elapsed * 60 / 1_000_000;
console.log(`采样 ${elapsed.toFixed(0)}s,${onlyHost === undefined ? '全部 host' : onlyHost}`);
console.log(`  下载 ${(bytes / 1_000_000).toFixed(2)} MB → ${mbPerMinute.toFixed(1)} MB/min(下限,0.4s 内的短连接会漏计)`);
const rows = [...byHost.entries()].sort((left, right) => right[1] - left[1]).slice(0, 10);
for (const [host, value] of rows) {
  console.log(`  ${(value / 1_000_000).toFixed(2).padStart(8)} MB  ${host}`);
}
