// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用**系统默认浏览器**打开授权页。
 *
 * DSH 没有暴露一个「打开任意 URL」的插件服务:`open-in-app` 只开目录/应用,
 * `present.open` 只开工作区文件。真正用默认浏览器打开页面的逻辑在宿主的
 * web 启动器里(`open <url>` / `xdg-open` / `cmd /c start`),这里按同一套
 * 平台命令实现一个小口子。
 *
 * 只在 host 本机执行;远程/SSH 下打开的是服务器那台机器的浏览器,所以直接
 * 返回 false,让浏览器半退化成弹窗/同标签页。
 *
 * @module dsh-invest-provider-viben/host/open-external
 */

import { spawn } from 'node:child_process';

/** 一次打开尝试的注入面(测试不真的起浏览器)。 */
export interface OpenExternalOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly spawn?: typeof spawn;
}

/** 平台 → 打开默认浏览器的命令。 */
export function browserCommand(
  platform: NodeJS.Platform,
  url: string,
): { readonly command: string; readonly args: readonly string[] } | undefined {
  if (platform === 'darwin') return { command: 'open', args: [url] };
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '""', url] };
  if (platform === 'linux') return { command: 'xdg-open', args: [url] };
  return undefined;
}

/**
 * 打开一个 http(s) 地址。
 * @returns 进程成功起起来了就是 true;平台不支持、SSH 或起不来时 false。
 */
export async function openExternal(url: string, options: OpenExternalOptions = {}): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const env = options.env ?? process.env;
  // SSH 下 host 的“默认浏览器”不是用户眼前那台机器。
  if ((env.SSH_CONNECTION ?? '') !== '' || (env.SSH_TTY ?? '') !== '') return false;

  const platform = options.platform ?? process.platform;
  const command = browserCommand(platform, url);
  if (command === undefined) return false;
  const run = options.spawn ?? spawn;

  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (value: boolean): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const child = run(command.command, [...command.args], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      });
      child.once('error', () => { settle(false); });
      child.once('spawn', () => {
        try {
          child.unref();
        } catch {
          /* 已退出也能忽略 */
        }
        settle(true);
      });
      // 极少数平台 spawn 既不 error 也不 spawn;别让登录无限等。
      const timer = setTimeout(() => { settle(false); }, 1_500);
      timer.unref?.();
    } catch {
      settle(false);
    }
  });
}
