// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 轻量饼图：环形分段 + 中心读数 + 图例联动。
 *
 * 分段之间留细缝，hover 一段会压暗其它段并高亮对应图例行；不引图表依赖。
 * @module dsh-invest-executor-context/client/components/donut
 */
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';

/** 稳定的分类色；深浅色主题下都保持可读。 */
export const SLICE_COLORS = ['#2f8f7a', '#c98a3b', '#5b82c9', '#a06cbf', '#c25b5b', '#3fa3a3', '#8d9a44'] as const;

/**
 * 按名字取稳定色；同一个动作/执行器换排序也不换色。
 * @param key - 动作名或执行器 id。
 * @returns 稳定色。
 */
export function sliceColorOf(key: string): string {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return SLICE_COLORS[Math.abs(hash) % SLICE_COLORS.length]!;
}

/**
 * 给一组 key 分配互不重复的稳定色。
 *
 * 先按 key 的字典序固定顺序再分配，因此调用方按总耗时/次数/名称排序都不影响颜色；
 * 哈希撞色时顺延到下一个色位。动作名之外的「其他」也作为普通 key 参与。
 * @param keys - 动作名/执行器 id。
 * @returns key → 颜色。
 */
export function sliceColorsOf(keys: readonly string[]): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  const used = new Set<number>();
  for (const key of [...keys].sort()) {
    if (map.has(key)) continue;
    let index = 0;
    for (const char of key) index = (index * 31 + char.codePointAt(0)!) | 0;
    let slot = Math.abs(index) % SLICE_COLORS.length;
    for (let tries = 0; tries < SLICE_COLORS.length && used.has(slot); tries++) {
      slot = (slot + 1) % SLICE_COLORS.length;
    }
    used.add(slot);
    map.set(key, SLICE_COLORS[slot]!);
  }
  return map;
}

/** 一个环段。 */
export interface DonutSegment {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
}

/** 图例一行。 */
export interface SliceRow {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  /** 0–100 的百分比。 */
  readonly pct: number;
  /** 主读数，如 `5 次`。 */
  readonly value: string;
  /** 次读数，如 `平均 847 ms`。 */
  readonly sub?: string;
  readonly dim?: boolean;
}

const GAP = 0.55;

/**
 * 环图。
 * @param props - 分段、中心文字、尺寸与 hover 联动。
 * @returns 带中心读数的 SVG。
 */
