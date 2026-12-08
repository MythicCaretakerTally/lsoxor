/**
 * 标签条/菜单用的轻量 tooltip。
 *
 * 为什么不用宿主 `Tooltip`：它的气泡样式依赖 `--dsw-alias-tooltip-bg` /
 * `--dsw-static-neutral-bluish-00` 这两个令牌，但宿主 JSdom/当前发布版并未声明它们，
 * 气泡在真实界面上会退化成一行没有底色的浮字，还会盖住下面的 K 线工具栏。
 * 与其等宿主修，不如自己画一个只用**已声明**令牌的小气泡：位置固定、portal 到
 * body（避开标签条的横向裁剪），文字进 `role="tooltip"` 供读屏与测试使用。
 *
 * @module dsh-invest/client/components/chart-tip
 */

import { cloneElement, useEffect, useRef, useState, type ReactElement, type Ref } from 'react';
import { createPortal } from 'react-dom';

interface AnchorProps {
  ref?: Ref<HTMLElement>;
  onMouseEnter?: (event: unknown) => void;
  onMouseLeave?: (event: unknown) => void;
  onFocus?: (event: unknown) => void;
  onBlur?: (event: unknown) => void;
}

/** 入参。 */
export interface ChartTipProps {
  readonly label: string;
  /** 延迟出现，避免扫过一排 tab 时气泡乱跳。 */
  readonly delayMs?: number;
  /** 外部要求收起：右键菜单打开时，气泡不能压在菜单上。 */
  readonly hidden?: boolean;
  readonly children: ReactElement<AnchorProps>;
}

/** 气泡与锚点、视口边缘的距离。 */
const GAP = 8;
const EDGE = 8;
const HALF_MIN = 60;

/**
 * 给一个元素挂 tooltip。
 * @param props - 见 {@link ChartTipProps}。
 * @returns 锚点本身，外加（显示时）portal 到 body 的气泡。
 */
export function ChartTip({ label, delayMs = 400, hidden = false, children }: ChartTipProps): ReactElement {
  const anchor = useRef<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const hide = (): void => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setPos(null);
  };

  const show = (): void => {
    if (hidden || timer.current !== undefined) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const rect = anchor.current?.getBoundingClientRect();
      if (rect === undefined) return;
      const left = Math.min(
        Math.max(rect.left + rect.width / 2, EDGE + HALF_MIN),
        Math.max(EDGE + HALF_MIN, window.innerWidth - EDGE - HALF_MIN),
      );
      // 固定放在锚点**下方**：盖住 tab 本身会让「我悬停的是哪一张」反而看不清。
      setPos({ left, top: rect.bottom + GAP });
    }, delayMs);
  };

  useEffect(() => () => { window.clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (hidden) hide();
  }, [hidden]);
  useEffect(() => {
    if (pos === null) return undefined;
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') hide(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [pos]);

  const element = cloneElement(children, {
    ref: (node: HTMLElement | null) => { anchor.current = node; },
    onMouseEnter: (event: unknown) => { children.props.onMouseEnter?.(event); show(); },
    onMouseLeave: (event: unknown) => { children.props.onMouseLeave?.(event); hide(); },
    onFocus: (event: unknown) => { children.props.onFocus?.(event); show(); },
    onBlur: (event: unknown) => { children.props.onBlur?.(event); hide(); },
  });

  return (
    <>
      {element}
      {pos === null ? null : createPortal(
        <span
          className="dsh-invest-chart-tip"
          role="tooltip"
          data-side="bottom"
          style={{ left: pos.left, top: pos.top }}
        >
          {label}
        </span>,
        document.body,
      )}
    </>
  );
}
