// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表画布里的侧栏面板：贴着下沿的抽屉可以拖高。
 *
 * 窄档把每个 `.vela-panel` 变成覆盖在图表下沿的抽屉（见 `styles.ts` 的
 * `@container dsh-invest-chart (max-width: 860px)`），高度固定成
 * `clamp(190px, 50%, 520px)`；这一层给所有面板补一条与 Pine 面板同款的上沿抓手：
 * 拖动改变面板高度、按方向键微调、高度按「图 + 面板」记在本地。
 *
 * 只有抽屉模式有抓手。宽档面板是 Vela 的整列右栏，高度由列高决定，写死一个像素值
 * 只会让它与图表错位；所以模式切换时清理内联高度、隐藏抓手。
 *
 * @module dsh-invest/client/chart/panel-height
 */

/** 抓手类名（`styles.ts` 里有对应规则）。 */
const HANDLE_CLASS = 'dsh-invest-panel-height-resizer';
/** 高度存储键前缀；后面拼 `<slug>:<panelId>`。 */
const STORAGE_PREFIX = 'dsh-invest:chart-panel-height:';
/** 抽屉的最小高度，与 CSS 的 `clamp(190px, …)` 下界一致。 */
const DEFAULT_MIN_HEIGHT = 190;
/** 拖动时给上方的 K 线留的高度。 */
const DEFAULT_RESERVED = 120;
/** 方向键一次调多少像素。 */
const KEY_STEP = 24;
/** PageUp / PageDown 一次调多少像素。 */
const KEY_PAGE_STEP = 96;

/** 抓手与它所属面板。 */
interface PanelEntry {
  readonly panel: HTMLElement;
  readonly id: string;
  readonly handle: HTMLButtonElement;
}

/** 安装参数。 */
export interface PanelHeightControlsOptions {
  /** 图表 slug：高度按图区分，换一张图不继承上一张的抽屉高度。 */
  readonly slug: string;
  /** 抓手的可读名称（当前语言）。 */
  readonly label: string;
  /** 面板最小高度。缺省 {@link DEFAULT_MIN_HEIGHT}。 */
  readonly minHeight?: number;
  /** 面板最高时给上方 K 线留的高度。缺省 {@link DEFAULT_RESERVED}。 */
  readonly reserved?: number;
}

/**
 * 取面板 id：Vela 的根类名是 `vela-panel vela-panel-<id>`。
 * @param panel - 面板根节点。
 * @returns 面板 id；不是 Vela 面板时 undefined。
 */
function panelIdOf(panel: HTMLElement): string | undefined {
  for (const name of panel.classList) {
    if (name.startsWith('vela-panel-') && name.length > 'vela-panel-'.length) return name.slice('vela-panel-'.length);
  }
  return undefined;
}

