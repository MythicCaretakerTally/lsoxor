// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 侧栏面板适配器：核心开 host div，插件只拿到容器与 api。
 *
 * 这是「核心代 mount」的具体形态（与 watchlist 的 `panelView` 同一条路）：
 * Vela 的 `ctx`（里面有 `chart`）停在核心这一侧，插件拿到的是 `PanelApi`。
 *
 * @module dsh-invest/client/chart/contributions/adapters/panels
 */

import { describeError } from '../../../../shared/errors.ts';
import { domIdOf } from '../../../../shared/chart-contributions/ids.ts';
import { iconRefOf } from './actions.ts';
import type {
  ChartPanelContribution,
  PanelApi,
} from '../../../../shared/chart-contributions/types.ts';

/** Vela 的侧栏注册面（结构类型）。 */
export interface SidePanelSeam {
  registerSidePanel(desc: unknown): () => void;
}

/** 面板标题栏里我们让出去的那两项。 */
export interface PanelHeaderLike {
  readonly slot?: HTMLElement;
  setMaximized(maximized: boolean): void;
}

/** 面板适配的依赖。 */
export interface PanelDeps {
  readonly seam: SidePanelSeam;
  apiFor(ctx: unknown, header: PanelHeaderLike): PanelApi;
  dockStripFor(ctx: unknown): (element: HTMLElement) => () => void;
  warn(message: string): void;
}

/** 面板挂载后 Vela 需要的句柄。 */
interface PanelHandle {
  onOpen?(): void;
  destroy?(): void;
}

/**
 * 把面板贡献交给 Vela。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyPanel(contribution: ChartPanelContribution, deps: PanelDeps): () => void {
  const id = domIdOf(contribution.id);
  const title = typeof contribution.title === 'function'
    ? (() => { try { return contribution.title(); } catch { return id; } })()
    : contribution.title;

  const desc: Record<string, unknown> = {
    id,
    title,
    icon: iconRefOf(contribution.icon),
    mount(ctx: unknown, body: HTMLElement, header: PanelHeaderLike): PanelHandle {
      const host = document.createElement('div');
      host.className = 'dsh-invest-ext-contribution-host';
      body.append(host);

      /*
       * `fill`:面板自己管滚动时要松开 Vela 的 `.vela-panel-body`（它自带 8px
       * 内边距与 overflow:auto）。只动这一个面板，销毁时还原 —— 同一个 body
       * 元素可能被别的视图接着用。
       */
      const previousPadding = contribution.fill === true ? body.style.padding : undefined;
      const previousOverflow = contribution.fill === true ? body.style.overflow : undefined;
      if (contribution.fill === true) {
        body.style.padding = '0';
        body.style.overflow = 'hidden';
        host.style.height = '100%';
        host.style.overflow = 'hidden';
      }

      let api: PanelApi;
      let dispose: (() => void) | undefined;
      try {
        api = deps.apiFor(ctx, {
          ...(header.slot === undefined ? {} : { slot: header.slot }),
          setMaximized: (maximized: boolean) => { header.setMaximized(maximized); },
        });
        dispose = contribution.mount(host, api) ?? undefined;
      } catch (error) {
        deps.warn(`面板 ${id} mount: ${describeError(error)}`);
        host.remove();
        if (previousPadding !== undefined) body.style.padding = previousPadding;
        if (previousOverflow !== undefined) body.style.overflow = previousOverflow;
        return {};
      }

      return {
        onOpen: () => {
          try {
            contribution.onOpen?.();
          } catch (error) {
            deps.warn(`面板 ${id} onOpen: ${describeError(error)}`);
          }
        },
        destroy: () => {
          try {
            dispose?.();
          } catch (error) {
            deps.warn(`面板 ${id} dispose: ${describeError(error)}`);
          }
          host.remove();
          if (previousPadding !== undefined) body.style.padding = previousPadding;
          if (previousOverflow !== undefined) body.style.overflow = previousOverflow;
        },
      };
    },
  };
  for (const key of ['order', 'width', 'minWidth', 'maxWidth', 'resizable', 'overlay', 'maximizable'] as const) {
    const value = contribution[key];
    if (value !== undefined) desc[key] = value;
  }
  return deps.seam.registerSidePanel(desc);
}
