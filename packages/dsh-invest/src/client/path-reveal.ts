/**
 * 让用户在系统文件管理器里打开一个宿主目录。
 *
 * 行情湖默认落在 `~/.dsh/invest/lake`（工作区里没有 `.dsh/invest/lake` 时），它在
 * 工作区之外，侧栏的 `dsh-resource://` 资源面打不开它；宿主的
 * `session.openWorkspacePath` 是唯一按**绝对宿主路径**驱动的入口。
 *
 * 它是可选能力：宿主没有这个 Remote（网页端、旧宿主）时一切都照常，只是页面不画
 * 「打开目录」按钮。所以这里用动态注入 + 形状再证，失败开放，不阻塞插件启动。
 *
 * @module dsh-invest/client/path-reveal
 */

import { describeError } from '../shared/errors.ts';
import type { ClientCtx } from './types.ts';

/** 一次「在文件管理器里显示目录」的操作。 */
export type RevealPath = (path: string) => Promise<boolean>;

interface SessionRemoteFace {
  openWorkspacePath?(request: { readonly path: string; readonly action: 'reveal' }): Promise<unknown>;
}

let revealer: RevealPath | undefined;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * 装好 reveal 能力。服务晚到，所以用动态注入。
 * @param ctx - 客户端 context。
 * @param warn - 诊断出口。
 */
export function installPathReveal(ctx: ClientCtx, warn: (message: string) => void): void {
  if (typeof ctx.inject !== 'function') return;
  try {
    ctx.inject(['remote.session'], (injected) => {
      const face = asRecord(injected.get('remote.session')) as SessionRemoteFace | null;
      const open = face?.openWorkspacePath;
      if (typeof open !== 'function') {
        revealer = undefined;
        return undefined;
      }
      revealer = async (path) => {
        try {
          // 真实实现是类方法/代理方法；拆成裸函数调用会丢 this，与 sidebarRight 同一条坑。
          const result = await (open as (this: unknown, request: { readonly path: string; readonly action: 'reveal' }) => Promise<unknown>)
            .call(face, { path, action: 'reveal' });
          return asRecord(result)?.['ok'] === true;
        } catch (error) {
          warn(`打开目录失败:${describeError(error)}`);
          return false;
        }
      };
      return () => {
        revealer = undefined;
      };
    });
  } catch (error) {
    warn(`安装打开目录能力失败:${describeError(error)}`);
  }
}

/**
 * 打开一个宿主目录；能力未安装时返回 `false`（不抛错）。
 * @param path - 宿主绝对路径。
 * @returns 宿主是否接受并打开了它。
 */
export function revealInstalledPath(path: string): Promise<boolean> {
  return revealer === undefined ? Promise.resolve(false) : revealer(path);
}
