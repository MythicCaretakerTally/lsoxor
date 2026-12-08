// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档子系统的入口面。
 *
 * 对宿主只暴露两样东西:怎么建存储(`createDocumentStore`)、怎么校验文档
 * (`parseDocument`)。内部文件(`store.ts` / `shape.ts`)因此可以自由重构,
 * 而 `src/index.ts` 只依赖这一个门面 —— 路由层不该知道原子写的细节。
 *
 * @module dsh-invest/host/document
 */

export { createDocumentStore } from './store.ts';
export type {
  CommitResult,
  DocumentStore,
  DocumentStoreOptions,
  LoadResult,
} from './store.ts';
export { parseDocument } from './shape.ts';
export type { DocumentParseResult } from './shape.ts';
