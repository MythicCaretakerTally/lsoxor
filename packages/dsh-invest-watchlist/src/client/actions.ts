// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行级动作、导入/导出与重置。
 *
 * 所有写都经过 store(→ 核心 `/dsh-invest/watchlist`),没有第二条数据通路。
 * 导入先在本地做一次**结构校验**(schemaVersion/数组/无价格字段),再整份替换;
 * 失败不写、不覆盖。导出只有用户意图,不含任何行情字段。
 *
 * 另一条导入路径是 TradingView 的纯文本列表:它在 `tradingview.ts` 里解析成
 * 结构化标的再走 `store.add`(追加,不替换),所以两份文件不会互相覆盖。
 * 选文件只有这一处(`pickFile`),两条路径共用它。
 *
 * @module dsh-invest-watchlist/client/actions
 */

import type {
  WatchlistDocument,
  WatchlistGroup,
  WatchlistItem,
  WatchlistView,
} from 'dsh-invest/client/service';
import type { Translate } from './i18n.ts';
import type { WatchlistStore } from './store.ts';

/** 菜单图标名。组件映射在 `components/row-menu.tsx`,这里只放语义。 */
export type RowActionIcon = 'remove' | 'pin' | 'unpin' | 'move' | 'copy';

/** 一个行级动作。 */
export interface RowAction {
  readonly id: string;
  readonly label: string;
  /** 菜单项的图标;注入动作不填,只画文字。 */
  readonly icon?: RowActionIcon;
  run(): void | Promise<void>;
  /** 二级动作(例如「移到分组」下的各组)。 */
  readonly children?: readonly RowAction[];
}

/** 造行级动作。 */
export interface RowActionOptions {
  readonly store: WatchlistStore;
  readonly item: WatchlistItem;
  readonly groups: readonly WatchlistGroup[];
  readonly t: Translate;
  /** 点击「在投资工作台打开」;核心缺席时不提供。 */
  readonly openInWorkbench?: () => void;
}

/**
 * 造一行(一条 membership)的动作。
 * @param options - store、item、分组与翻译。
 * @returns 四个顶层动作(移除/置顶/移动/复制),移动带子菜单。
 */
export function createRowActions(options: RowActionOptions): RowAction[] {
  const { store, item, groups, t } = options;
  const pinned = item.pinned === true;
  const others = groups.filter((group) => group.id !== item.groupId);
  const actions: RowAction[] = [
    {
      id: 'watchlist:remove',
      label: t('action.remove'),
      icon: 'remove',
      run: async () => { await store.remove([item.id]); },
    },
    {
      id: 'watchlist:pin',
      label: t(pinned ? 'action.unpin' : 'action.pin'),
      icon: pinned ? 'unpin' : 'pin',
      run: async () => { await store.pin([item.id], !pinned); },
    },
    {
      id: 'watchlist:move',
      label: t('action.moveTo'),
      icon: 'move',
      run: () => undefined,
      ...(others.length === 0
        ? {}
        : {
          children: others.map((group) => ({
            id: `watchlist:move:${group.id}`,
            label: group.name,
            run: async () => { await store.move([item.id], group.id); },
          })),
        }),
    },
    {
      id: 'watchlist:copy',
      label: t('action.copyCode'),
      icon: 'copy',
      run: async () => {
        const code = item.ticker.trim();
        await navigator.clipboard?.writeText?.(code);
      },
    },
  ];
  return actions;
}

