/**
 * 契约层的公开面 —— 数据基础架构的第 ① 层。
 *
 * 双半与所有子插件都从这一个入口 import,**不许**深入子模块:这样"契约里有什么"
 * 有一个可枚举的清单,而拆分子模块是为了让 diff 可读,不是为了让人绕过去。
 *
 * 这一层必须保持**纯**:没有 IO、没有 `node:*`、没有 react、没有宿主服务。
 * 它会被同一个包的两半内联,也会被子插件的类型面引用 —— 任何一条依赖渗进来,
 * 都会同时污染这三处(约束见 AGENTS.md 的"布局"一节)。
 * @module dsh-invest/shared/market
 */

export * from './ids.ts';
export * from './time.ts';
export * from './result.ts';
export * from './coverage.ts';
export * from './series.ts';
