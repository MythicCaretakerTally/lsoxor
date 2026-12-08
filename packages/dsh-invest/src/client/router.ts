// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 路径路由表:路径 → 页面组件。
 *
 * 用 `Map` 而不是普通对象:插入顺序就是 `ready` 上报给宿主的 `paths` 顺序,
 * 而路径集合里不该出现重复项。`replace` 单独存在是因为页面的**填充**与**注册**
 * 是两件事 —— 计划 03 只登记 `chart` 这个占位路径(已知它会被填上,但现在还没有
 * 组件),计划 04 才把组件填进去;`Map.set` 对已有键不改变位置,所以顺序稳定。
 *
 * 组件类型刻意是 `unknown`:核心不认识页面组件的 props,只负责把它交给 React。
 * @module dsh-invest/client/router
 */

/** 一个页面在路由表里的形态(由消费方解释)。 */
export type PageComponent = unknown;

/** 路径路由表。 */
export interface Router {
  /**
   * 登记一个路径。
   * @param path - 路径(空串也允许,由调用方定义语义)。
   * @param component - 页面组件。
   * @returns 幂等 disposer;只有「现在挂着的还是我这一项」时才真的删。
   */
  register(path: string, component: PageComponent): () => void;
  /**
   * 装入/更新一个路径,不改变已有路径的顺序。
   * @param path - 路径。
   * @param component - 页面组件。
   */
  replace(path: string, component: PageComponent): void;
  /** 取路径对应的组件。 */
  resolve(path: string): PageComponent | undefined;
  /** 这个路径登记过没有(不管组件是否已经填上)。 */
  has(path: string): boolean;
  /** 全部路径,注册顺序。 */
  paths(): string[];
}

/** 注册表里的一项。 */
interface Entry {
  readonly path: string;
  readonly component: PageComponent;
}

/**
 * 造一个路由表。
 * @returns 空路由表。
 */
export function createRouter(): Router {
  const entries = new Map<string, Entry>();
  return {
    register(path, component) {
      const entry: Entry = { path, component };
      entries.set(path, entry);
      return () => {
        if (entries.get(path) !== entry) return;
        entries.delete(path);
      };
    },
    replace(path, component) {
      entries.set(path, { path, component });
    },
    resolve: (path) => entries.get(path)?.component,
    has: (path) => entries.has(path),
    paths: () => [...entries.keys()],
  };
}
