/**
 * 行情湖的端到端验证（无 Playwright，纯 HTTP）。
 *
 * 回答的是 vitest/verify 回答不了的问题：**真的装进 DSH、真的起 web、真的从
 * /dsh-invest/lake/* 走一遍控制面，磁盘上真的出现行情文件吗？**
 *
 * 与 `e2e.mjs` 同一套隔离：临时 HOME + 临时工作区 + 临时 profile，跑完即删。
 * 公共行情端点可达时验证「回填 → 落盘 → 覆盖」；不可达时把它标成 SKIP，
 * 控制面与文件布局仍然照验。
 *
 * 用法：`node scripts/e2e-lake.mjs`
 *
 * @module scripts/e2e-lake
 */

import { execFileSync, spawn } from 'node:child_process';
import { access, mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachMarketCache } from './e2e-market-cache.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORE_DIR = join(ROOT, 'packages', 'dsh-invest');
const BINANCE_DIR = join(ROOT, 'integrations', 'dsh-invest-provider-binance');
const CCXT_DIR = join(ROOT, 'integrations', 'dsh-invest-provider-ccxt');

const failures = [];
const skipped = [];
function check(ok, label, detail = '') {
  if (ok) {
    console.log(`  ✓ ${label}`);
    return;
  }
  console.error(`  ✗ ${label}${detail === '' ? '' : ` —— ${detail}`}`);
  failures.push(label);
}

function requireDsh() {
  try {
    execFileSync('dsh', ['--version'], { stdio: 'ignore' });
  } catch {
    throw new Error('PATH 里找不到 `dsh`。');
  }
}

function run(command, args, env) {
  execFileSync(command, args, { stdio: 'inherit', env });
}

function runOptional(command, args, env) {
  try {
    execFileSync(command, args, { stdio: 'ignore', env });
  } catch {
    /* 首次删除必然失败 */
  }
}

function startDsh(home, workspace) {
  const child = spawn('dsh', ['web', '--no-open', '--port', '0'], {
    cwd: workspace,
    env: { ...process.env, HOME: home, DSH_HOME: home, DSH_INVEST_WORKSPACE: workspace },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const url = new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => reject(new Error(`dsh web 90 秒内没有打印 URL。输出:\n${output}`)), 90_000);
    const onData = (chunk) => {
      output += chunk.toString();
      const match = /http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/.exec(output);
      if (match !== null) {
        clearTimeout(timer);
        resolveUrl(match[0]);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`dsh web 提前退出（${String(code)}）。输出:\n${output}`));
    });
  });
  return { child, url, output: () => output };
}

async function stopChild(child) {
  if (child === undefined || child.exitCode !== null) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 8_000;
  while (child.exitCode === null && Date.now() < deadline) {
    await new Promise((resolveWait) => { setTimeout(resolveWait, 100); });
  }
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function reachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    return response.ok;
  } catch {
    return false;
  }
}

function apiClient(base, token) {
  let cookie = '';
  return {
    async login() {
      const response = await fetch(`${base}/?token=${token}`, { redirect: 'manual' });
      const setCookie = response.headers.getSetCookie?.() ?? [];
      cookie = setCookie.map((one) => one.split(';')[0]).join('; ');
      return { status: response.status, cookie };
    },
    async call(path, init = {}) {
      const response = await fetch(`${base}${path}`, {
        ...init,
        headers: {
          ...(cookie === '' ? {} : { cookie }),
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(init.headers ?? {}),
        },
      });
      const text = await response.text();
      let body;
      try { body = JSON.parse(text); } catch { body = text; }
      return { status: response.status, body };
    },
  };
}