export function Donut({
  segments,
  centerTop,
  centerSub,
  size = 92,
  hoverKey,
  onHoverKey,
  onPickKey,
  selectedKey,
  describedBy,
  label,
}: {
  readonly segments: readonly DonutSegment[];
  readonly centerTop: string;
  readonly centerSub: string;
  readonly size?: number;
  readonly hoverKey?: string | null;
  readonly onHoverKey?: (key: string | null, point?: { x: number; y: number }) => void;
  readonly onPickKey?: (key: string) => void;
  readonly selectedKey?: string | null;
  readonly describedBy?: string;
  readonly label: string;
}): ReactElement {
  const total = segments.reduce((sum, segment) => sum + (segment.value > 0 ? segment.value : 0), 0);
  const arcs: { key: string; color: string; len: number; offset: number }[] = [];
  let acc = 0;
  if (total > 0) {
    for (const segment of segments) {
      const value = segment.value > 0 ? segment.value : 0;
      if (value === 0) continue;
      const pct = value / total * 100;
      arcs.push({ key: segment.key, color: segment.color, len: pct, offset: 100 - acc + 25 });
      acc += pct;
    }
  }
  if (arcs.length > 1) {
    for (const arc of arcs) {
      const cut = Math.min(GAP / 2, arc.len / 4);
      arc.len -= cut * 2;
      arc.offset -= cut;
    }
  }
  const dim = hoverKey !== null && hoverKey !== undefined && arcs.some((arc) => arc.key === hoverKey);
  return (
    <div
      className="dsh-invest-executor-context-act-donut"
      style={{ width: size, height: size }}
      data-donut={label}
      onMouseLeave={() => onHoverKey?.(null)}
    >
      <svg viewBox="0 0 42 42" width={size} height={size} role="img" aria-label={label}>
        {arcs.length === 0 ? (
          <circle className="dsh-invest-executor-context-act-donut-track" cx="21" cy="21" r="15.9155" />
        ) : arcs.map((arc, index) => (
          <circle
            key={arc.key}
            className="dsh-invest-executor-context-act-donut-seg"
            data-dim={dim && hoverKey !== arc.key}
            data-on={hoverKey === arc.key}
            cx="21"
            cy="21"
            r="15.9155"
            strokeDasharray={`${arc.len} ${100 - arc.len}`}
            strokeDashoffset={arc.offset}
            onMouseEnter={(event) => onHoverKey?.(arc.key, { x: event.clientX, y: event.clientY })}
            onClick={() => onPickKey?.(arc.key)}
            role={onPickKey === undefined ? undefined : 'button'}
            tabIndex={onPickKey === undefined ? undefined : 0}
            aria-label={segments.find((segment) => segment.key === arc.key)?.label ?? arc.key}
            aria-pressed={onPickKey === undefined ? undefined : selectedKey === arc.key}
            aria-describedby={hoverKey === arc.key ? describedBy : undefined}
            onKeyDown={(event) => {
              if (onPickKey === undefined || (event.key !== 'Enter' && event.key !== ' ')) return;
              event.preventDefault();
              onPickKey(arc.key);
            }}
            style={{ stroke: arc.color, '--act-i': index, cursor: onPickKey === undefined ? 'default' : 'pointer' } as CSSProperties}
          >
            <title>{segments.find((segment) => segment.key === arc.key)?.label ?? arc.key}</title>
          </circle>
        ))}
      </svg>
      <div className="dsh-invest-executor-context-act-donut-center">
        <b>{centerTop}</b>
        <span>{centerSub}</span>
      </div>
    </div>
  );
}

/**
 * 图例行；hover 与环图联动。
 * @param props - 行、当前 hover。
 * @returns 图例。
 */
export function SliceList({
  rows,
  hoverKey,
  onHoverKey,
  onPickKey,
  selectedKey,
  describedBy,
}: {
  readonly rows: readonly SliceRow[];
  readonly hoverKey?: string | null;
  readonly onHoverKey?: (key: string | null, point?: { x: number; y: number }) => void;
  readonly onPickKey?: (key: string) => void;
  readonly selectedKey?: string | null;
  readonly describedBy?: string;
}): ReactElement {
  return (
    <div className="dsh-invest-executor-context-act-slices" onMouseLeave={() => onHoverKey?.(null)}>
      {rows.map((row) => (
        <div
          key={row.key}
          className="dsh-invest-executor-context-act-slice"
          data-on={hoverKey === row.key}
          data-selected={selectedKey === row.key}
          data-dim={row.dim === true}
          tabIndex={0}
          role={onPickKey === undefined ? undefined : 'button'}
          aria-label={`${row.label} ${row.pct}% ${row.value}`}
          aria-pressed={onPickKey === undefined ? undefined : selectedKey === row.key}
          aria-describedby={hoverKey === row.key ? describedBy : undefined}
          onMouseEnter={(event) => onHoverKey?.(row.key, { x: event.clientX, y: event.clientY })}
          onFocus={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onHoverKey?.(row.key, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
          }}
          onBlur={() => onHoverKey?.(null)}
          onClick={() => onPickKey?.(row.key)}
          onKeyDown={(event) => {
            if (onPickKey === undefined || (event.key !== 'Enter' && event.key !== ' ')) return;
            event.preventDefault();
            onPickKey(row.key);
          }}
        >
          <span className="dsh-invest-executor-context-act-slice-dot" style={{ background: row.color }} />
          <span className="dsh-invest-executor-context-act-slice-label" title={row.label}>{row.label}</span>
          <span className="dsh-invest-executor-context-act-slice-pct">{row.pct}%</span>
          <span className="dsh-invest-executor-context-act-slice-value">{row.value}</span>
          {row.sub === undefined ? null : <span className="dsh-invest-executor-context-act-slice-sub">{row.sub}</span>}
        </div>
      ))}
    </div>
  );
}


