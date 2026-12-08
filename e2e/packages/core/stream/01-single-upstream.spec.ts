// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：一个工作区对同一个 venue 只挂**一条**上游 WebSocket。
 *
 * 行为轨迹：在临时工作区里起一个只统计 CONNECT 的本地 HTTP 代理 → 把它写进
 * `settings.json` → 界面上建 paper 账户、建策略（白名单两只）、建并启动 Executor Session →
 * 回到图表。
 *
 * 为什么用代理来数：合并推送的收益是**宿主侧的连接数**，浏览器里看不见，而
 * `lsof` 在这台机器的 Playwright worker 里对 e2e 宿主进程看不到 socket（同一条命令
 * 在 shell 里能看见）。代理是这里唯一稳定的观测点，而且它测的正是用户真实走的路径
 * （宿主 → 代理 CONNECT → 交易所）。
 *
 * 判据：盯盘盯两只（BTC/ETH）+ 图表一只，`data-stream.binance.vision:443` 的
 * CONNECT 隧道任何时刻都只能是 1 条。合并之前这里是 2~3 条。
 *
 * @module e2e/packages/core/stream/single-upstream
 */

import { mkdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { dismissStartupGates, openChartTabs } from '../../../support/chart.ts';
import { createExecutorSession, createStrategy, enterTrading, startExecutorSession, unique } from '../../../support/trading.ts';

/** 只做 CONNECT 隧道、并把目标 host 记下来的本地代理。 */
async function startProxy(): Promise<{
  url: string;
  /** 累计的 CONNECT 目标（重连也算一条，只用来看全貌）。 */
  tunnels: string[];
  /** 此刻还开着的隧道目标。 */
  openTunnels(): string[];
  close(): Promise<void>;
}> {
  const tunnels: string[] = [];
  const open = new Map<number, string>();
  let nextTunnel = 0;
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => { sockets.delete(socket); });
    // CONNECT 头可能和 TLS ClientHello 粘在同一个包里,必须按 \r\n\r\n 切开,
    // 剩下的字节原样转给上游 —— 多转一个字节,OpenSSL 就会报 packet length too long。
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', onData);
      const head = buffer.subarray(0, end).toString('latin1');
      const match = /^CONNECT ([^\s:]+):(\d+) HTTP\/1\.[01]/i.exec(head);
      if (match === null) {
        socket.end('HTTP/1.1 405 Method Not Allowed\r\n\r\n');
        return;
      }
      const host = match[1]!;
      const port = Number(match[2]);
      tunnels.push(host);
      const tunnelId = nextTunnel++;
      open.set(tunnelId, host);
      const rest = buffer.subarray(end + 4);
      const upstream = net.connect(port, host, () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (rest.length > 0) upstream.write(rest);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
      sockets.add(upstream);
      upstream.on('close', () => { sockets.delete(upstream); open.delete(tunnelId); });
      socket.on('close', () => { open.delete(tunnelId); });
      upstream.on('error', () => { socket.destroy(); });
      socket.on('error', () => { upstream.destroy(); });
    };
    socket.on('data', onData);
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('proxy: no port');
  return {
    url: `http://127.0.0.1:${address.port}`,
    tunnels,
    openTunnels: () => [...open.values()],
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    },
  };
}

