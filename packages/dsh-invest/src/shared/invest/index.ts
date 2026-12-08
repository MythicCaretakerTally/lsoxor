// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * M0 模型层的桶文件。
 *
 * 只在这里汇总，不在这里新增逻辑；`src/index.ts` 只把类型 re-export 给 provider，
 * 值（`marketKey` / `venueId` / `velaTimeframe` …）留给核心内部与测试使用 ——
 * provider 不能 value-import 核心。
 *
 * @module dsh-invest/shared/invest
 */

export * from './identity.ts';
export * from './timeframe.ts';
export * from './manifest.ts';
export * from './projection.ts';
export * from './validation.ts';
export * from './errors.ts';

export type { SocketLike } from './manifest.ts';

export * from './catalog.ts';
