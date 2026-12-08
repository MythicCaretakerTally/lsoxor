// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 榜单对下游的**纯类型**契约。
 *
 * 描述符挂在注册的面板组件上（`component.ranking`）：宿主的 list 席位只保留
 * `key/id/order/label/priority`，其余 options 字段会在注册时被丢掉。
 *
 * @module dsh-invest-home/client/rankings/types
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import type { ReactElement } from 'react';
import type { LocalizedText } from 'dsh-invest';
import type { HomeCardTarget } from '../../shared/cards.ts';

/** 一行榜的身份证与展示文本。 */
export interface RankingRow {
  /** `<idPath 的值>#<排序后的下标>`；同一只票多次上榜也不撞 key。 */
  readonly key: string;
  readonly name: string;
  readonly code?: string;
  readonly subtitle?: string;
  /** 列 key → 值；缺值保留 null，由格式化画破折号。 */
  readonly values: Readonly<Record<string, string | number | null>>;
  readonly instrument?: RankingInstrument;
}

/** 行点击目标。 */
export interface RankingInstrument {
  readonly id: string;
  /** 结构化目标；下游不再从 id 拆。 */
  readonly target: HomeOpenTarget;
  readonly template?: string;
  readonly name?: string;
}

/** 一列。 */
export interface RankingColumn {
  readonly key: string;
  readonly label: LocalizedText;
  /** normalize 之后的行路径（点路径）。 */
  readonly path: string;
  readonly kind: 'price' | 'percent' | 'money' | 'integer' | 'delta' | 'text';
  readonly decimals?: number;
  readonly tier?: 'primary' | 'secondary' | 'tertiary';
  readonly tone?: 'change';
}

/** 一条榜。 */
export interface RankingEntry {
  /** `<plugin>:<local>`；同 id 由 slot priority 遮蔽。 */
  readonly id: string;
  readonly label: LocalizedText;
  readonly order?: number;
  /** 类目 id；已知 id 用种子表。 */
  readonly category: string;
  readonly categoryLabel?: LocalizedText;
  readonly categoryOrder?: number;
  readonly dataset: {
    readonly id: string;
    readonly params?: Readonly<Record<string, unknown>>;
  };
  /** 载荷里的行数组路径，缺省 `items`。 */
  readonly itemsPath?: string;
  readonly row: {
    readonly idPath: string;
    readonly namePath: string;
    readonly codePath?: string;
    readonly subtitlePath?: string;
  };
  readonly columns: readonly RankingColumn[];
  readonly sort?: { readonly by: string; readonly dir: 'asc' | 'desc' };
  readonly normalize?: (row: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>> | undefined;
  readonly instrumentOf?: (row: Readonly<Record<string, unknown>>) => RankingInstrument | undefined;
  /** 每段渲染行数，缺省 20。 */
  readonly revealSize?: number;
  /** 载荷里“这组没取到”的数组路径。 */
  readonly unavailablePath?: string;
  /** 本条榜对应的组名（与 unavailablePath 配合）。 */
  readonly section?: string;
  /** 行点击的默认目标（未给 instrumentOf 时用于整表动作；v1 不用）。 */
  readonly target?: HomeCardTarget;
}

/** 数据态。 */
export type RankingFeedState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly asOf: number; readonly cached?: true; readonly stale?: true }
  | { readonly status: 'empty' }
  | { readonly status: 'unavailable'; readonly code: string; readonly message: string }
  | { readonly status: 'error'; readonly code: string; readonly message: string };

/** 面板 props。 */
export interface RankingPanelProps {
  readonly spec: RankingEntry;
  /** 当前类目里选中的那条榜。 */
  readonly active: boolean;
  readonly locale?: string;
  readonly data: RankingFeedState;
  /** 已 normalize + 排序的全部行。 */
  readonly rows: readonly RankingRow[];
  readonly revealed: number;
  loadMore(): void;
  retry(): void;
  openInstrument(target: HomeOpenTarget, template?: string, name?: string): void;
  /** 首页的通用列表。 */
  renderDefault(): ReactElement;
}

/** 注册到席位上的组件：描述符是组件属性，不是 slot options。 */
export type RankingPanelComponent = ((props: RankingPanelProps) => ReactElement) & {
  readonly ranking: RankingEntry;
};