/**
 * 一个「环图 + 图例」块；hover 在两者之间联动。
 * @param props - 标题、分段、图例、中心读数。
 * @returns 块。
 */
export function PieBlock({
  title,
  label,
  segments,
  rows,
  centerTop,
  centerSub,
  footer,
  size = 92,
  onHoverKey,
  onPickKey,
  selectedKey,
}: {
  readonly title: string;
  readonly label: string;
  readonly segments: readonly DonutSegment[];
  readonly rows: readonly SliceRow[];
  readonly centerTop: string;
  readonly centerSub: string;
  readonly footer?: ReactNode;
  readonly size?: number;
  readonly onHoverKey?: (key: string | null, point?: { x: number; y: number }) => void;
  readonly onPickKey?: (key: string) => void;
  readonly selectedKey?: string | null;
  readonly describedBy?: string;
}): ReactElement {
  const tipId = useId();
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [tipAt, setTipAt] = useState<{ x: number; y: number } | null>(null);
  const [tipSize, setTipSize] = useState({ width: 190, height: 58 });
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const blockRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const localPoint = (point: { x: number; y: number }): { x: number; y: number } => {
    const rect = blockRef.current?.getBoundingClientRect();
    return rect === undefined ? point : { x: point.x - rect.left, y: point.y - rect.top };
  };
  const hoverRow = rows.find((row) => row.key === hoverKey);
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (el === null) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    if (width > 0 && height > 0 && (width !== tipSize.width || height !== tipSize.height)) {
      setTipSize({ width, height });
    }
  }, [hoverKey, tipAt, tipSize.height, tipSize.width]);
  const updateHover = (key: string | null, point?: { x: number; y: number }): void => {
    setHoverKey(key);
    if (key === null) setTipAt(null);
    else setTipAt(point === undefined ? pointerRef.current : localPoint(point));
    onHoverKey?.(key);
  };
  const pick = (key: string): void => {
    onPickKey?.(key);
  };
  return (
    <div
      ref={blockRef}
      className="dsh-invest-executor-context-act-pie-block"
      onMouseMove={(event) => {
        pointerRef.current = localPoint({ x: event.clientX, y: event.clientY });
        if (hoverKey === null) return;
        setTipAt(pointerRef.current);
      }}
      onMouseLeave={() => updateHover(null)}
    >
      <span className="dsh-invest-executor-context-act-pie-title">{title}</span>
      <div className="dsh-invest-executor-context-act-pie-row">
        <Donut
          segments={segments}
          centerTop={centerTop}
          centerSub={centerSub}
          label={label}
          size={size}
          hoverKey={hoverKey}
          onHoverKey={updateHover}
          onPickKey={onPickKey === undefined ? undefined : pick}
          selectedKey={selectedKey}
          describedBy={tipId}
        />
        <SliceList
          rows={rows}
          hoverKey={hoverKey}
          onHoverKey={updateHover}
          onPickKey={onPickKey === undefined ? undefined : pick}
          selectedKey={selectedKey}
          describedBy={tipId}
        />
      </div>
      {hoverRow !== undefined && tipAt !== null ? (
        <div
          ref={tipRef}
          className="dsh-invest-executor-context-act-tip"
          id={tipId}
          role="tooltip"
          style={{
            left: Math.max(4, Math.min(tipAt.x + 12, (blockRef.current?.clientWidth ?? 320) - tipSize.width - 8)),
            top: Math.max(4, Math.min(tipAt.y + 12, (blockRef.current?.clientHeight ?? 120) - tipSize.height - 8)),
          }}
        >
          <b>{hoverRow.label}</b>
          <span>{hoverRow.pct}% · {hoverRow.value}</span>
          {hoverRow.sub === undefined ? null : <span>{hoverRow.sub}</span>}
        </div>
      ) : null}
      {footer}
    </div>
  );
}
