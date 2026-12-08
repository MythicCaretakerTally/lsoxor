/**
 * 导航选中态的**实心**图标。
 *
 * 这是与 Lucide outline **两套几何**：solid 是按实心形状设计的，不是把
 * outline 的 fill 打开。未选中用 Lucide outline，选中用这里的实心版。
 *
 * @module dsh-invest/client/components/nav-fill-icons
 */

import type { ReactElement } from 'react';

/** 24×24 实心图标的公共外壳。 */
function fillIcon(size: number, paths: readonly ReactElement[]): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      {paths}
    </svg>
  );
}

/** 图表：两根实心蜡烛（含上下影线）。 */
export function ChartNavFill({ size }: { readonly size: number }): ReactElement {
  return fillIcon(size, [
    <path
      key="a"
      d="M7 2.5a.75.75 0 0 1 1.5 0V5h.75A2.75 2.75 0 0 1 12 7.75v8.5A2.75 2.75 0 0 1 9.25 19H8.5v2.5a.75.75 0 0 1-1.5 0V19h-.75A2.75 2.75 0 0 1 3.5 16.25v-8.5A2.75 2.75 0 0 1 6.25 5H7V2.5Z"
    />,
    <path
      key="b"
      d="M16 6.5a.75.75 0 0 1 1.5 0V9h.75A2.75 2.75 0 0 1 21 11.75v4.5A2.75 2.75 0 0 1 18.25 19h-.75v2.5a.75.75 0 0 1-1.5 0V19h-.75A2.75 2.75 0 0 1 12.5 16.25v-4.5A2.75 2.75 0 0 1 15.25 9H16V6.5Z"
    />,
  ]);
}

/** 策略：实心钱包（带一枚按钮孔）。 */
export function StrategyNavFill({ size }: { readonly size: number }): ReactElement {
  return fillIcon(size, [
    <path
      key="wallet"
      fillRule="evenodd"
      d="M5.5 4A3.5 3.5 0 0 0 2 7.5v9A3.5 3.5 0 0 0 5.5 20h13a3.5 3.5 0 0 0 3.5-3.5v-6A3.5 3.5 0 0 0 18.5 7h-13A1.5 1.5 0 0 1 5.5 4Zm11 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"
    />,
  ]);
}

/** 自选：实心列表卡片（三条镂空行）。 */
export function WatchlistNavFill({ size }: { readonly size: number }): ReactElement {
  return fillIcon(size, [
    <path
      key="list"
      fillRule="evenodd"
      d="M4 4.5A2.5 2.5 0 0 1 6.5 2h11A2.5 2.5 0 0 1 20 4.5v15A2.5 2.5 0 0 1 17.5 22h-11A2.5 2.5 0 0 1 4 19.5v-15Zm3.5 3.25a1 1 0 0 0 0 2h9a1 1 0 0 0 0-2h-9Zm0 4.5a1 1 0 0 0 0 2h9a1 1 0 0 0 0-2h-9Zm0 4.5a1 1 0 0 0 0 2h5a1 1 0 0 0 0-2h-5Z"
    />,
  ]);
}

/** 首页：实心房子（门洞在底部）。 */
export function HomeNavFill({ size }: { readonly size: number }): ReactElement {
  return fillIcon(size, [
    <path
      key="house"
      fillRule="evenodd"
      d="M11.3 1.8a1 1 0 0 1 1.4 0l9 8.1a1 1 0 0 1-1.4 1.5L19 10.3V20a2 2 0 0 1-2 2h-3.5v-5.5a1.5 1.5 0 0 0-3 0V22H7a2 2 0 0 1-2-2v-9.7l-1.3 1.1a1 1 0 1 1-1.4-1.5l9-8.1Z"
    />,
  ]);
}

/** 资产：实心饼图（3/4 主块 + 1/4 切片，中间留缝）。 */
export function AssetsNavFill({ size }: { readonly size: number }): ReactElement {
  return fillIcon(size, [
    <path
      key="main"
      d="M11 2.05A10 10 0 1 0 21.95 13H11a2 2 0 0 1-2-2V2.05Z"
    />,
    <path
      key="slice"
      d="M13 2.05V10a1 1 0 0 0 1 1h7.95A10 10 0 0 0 13 2.05Z"
    />,
  ]);
}