test.describe('US 合并推送', () => {
  test('盯盘两只 + 图表一只,宿主只开一条上游连接', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const workspace = process.env.DSH_E2E_WORKSPACE ?? '';
    expect(workspace).not.toBe('');

    /*
     * 前面的故事可能留下仍在运行的 Executor Session；盯盘订阅会一直占着 binance 的 Hub slot，
     * 而 slot 会按 workspace 复用旧连接（旧代理）。先停掉它们并等宽限期过去，
     * 否则本故事拿到的不是自己新建的代理连接。
     */
    const base = process.env['DSH_E2E_URL'] ?? '';
    const api = (path: string): string => new URL(path, base).toString();
    const headers = { 'x-dsh-invest-workspace': workspace };
    const sessionsResponse = await page.request.get(api('/dsh-invest/executor-sessions'), { headers });
    const sessions = await sessionsResponse.json() as Array<{ executorSessionId?: string; status?: string }>;
    for (const session of sessions) {
      if (session.executorSessionId === undefined || session.status !== 'running') continue;
      await page.request.post(api(`/dsh-invest/executor-sessions/${encodeURIComponent(session.executorSessionId)}/stop`), { headers });
    }
    await page.waitForTimeout(31_000);

    // 保存故事前的设置，结束时恢复（默认代理是后续故事访问公网的前提）。
    const before = await (await page.request.get(api('/dsh-invest/settings'), { headers })).json() as {
      settings?: unknown;
    };
    const originalSettings = before.settings ?? before;

    // 1) 起代理并写进工作区设置：宿主之后的每一条上游 WS 都会经过它。
    const proxy = await startProxy();
    await mkdir(join(workspace, '.dsh', 'invest'), { recursive: true });
    await writeFile(
      join(workspace, '.dsh', 'invest', 'settings.json'),
      JSON.stringify({ schemaVersion: 1, proxy: { enabled: true, url: proxy.url } }, null, 2),
      'utf8',
    );
    // 设置读取有内存缓存；外部改文件不会让它失效。用 API PUT，且不要先加载页面：
    // 页面一加载就可能建 Hub slot，之后的 PUT 改不了那条旧连接的代理。
    const settingsResponse = await page.request.put(api('/dsh-invest/settings'), {
      headers: { ...headers, 'content-type': 'application/json' },
      data: { schemaVersion: 1, proxy: { enabled: true, url: proxy.url } },
    });
    expect(settingsResponse.status()).toBe(200);
    const upstream = (): string[] => proxy.openTunnels().filter((host) => host === 'data-stream.binance.vision');
    try {
      // 2) 策略 seed 进工作区，Executor Session 走界面。paper Executor Session 自带 per-Executor Session 账户。
      await enterTrading(page);

      const strategyId = unique('e2e-stream');
      await createStrategy(page, strategyId, 'E2E Stream', 'BTC/USDT,ETH/USDT');

      // Executor Session 走界面：HTTP 建 Executor Session 没有 sessionId，盯盘会按默认工作区解析代理。
      await createExecutorSession(page, 'E2E Stream Executor Session', 'full-access', { executorId: 'paper:binance:spot', cash: '10000' });
      await startExecutorSession(page);

      // 3) 等盯盘订阅生效：上游隧道必须出现，而且**只能**有一条。
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline && upstream().length === 0) {
        await page.waitForTimeout(1_000);
      }
      expect(upstream().length, `隧道：${JSON.stringify(proxy.tunnels)}`).toBeGreaterThan(0);

      // 4) 采样 15 秒：任何时刻都不许出现第二条。
      let peak = 0;
      const samples: number[] = [];
      for (let index = 0; index < 15; index += 1) {
        await page.waitForTimeout(1_000);
        const count = upstream().length;
        samples.push(count);
        peak = Math.max(peak, count);
      }
      expect(peak, `采样：${JSON.stringify(samples)}；隧道：${JSON.stringify(proxy.tunnels)}`).toBe(1);
      await page.screenshot({ path: testInfo.outputPath('01-watching.png'), fullPage: true });

      // 5) 再叠加一个消费者：图表（默认 BTCUSDT，与白名单里的 BTC 同一条频道）。
      await dismissStartupGates(page);
      await openChartTabs(page);
      await page.waitForTimeout(10_000);
      expect(upstream().length, `图表起来之后：${JSON.stringify(proxy.tunnels)}`).toBe(1);
      await page.screenshot({ path: testInfo.outputPath('02-with-chart.png'), fullPage: true });

      // eslint-disable-next-line no-console
      console.log('CONNECT 隧道:', proxy.tunnels.join(', '));
    } finally {
      // 后续故事共用同一工作区；代理关掉后必须把设置恢复，否则它们的出站都会打到死端口。
      // 工作区设置可能是之前故事留下的 disabled；恢复成宿主环境的 HTTP 代理，
      // 后续下载/行情故事才能访问公网。
      const envProxy = process.env['http_proxy'] ?? process.env['HTTP_PROXY'];
      const restore = envProxy === undefined || envProxy === ''
        ? originalSettings
        : { schemaVersion: 1, proxy: { enabled: true, url: envProxy } };
      await page.request.put(api('/dsh-invest/settings'), {
        headers: { ...headers, 'content-type': 'application/json' },
        data: restore,
      }).catch(() => undefined);
      await proxy.close();
    }
  });
});
