/** 默认的 dsh 命令（PATH 上的那份）。 */
export declare const DEFAULT_DSH_BIN: string;

/**
 * 解析 `DSH_BIN`。
 * @param env - 环境（测试注入）。
 * @returns 非空的可执行文件路径或命令名；没配/空白时回 `dsh`。
 */
export declare function resolveDshBin(env?: Record<string, unknown>): string;

/**
 * `pgrep -f` 用的模式：按 basename 匹配，永远带 `web` 子命令。
 * @param bin - 解析后的 dsh 路径/命令。
 * @returns 供 `pgrep -f` 使用的模式。
 */
export declare function dshWebPattern(bin?: string): string;