/** 导出:**只序列化用户意图**。 */
export function serializeDocument(document: WatchlistDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** 导入解析结论。 */
export type ImportResult =
  | { readonly ok: true; readonly document: WatchlistDocument }
  | { readonly ok: false; readonly message: string };

/** 出现在文档里就拒绝的字段(与核心同一张表)。 */
const PRICE_FIELDS = ['price', 'pct', 'chg', 'amount', 'turnover', 'vr', 'prevClose', 'open', 'high', 'low', 'volume'];

/** 递归找价格字段。 */
function findPrice(value: unknown, path = '$'): string | undefined {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const hit = findPrice(value[index], `${path}[${index}]`);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    if (PRICE_FIELDS.includes(key)) return `${path}.${key}`;
    const hit = findPrice(inner, `${path}.${key}`);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** 普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 解析一份导入的 JSON。
 *
 * 只收当前版本(3):更老的版本是 instrumentId 时代的形状,不能从这里补成结构化标的。
 * 价格字段、未知版本、结构错误都不写盘。
 * @param text - 文件内容。
 * @param now - 当前时间(缺 addedAt 时的兜底)。
 * @returns 解析结论。
 */
export function parseImportedDocument(text: string, now: number): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: 'not-json' };
  }
  if (!isRecord(raw)) return { ok: false, message: 'not-object' };
  const price = findPrice(raw);
  if (price !== undefined) return { ok: false, message: `price-field:${price}` };
  const version = raw.schemaVersion;
  if (version !== 3) {
    return { ok: false, message: 'unsupported-version' };
  }
  if (!Array.isArray(raw.groups) || !Array.isArray(raw.items)) {
    return { ok: false, message: 'not-watchlist' };
  }
  const nowValue = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now;
  const items = raw.items.map((item, index) => {
    const record = isRecord(item) ? item : {};
    return {
      ...record,
      id: typeof record.id === 'string' && record.id !== '' ? record.id : `m-${index}`,
      addedAt: typeof record.addedAt === 'number' ? record.addedAt : nowValue,
      ...(record.tags === undefined ? { tags: [] } : {}),
    };
  });
  const groups = raw.groups.map((group, index) => {
    const record = isRecord(group) ? group : {};
    return {
      ...record,
      id: typeof record.id === 'string' && record.id !== '' ? record.id : `g-${index}`,
      parentId: typeof record.parentId === 'string' ? record.parentId : null,
      order: typeof record.order === 'number' ? record.order : index,
      name: typeof record.name === 'string' ? record.name : `Group ${index + 1}`,
    };
  });
  const view = isRecord(raw.view)
    ? raw.view as unknown as WatchlistView
    : undefined;
  return {
    ok: true,
    document: {
      ...raw,
      schemaVersion: 3,
      revision: typeof raw.revision === 'number' ? raw.revision : 0,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : nowValue,
      updatedAt: nowValue,
      groups,
      items,
      ...(view === undefined ? {} : { view }),
    } as unknown as WatchlistDocument,
  };
}

/**
 * 触发一次 JSON 下载(浏览器)。
 * @param filename - 文件名。
 * @param text - 内容。
 */
export function downloadJson(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * 选一个文件并读出文本。用户取消时返回 null。
 *
 * 选择器是唯一碰真文件的地方:解析层只收字符串,于是每一种坏输入都能在没有
 * 浏览器的情况下被钉住。取消与读失败都折成 null —— 两者对界面是同一个结论
 * (什么都不做),区别只在 devtools 里,不该让调用方各写一遍。
 * @param accept - input 的 accept。
 * @returns 文件内容。
 */
function pickFile(accept: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.remove();
      if (file === undefined) {
        resolve(null);
        return;
      }
      void file.text().then(resolve, () => resolve(null));
    });
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * 选一个 JSON 文件并读出文本。用户取消时返回 null。
 * @returns 文件内容。
 */
export function pickJsonFile(): Promise<string | null> {
  return pickFile('application/json,.json');
}

/**
 * 选一个纯文本文件并读出文本(TradingView 导出的自选列表)。用户取消时返回 null。
 *
 * 不发任何请求:导入的解析与校验全在本地。
 * @param accept - input 的 accept。
 * @returns 文件内容。
 */
export function pickTextFile(accept = '.txt,.csv,text/plain'): Promise<string | null> {
  return pickFile(accept);
}
