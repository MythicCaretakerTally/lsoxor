// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布在磁盘上的位置。
 *
 * 目录形状和核心图库一致(`charts/<slug>/chart.json`):一张画布一个目录、一份 `layout.json`。
 * 目录名是创建时定下的 slug,**改名不动目录** —— 显示名在文档里。
 *
 * @module dsh-invest-canvas/host/paths
 */

import { join } from 'node:path';
import { isCanvasSlug } from '../shared/canvas.ts';

/** 一个工作区里的画布根:`<workspace>/.dsh/invest/canvas`。 */
export function canvasRoot(workspace: string): string {
  return join(workspace, '.dsh', 'invest', 'canvas');
}

/** 删除时暂存目录;点号开头,`list` 不会把它当成一张画布。 */
export function canvasTrashDir(root: string): string {
  return join(root, '.trash');
}

/**
 * 一张画布的目录。
 * @param root - `canvasRoot(workspace)`。
 * @param slug - 不可信输入。
 * @returns 目录绝对路径;slug 不合法时 undefined(调用方据此回 400/404)。
 */
export function canvasDir(root: string, slug: string): string | undefined {
  if (!isCanvasSlug(slug)) return undefined;
  return join(root, slug);
}

/** 一份画布文档的文件名。 */
export const CANVAS_FILE = 'layout.json';
