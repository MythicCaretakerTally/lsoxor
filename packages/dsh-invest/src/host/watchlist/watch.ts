/**
 * 监听自选文件的**外部**改动（手改 JSON、另一个进程写盘）。
 *
 * 走目录监听而不是监听文件本身：写入是 `tmp → rename`，目标文件的 inode 每次都会换，
 * 监听文件句柄会漏掉后续写入。目录里的临时名、主文件与 `.bak` 都算一次变更。
 *
 * @module dsh-invest/host/watchlist/watch
 */

import { mkdirSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname } from 'node:path';

/**
 * 监听一个自选文件的目录。
 * @param file - `watchlist.json` 的绝对路径。
 * @param onChange - 目录项变化的回调（已过滤临时文件与备份）。
 * @returns 停止监听；目录不存在或监听器建不起来时是空操作。
 */
export function watchWatchlistFile(file: string, onChange: () => void): () => void {
  const name = basename(file);
  const temporaryPrefix = `.${name}.`;
  const directory = dirname(file);
  let watcher: FSWatcher | undefined;
  try {
    // 首次打开时目录可能还不存在；先建出来，否则监听器建不起来。
    mkdirSync(directory, { recursive: true });
    watcher = watch(directory, { persistent: false }, (_event, changed) => {
      const changedName = typeof changed === 'string' ? changed : '';
      if (changedName === name || changedName === `${name}.bak` || changedName.startsWith(temporaryPrefix)) {
        onChange();
      }
    });
  } catch {
    return () => undefined;
  }
  watcher.on('error', () => {
    // 监听失败只降级为「服务内写入事件」，不影响读取/写入。
  });
  return () => { watcher?.close(); };
}
