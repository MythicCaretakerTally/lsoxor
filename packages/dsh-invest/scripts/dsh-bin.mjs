/**
 * 「用哪一个 dsh」的唯一解析点。
 *
 * 开发机/CI 上同时可能有全局 CLI、桌面内置包与源码 checkout，三者版本不同，
 * 而 `dsh web` 用哪一份决定了插件看到的是哪套宿主 API（例如 0.2.2-rc.3 才有
 * `conversation.input`）。所以脚本允许用 `DSH_BIN` 显式指定，并在启动时把
 * 解析到的路径与版本打印出来 —— 版本错位不再靠猜。
 *
 * @module dsh-invest/scripts/dsh-bin
 */

/** 默认的 dsh 命令（PATH 上的那份）。 */
export const DEFAULT_DSH_BIN = 'dsh';

/**
 * 解析 `DSH_BIN`。
 * @param env - 环境（测试注入）。
 * @returns 非空的可执行文件路径或命令名；没配/空白时回 `dsh`。
 */
export function resolveDshBin(env = process.env) {
  const raw = typeof env?.DSH_BIN === 'string' ? env.DSH_BIN.trim() : '';
  return raw === '' ? DEFAULT_DSH_BIN : raw;
}

/**
 * `pgrep -f` 用的模式：按 basename 匹配，永远带 `web` 子命令。
 *
 * 不能直接写死 `dsh web`：`DSH_BIN` 指向 `.../lib/bin.js` 时命令行里没有 `dsh`
 * 那一段，硬写会永远认为「没有在跑的实例」。
 * @param bin - 解析后的 dsh 路径/命令。
 * @returns 供 `pgrep -f` 使用的模式。
 */
export function dshWebPattern(bin = DEFAULT_DSH_BIN) {
  const base = String(bin).replace(/\\/g, '/').split('/').filter((one) => one !== '').pop() ?? DEFAULT_DSH_BIN;
  return `${base} web`;
}
