/**
 * 这次 e2e 运行的环境事实：地址、隔离目录、唯一后缀。
 *
 * 只做读取与拼装，不碰页面。套件的 `helpers.ts` 从这里再导出，故事仍然
 * `import { appUrl } from './trading.ts'`，调用面不变。
 *
 * @module e2e/support/env
 */

/** 当前这次运行的、带 token 的 DSH 地址（由 scripts/e2e.mjs 注入）。 */
export function appUrl(): string {
  const url = process.env.DSH_E2E_URL;
  if (url === undefined || url === '') throw new Error('DSH_E2E_URL is not set');
  return url;
}

/** 隔离的 DSH_HOME；没注入时 undefined（引导状态这类文件级检查可跳过）。 */
export function dshHome(): string | undefined {
  const home = process.env['DSH_E2E_HOME'];
  return home === undefined || home === '' ? undefined : home;
}

/** 隔离的临时工作区（故事直接读盘时用）；没注入时抛错。 */
export function workspaceDir(): string {
  const dir = process.env['DSH_E2E_WORKSPACE'];
  if (dir === undefined || dir === '') throw new Error('DSH_E2E_WORKSPACE is not set');
  return dir;
}

/** 唯一后缀：故事之间共用一个工作区，资源 id 必须唯一。 */
let seq = 0;

/**
 * 造一个本次运行内唯一的 id。
 * @param prefix - 人类可读的前缀。
 * @returns `<prefix>-<时间戳36>-<序号>`。
 */
export function unique(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}
