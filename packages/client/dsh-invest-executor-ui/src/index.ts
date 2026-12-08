/**
 * executor 提供的客户端 UI 契约。
 *
 * 与 `dsh-invest-executor-ticket` 的旧 `variants.ts` 不同，这里把 ticket、
 * 持仓卡、挂单卡收进同一张按 `(pluginId, kind)` 解析的注册表：
 * - provider 的 client 半**直接 import 本包**注册组件；
 * - 组件只产出 action intent，提交、风控、审批仍由 session-ui 统一负责；
 * - 精确 kind 优先，其次该 plugin 的通配，最后由调用方回退到通用组件。
 *
 * 这张表是进程内、幂等的；同一个键、同一个切面重复注册会抛错。
 *
 * 执行会话页签是另一张表（`./session-tabs.ts`）：会话级、按命名空间 id 注册，
 * 不按 `(pluginId, kind)` 解析。
 *
 * @module dsh-invest-executor-ui
 */
export * from './types.ts';
export * from './registry.ts';
export * from './price-tone.ts';
export * from './order-card-frame.tsx';
export * from './order-card-frame-styles.ts';
export * from './fill-card-frame.tsx';
export * from './fill-card-frame-styles.ts';
export * from './position-card-frame.tsx';
export * from './position-card-frame-styles.ts';
export * from './instrument-text.ts';
export * from './number-format.ts';
export * from './date-format.ts';
export * from './order-book.ts';
export * from './instrument-detail-button.tsx';
export { MarketRail, OrderBook } from 'dsh-invest-executor-ticket';
export * from './provider-ui.tsx';
export * from './session-tabs.ts';
export * from './trade-sections.ts';
