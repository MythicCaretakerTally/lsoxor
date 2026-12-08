// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把 Vela 顶栏/状态栏/窄屏底栏写死的 ticker 换成人能读的显示名。
 *
 * Vela 的 `Topbar.setSymbol`、`Statusline.setSymbol` 与 `MobileBar.setSymbol` 都只写
 * `parseSymbol(symbol).ticker`,没有「显示名」的 API。上游只认 ticker 的源
 * (腾讯 A 股)因此每一行都只有 `603986` —— 名字只能由宿主补(详情接口/labels)。
 *
 * 做法是观察那两个节点:Vela 每次把文字重置回 ticker 就再写一次名字;`title`
 * 保留「名称 (代码)」的完整身份。解析是异步的,先画 ticker,名字到了再换。
 *
 * 只认**这两个**节点:整棵 workspace 的观察会把每次报价刷新都变成一次回调。
 *
 * @module dsh-invest/client/chart/symbol-labels
 */

/**
 * Vela 里显示 ticker 的三个节点：顶栏、状态栏与窄屏(mobile chrome)底栏。
 *
 * 底栏是后加的：图表容器 < 640px(或粗指针)时 Vela 隐藏顶栏、改画 `.vela-mobilebar`，
 * 它的 symbol 格不在这张表里就会留着 `parseSymbol().ticker`。
 */
const TARGETS = '.vela-widget-symbol, .vela-sl-symbol, .vela-mb-symbol';

/** 构造参数。 */
export interface SymbolLabelsOptions {
  /** 图表根元素(workspace 容器)。 */
  readonly root: () => HTMLElement | undefined;
  /** 当前标的(可能带 `VENUE:` 前缀)。 */
  readonly symbol: () => string;
  /** 结构化 ticker；缺省时不补 ticker（名字仍可显示）。 */
  readonly ticker?: () => string | undefined;
  /** 显示名解析;undefined/失败都表示「没有名字」,保留 ticker。 */
  readonly resolve: (symbol: string) => Promise<string | undefined>;
  /** false 时不碰节点（预测市场有自己的两行 symbol 槽）。 */
  readonly enabled?: () => boolean;
}

/** 显示名适配器。 */
export interface SymbolLabels {
  /** 重新解析并应用当前标的(切标的/换 cell 时调用)。 */
  refresh(): void;
  /** 断开观察,之后不再改任何节点。 */
  dispose(): void;
}

/**
 * 造一个显示名适配器。
 * @param options - 根元素、当前标的与解析器。
 * @returns 适配器。
 */
export function createSymbolLabels(options: SymbolLabelsOptions): SymbolLabels {
  const names = new Map<string, string | undefined>();
  const pending = new Set<string>();
  const observers = new Map<Element, MutationObserver>();
  let disposed = false;

  const targets = (): Element[] => {
    const root = options.root();
    return root === undefined ? [] : [...root.querySelectorAll(TARGETS)];
  };

  /** 把当前标的的显示名写进两个节点;没有名字时恢复 ticker。 */
  const apply = (): void => {
    if (disposed || options.enabled?.() === false) return;
    const symbol = options.symbol();
    const ticker = options.ticker?.() ?? '';
    const name = names.get(symbol);
    const text = name === undefined || name === '' ? ticker : name;
    if (text === '') return;
    const title = name === undefined || name === '' ? '' : `${name} (${ticker})`;
    for (const node of targets()) {
      if (observers.get(node) === undefined) {
        const observer = new MutationObserver(() => { apply(); });
        observer.observe(node, { childList: true, characterData: true, subtree: true });
        observers.set(node, observer);
      }
      if (node.textContent !== text) node.textContent = text;
      if (title === '') {
        if (node.hasAttribute('title')) node.removeAttribute('title');
      } else if (node.getAttribute('title') !== title) {
        node.setAttribute('title', title);
      }
    }
  };

  return {
    refresh() {
      if (disposed) return;
      const symbol = options.symbol();
      if (!names.has(symbol) && !pending.has(symbol)) {
        pending.add(symbol);
        void options.resolve(symbol)
          .then((name) => { names.set(symbol, name); })
          .catch(() => { names.set(symbol, undefined); })
          .finally(() => {
            pending.delete(symbol);
            // 解析期间用户可能已经切了标的:应用的是**当下**这一个。
            apply();
          });
      }
      apply();
    },
    dispose() {
      disposed = true;
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
    },
  };
}