async function main() {
  requireDsh();
  const home = await mkdtemp(join(tmpdir(), 'dsh-invest-lake-e2e-'));
  const releaseMarketCache = await attachMarketCache(home, { root: ROOT, log: (line) => console.log(line) });
  const documents = join(home, 'documents');
  const workspace = join(documents, 'deepseek-harness', 'default-workspace');
  const env = { ...process.env, HOME: home, DSH_HOME: home };
  let dsh;
  let exitCode = 1;

  try {
    await mkdir(workspace, { recursive: true });
    const workspaceLake = join(workspace, '.dsh', 'invest', 'lake');
    await mkdir(workspaceLake, { recursive: true });
    runOptional('dsh', ['plugin', '--profile', 'web', 'remove', 'dsh-invest'], env);
    runOptional('dsh', ['plugin', '--profile', 'web', 'remove', 'dsh-invest-provider-ccxt'], env);
    runOptional('dsh', ['plugin', '--profile', 'web', 'remove', 'dsh-invest-provider-binance'], env);
    run('dsh', ['plugin', '--profile', 'web', 'add', CORE_DIR], env);
    run('dsh', ['plugin', '--profile', 'web', 'add', BINANCE_DIR], env);
    run('dsh', ['plugin', '--profile', 'web', 'add', CCXT_DIR], env);
    process.env.DSH_INVEST_CCXT_MODULE = join(ROOT, 'e2e', 'fixtures', 'mock-ccxt.mjs');
    await writeFile(
      join(home, 'profiles', 'web', 'cordis.patch.yml'),
      `- id: workspace-controller\n  config:\n    documentsDirectory: ${JSON.stringify(documents)}\n    documentsLookupTimeoutMs: 10000\n`,
      'utf8',
    );

    dsh = startDsh(home, workspace);
    const appUrl = await dsh.url;
    const parsed = new URL(appUrl);
    const token = parsed.searchParams.get('token') ?? '';
    const base = `${parsed.protocol}//${parsed.host}`;
    console.log(`\n[e2e-lake] DSH: ${base}  (home=${home})`);

    const api = apiClient(base, token);
    const login = await api.login();
    console.log(`[e2e-lake] 登录: HTTP ${login.status}, cookie=${login.cookie === '' ? '(无)' : '有'}`);

    let status = await api.call('/dsh-invest/lake/status');
    if (status.status === 401) {
      // 有些宿主只认 Bearer；再试一次。
      status = await api.call('/dsh-invest/lake/status', { headers: { authorization: `Bearer ${token}` } });
    }
    check(status.status === 200, 'GET /lake/status 200', `HTTP ${status.status} ${JSON.stringify(status.body).slice(0, 200)}`);
    console.log('[e2e-lake] status.root =', status.body?.root);
    check(status.body?.readOnly === false, '写者拿到了锁（readOnly=false）');
    const venues = Array.isArray(status.body?.venues) ? status.body.venues : [];
    check(venues.some((v) => v.venue === 'binance' && v.marketType === 'usdm'), 'status 里有 binance/usdm', JSON.stringify(venues));

    const venuesRes = await api.call('/dsh-invest/lake/venues');
    const drivers = Array.isArray(venuesRes.body?.drivers) ? venuesRes.body.drivers : [];
    check(drivers.some((d) => d.id === 'binance' && d.kinds.includes('trade') && d.weightPerMinute === 2400),
      '/lake/venues 报告 binance 驱动', JSON.stringify(venuesRes.body));
    check(drivers.some((d) => d.id === 'gate' && d.kinds.includes('trade') && d.marketTypes?.includes('spot')),
      '/lake/venues 报告 ccxt gate 驱动', JSON.stringify(venuesRes.body));

    const scopeRes = await api.call('/dsh-invest/lake/subscriptions');
    check(scopeRes.status === 200 && typeof scopeRes.body?.revision === 'number', 'GET /lake/subscriptions', JSON.stringify(scopeRes.body).slice(0, 120));

    const scope = {
      version: 1,
      revision: scopeRes.body?.revision ?? 1,
      subscriptions: [
        { venue: 'binance', marketType: 'usdm', symbols: ['BTCUSDT'], kinds: ['trade'], tf: ['5m'], since: '-2d' },
        { venue: 'gate', marketType: 'spot', symbols: ['BTC%2FUSDT'], kinds: ['trade'], tf: ['5m'], since: '-2d' },
      ],
    };
    const putRes = await api.call('/dsh-invest/lake/subscriptions', { method: 'PUT', body: JSON.stringify(scope) });
    check(putRes.status === 200 && putRes.body?.revision === scope.revision + 1, 'PUT 订阅成功且 revision+1', JSON.stringify(putRes.body).slice(0, 200));

    const stale = await api.call('/dsh-invest/lake/subscriptions', { method: 'PUT', body: JSON.stringify(scope) });
    check(stale.status === 409, '旧 revision 写入被拒（409）', `HTTP ${stale.status}`);

    // CCXT 用 mock 模块,回填完全本地;这条不依赖公网。
    const gateNow = Date.now();
    const gateEnqueue = await api.call('/dsh-invest/lake/backfill', {
      method: 'POST',
      body: JSON.stringify({ seriesIds: ['gate:spot:BTC%2FUSDT:trade:5m'], from: gateNow - 12 * 3_600_000, to: gateNow }),
    });
    check(gateEnqueue.status === 202, 'POST /lake/backfill（gate）入队', JSON.stringify(gateEnqueue.body));
    const gateDir = join(workspaceLake, 'gate', 'spot', 'BTC%2FUSDT', 'trade', '5m');
    let gateFiles = [];
    const gateDirDeadline = Date.now() + 90_000;
    while (Date.now() < gateDirDeadline) {
      gateFiles = await readdir(gateDir).catch(() => []);
      if (gateFiles.some((name) => name === 'tail.jsonl' || name.endsWith('.parquet'))) break;
      await new Promise((resolveWait) => { setTimeout(resolveWait, 2_000); });
    }
    check(gateFiles.some((name) => name === 'tail.jsonl' || name.endsWith('.parquet')),
      'gate 磁盘上真的出现 tail/part', `${gateDir}: ${JSON.stringify(gateFiles)}`);

    const network = await reachable('https://fapi.binance.com/fapi/v1/ping');
    if (!network) {
      skipped.push('真实行情回填（fapi.binance.com 不可达）');
      console.log('  - SKIP 真实行情回填：fapi.binance.com 不可达');
    } else {
      const now = Date.now();
      const enqueue = await api.call('/dsh-invest/lake/backfill', {
        method: 'POST',
        body: JSON.stringify({ seriesIds: ['binance:linear-usdt:BTCUSDT:trade:5m'], from: now - 12 * 3_600_000, to: now }),
      });
      check(enqueue.status === 202 && typeof enqueue.body?.id === 'number', 'POST /lake/backfill 入队', JSON.stringify(enqueue.body));

      const deadline = Date.now() + 150_000;
      let series = [];
      while (Date.now() < deadline) {
        const listed = await api.call('/dsh-invest/lake/series?venue=binance&symbol=BTCUSDT');
        series = Array.isArray(listed.body?.series) ? listed.body.series : [];
        if (series.length > 0) break;
        await new Promise((resolveWait) => { setTimeout(resolveWait, 5_000); });
      }
      check(series.length > 0, '回填后 /lake/series 出现序列', JSON.stringify(series).slice(0, 200));
      check((series[0]?.lastTs ?? 0) > 0, '序列有覆盖（lastTs > 0）', JSON.stringify(series[0]));

      const seriesDir = join(workspaceLake, 'binance', 'usdm', 'BTCUSDT', 'trade', '5m');
      const files = await readdir(seriesDir).catch(() => []);
      check(files.some((name) => name === 'tail.jsonl' || name.endsWith('.parquet')),
        '磁盘上真的出现 tail/part', `${seriesDir}: ${JSON.stringify(files)}`);
    }

    const pause = await api.call('/dsh-invest/lake/pause', { method: 'POST', body: JSON.stringify({ venue: 'binance' }) });
    check(pause.status === 200, 'POST /lake/pause 200');
    const paused = await api.call('/dsh-invest/lake/status');
    const binance = (paused.body?.venues ?? []).find((v) => v.venue === 'binance' && v.marketType === 'usdm');
    check(binance?.state === 'paused', '暂停后 status 是 paused', JSON.stringify(binance));

    const rebuild = await api.call('/dsh-invest/lake/rebuild-cache', { method: 'POST' });
    check(rebuild.status === 202, 'POST /lake/rebuild-cache 202', `HTTP ${rebuild.status}`);
    const afterRebuild = await api.call('/dsh-invest/lake/status');
    check(afterRebuild.status === 200, '重建后 /lake/status 仍可用', `HTTP ${afterRebuild.status}`);

    await api.call('/dsh-invest/lake/resume', { method: 'POST', body: JSON.stringify({ venue: 'binance' }) });
    const resumed = await api.call('/dsh-invest/lake/status');
    const resumedBinance = (resumed.body?.venues ?? []).find((v) => v.venue === 'binance' && v.marketType === 'usdm');
    check(resumedBinance?.state !== 'paused', '恢复后不再 paused', JSON.stringify(resumedBinance));

    access(join(workspaceLake, '_cache', 'lake.sqlite')).then(
      () => check(true, '缓存文件存在'),
      () => check(false, '缓存文件存在'),
    );
    await new Promise((resolveWait) => { setTimeout(resolveWait, 200); });
  } finally {
    await stopChild(dsh?.child);
    await releaseMarketCache();
    await rm(home, { recursive: true, force: true });
  }

  console.log('');
  if (skipped.length > 0) console.log(`[e2e-lake] 跳过 ${skipped.length} 项：${skipped.join('；')}`);
  if (failures.length > 0) {
    console.error(`[e2e-lake] 失败 ${failures.length} 项。`);
    process.exitCode = 1;
    return;
  }
  exitCode = 0;
  console.log('[e2e-lake] 全部通过。');
  process.exitCode = exitCode;
}

await main();