function readStored(key: string): number | undefined {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return undefined;
    const value = Number(raw);
    return Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function store(key: string, height: number): void {
  try {
    window.localStorage.setItem(key, String(Math.round(height)));
  } catch {
    // 隐私模式下高度只在本次会话有效。
  }
}

/**
 * 值没变就不写。
 *
 * `MutationObserver` 回调里写回它自己盯着的属性会再记一条 mutation(同值也算),
 * 于是「观察 → 写回 → 再观察」能自激成死循环 —— 观察器盯 `hidden`,这里给面板写
 * 内联样式也是同一个道理(样式会触发 `ResizeObserver`,再回到 `syncAll`)。
 * @param panel - 面板根节点。
 * @param property - 要写的内联属性。
 * @param value - 目标值;空串表示清掉。
 */
function writeInline(panel: HTMLElement, property: 'height' | 'maxHeight', value: string): void {
  if (panel.style[property] === value) return;
  panel.style[property] = value;
}

/**
 * 给图表画布里的每一块侧栏面板装上高度抓手。
 *
 * 面板由 Vela 按注册顺序创建/撤销，这里用一次 `MutationObserver` 跟着它们走；
 * 宽度变化（侧栏折叠、拖宽）由画布的 `ResizeObserver` 收口，决定抽屉模式是否仍然成立。
 *
 * @param root - 图表画布（`.dsh-invest-chart-canvas`）。
 * @param options - 见 {@link PanelHeightControlsOptions}。
 * @returns 拆卸函数：移除抓手、清掉内联高度、断开监听。
 */
export function installPanelHeightControls(root: HTMLElement, options: PanelHeightControlsOptions): () => void {
  const minHeight = options.minHeight ?? DEFAULT_MIN_HEIGHT;
  const reserved = options.reserved ?? DEFAULT_RESERVED;
  const entries = new Map<HTMLElement, PanelEntry>();

  const keyOf = (id: string): string => `${STORAGE_PREFIX}${options.slug}:${id}`;

  /** 这块面板最高能有多高；容不下一个最小高度时不返回上限（保留 CSS 的缺省）。 */
  const limitOf = (panel: HTMLElement): number => {
    const parent = panel.parentElement;
    const available = parent?.clientHeight ?? root.clientHeight;
    return available > minHeight + reserved ? Math.max(minHeight, available - reserved) : 0;
  };

  /** 把高度夹进合法区间并写到面板上；返回真正生效的值。 */
  const applyHeight = (panel: HTMLElement, height: number): number => {
    const limit = limitOf(panel);
    const next = Math.round(limit === 0 ? Math.max(minHeight, height) : Math.max(minHeight, Math.min(limit, height)));
    writeInline(panel, 'height', `${next}px`);
    writeInline(panel, 'maxHeight', '100%');
    return next;
  };

  const isDrawer = (panel: HTMLElement): boolean => {
    if (panel.hasAttribute('data-maximized')) return false;
    if (typeof getComputedStyle !== 'function') return false;
    return getComputedStyle(panel).position === 'absolute';
  };

  /**
   * 面板当前该不该有抓手、该不该套用记住的高度。
   *
   * 每次写入都先比对当前值:观察器盯的就是 `hidden`,而同值重写同样会记一条
   * mutation —— 那会让「观察 → 写回 → 观察」自激成死循环,整页卡住。
   */
  const sync = (entry: PanelEntry): void => {
    const drawer = isDrawer(entry.panel);
    if (entry.handle.hidden !== !drawer) entry.handle.hidden = !drawer;
    if (!drawer) {
      writeInline(entry.panel, 'height', '');
      writeInline(entry.panel, 'maxHeight', '');
      return;
    }
    const stored = readStored(keyOf(entry.id));
    if (stored !== undefined) applyHeight(entry.panel, stored);
  };

  const syncAll = (): void => {
    for (const entry of [...entries.values()]) {
      if (!entry.panel.isConnected) {
        entry.handle.remove();
        entries.delete(entry.panel);
        continue;
      }
      sync(entry);
    }
  };

  const onPointerDown = (entry: PanelEntry, event: PointerEvent): void => {
    if (event.button !== 0) return;
    if (!isDrawer(entry.panel)) return;
    const limit = limitOf(entry.panel);
    if (limit === 0) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = entry.panel.getBoundingClientRect().height;
    const body = document.body;
    const previousCursor = body.style.cursor;
    const previousSelect = body.style.userSelect;
    body.style.cursor = 'row-resize';
    body.style.userSelect = 'none';
    const onMove = (move: PointerEvent): void => {
      applyHeight(entry.panel, startHeight - (move.clientY - startY));
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      body.style.cursor = previousCursor;
      body.style.userSelect = previousSelect;
      store(keyOf(entry.id), entry.panel.getBoundingClientRect().height);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onKeyDown = (entry: PanelEntry, event: KeyboardEvent): void => {
    if (!isDrawer(entry.panel)) return;
    const limit = limitOf(entry.panel);
    if (limit === 0) return;
    const current = entry.panel.getBoundingClientRect().height;
    const delta = event.key === 'ArrowUp' ? KEY_STEP
      : event.key === 'ArrowDown' ? -KEY_STEP
        : event.key === 'PageUp' ? KEY_PAGE_STEP
          : event.key === 'PageDown' ? -KEY_PAGE_STEP
            : undefined;
    const next = event.key === 'Home' ? minHeight
      : event.key === 'End' ? limit
        : delta === undefined ? undefined : current + delta;
    if (next === undefined) return;
    event.preventDefault();
    store(keyOf(entry.id), applyHeight(entry.panel, next));
  };

  const attach = (panel: HTMLElement): void => {
    const id = panelIdOf(panel);
    if (id === undefined || entries.has(panel)) return;
    // Pine 面板自带一条同款抓手（高度还按文档记），这里不再叠一条。
    if (panel.classList.contains('dsh-invest-pine-panel')) return;
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = HANDLE_CLASS;
    handle.dataset['panelHeightHandle'] = id;
    handle.setAttribute('aria-label', options.label);
    handle.title = options.label;
    const entry: PanelEntry = { panel, id, handle };
    handle.addEventListener('pointerdown', (event) => { onPointerDown(entry, event); });
    handle.addEventListener('keydown', (event) => { onKeyDown(entry, event); });
    entries.set(panel, entry);
    panel.append(handle);
    sync(entry);
  };

  const scan = (): void => {
    for (const panel of root.querySelectorAll<HTMLElement>('.vela-panel')) {
      if (!entries.has(panel)) attach(panel);
    }
    syncAll();
  };

  scan();
  const mutations = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(() => { scan(); });
  mutations?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-maximized', 'hidden'] });
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => { syncAll(); });
  resize?.observe(root);

  return () => {
    mutations?.disconnect();
    resize?.disconnect();
    for (const entry of entries.values()) {
      entry.handle.remove();
      entry.panel.style.height = '';
      entry.panel.style.maxHeight = '';
    }
    entries.clear();
  };
}
