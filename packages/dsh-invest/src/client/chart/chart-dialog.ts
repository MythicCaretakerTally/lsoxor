// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ChartApi.dialog 的总控：把 Vela 的图内对话框让位，压住图表快捷键，再交给
 * 通用 dialog/page surface 呈现。
 *
 * 选择器只拿到 host 与 close；React 根由选择器自己建，核心不把 Vela 或页面栈
 * 泄漏给插件。
 *
 * @module dsh-invest/client/chart/chart-dialog
 */

import { createElement, useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import type { ChartDialogApi } from '../../shared/chart-contributions/types.ts';
import {
  openSymbolSearchSurface,
  type SymbolSearchSurfaceHandle,
  type SymbolSearchSurfaceRender,
} from '../symbol-search/surface.tsx';

/** 页面栈里承载图表对话框的 kind。 */
export const CHART_DIALOG_PAGE_KIND = 'chart-dialog';

/** 打开一面的依赖。 */
export interface ChartDialogDeps {
  /** 挂载前：关掉图内对话框、压住图表快捷键；返回释放函数。 */
  begin(): () => void;
  /** 打开 dialog 或页面栈；缺省用 symbol search 的 surface。 */
  openSurface?: (options: {
    readonly kind: string;
    readonly title: string;
    readonly render: SymbolSearchSurfaceRender;
    onClose(): void;
  }) => SymbolSearchSurfaceHandle;
}

/** 把命令式 render 挂到 React 树里的壳。 */
function DialogHost(props: {
  readonly render: (host: HTMLElement, close: () => void) => () => void;
  readonly close: () => void;
  readonly panel: boolean;
}): ReturnType<typeof createElement> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (host === null) return undefined;
    try {
      return props.render(host, props.close);
    } catch {
      props.close();
      return undefined;
    }
  }, [props.render, props.close]);
  return createElement('div', {
    ref,
    className: `dsh-invest-chart-dialog-host${props.panel ? ' is-panel' : ''}`,
    onMouseDown: (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) props.close();
    },
  });
}

/**
 * 造一个图内对话框端口。
 * @param deps - 作用域与 surface。
 * @returns ChartApi.dialog。
 */
export function createChartDialog(deps: ChartDialogDeps): ChartDialogApi {
  let active: (() => void) | undefined;
  return {
    open(options) {
      active?.();
      const release = deps.begin();
      const previous = typeof document === 'undefined' ? undefined : document.activeElement;
      let released = false;
      const finish = (): void => {
        if (released) return;
        released = true;
        release();
        active = undefined;
        options.onClose?.();
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      };
      const surface = (deps.openSurface ?? ((request) => openSymbolSearchSurface({
        kind: request.kind,
        title: request.title,
        render: request.render,
        onClose: request.onClose,
      })))({
        kind: CHART_DIALOG_PAGE_KIND,
        title: options.title,
        render: (props) => createElement(DialogHost, {
          render: options.render,
          close: props.close,
          panel: props.mode === 'panel',
        }),
        onClose: finish,
      });
      const close = (): void => {
        if (active !== close) return;
        active = undefined;
        surface.close();
        finish();
      };
      active = close;
      return close;
    },
  };
}
