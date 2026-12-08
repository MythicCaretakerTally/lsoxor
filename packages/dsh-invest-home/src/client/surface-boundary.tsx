// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一个可替换「面」的渲染期错误边界(发现面与热榜面共用)。
 *
 * 用 class 而不是函数 + hook:错误边界是 React 唯一要求 class 的地方。回退只改本地
 * 选择,不写盘 —— 用户刷新后仍然会看到下游的面。
 *
 * @module dsh-invest-home/client/surface-boundary
 */

import { Component, createElement, type ReactNode } from 'react';

/** 边界 props。 */
export interface SurfaceBoundaryProps {
  /** 出错说明的前缀(各面自己给:发现面 / 热榜)。 */
  readonly label: string;
  /** 「切回默认面」按钮的文案;不给按钮时不画。 */
  readonly actionText?: string;
  /** 替换面出错时切回默认面;默认面自己出错时不传(再点还是同一个面)。 */
  readonly onFallback?: () => void;
  /** 自定义回退内容(默认面用占位,详情用「返回」)。 */
  readonly fallback?: ReactNode;
  readonly children?: ReactNode;
}

/** 边界状态。 */
interface SurfaceBoundaryState {
  readonly failed: boolean;
  readonly detail?: string;
}

/** 一个面的渲染期错误边界。 */
export class SurfaceBoundary extends Component<SurfaceBoundaryProps, SurfaceBoundaryState> {
  override state: SurfaceBoundaryState = { failed: false };

  static getDerivedStateFromError(error: unknown): SurfaceBoundaryState {
    return { failed: true, detail: error instanceof Error ? error.message : String(error) };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const detail = this.state.detail === undefined ? '' : `(${this.state.detail})`;
    const action = this.props.onFallback;
    return createElement('div', { className: 'dsh-invest-home-discover-error', role: 'alert' },
      createElement('p', { className: 'dsh-invest-home-discover-error-text' },
        `${this.props.label}${detail}`),
      this.props.fallback ?? null,
      action === undefined
        ? null
        : createElement('button', {
          type: 'button',
          className: 'dsh-invest-home-discover-error-action',
          onClick: () => {
            // 先清错误状态再换默认面:否则恢复后的替换面(若又被选中)还停在错误态。
            this.setState({ failed: false, detail: undefined });
            action();
          },
        }, this.props.actionText ?? '使用默认面'));
  }
}
