// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 时刻输入（`HH:mm`）。
 *
 * 刻意用原生 `<input type="time">`：时刻选择没有「跨月/不可选日」这类日历上下文，
 * 原生控件直接给系统滚轮/键盘，移动端体验最好，也不值得为一个字段再背一套时间
 * 选择器。触屏档由共享样式把字号提到 16px、高度提到 40px，避免 iOS 聚焦缩放。
 *
 * @module dsh-invest-ui-primitives/time-field
 */

import { useId, type ReactElement } from 'react';
import { clsx } from 'clsx';
import { useUiPrimitivesStyles } from './use-styles.ts';

/** 时刻输入入参。 */
export interface TimeFieldProps {
  /** `HH:mm`；`''` 表示未选。 */
  readonly value?: string;
  readonly onValueChange?: (value: string) => void;
  readonly label: string;
  readonly min?: string;
  readonly max?: string;
  readonly step?: number;
  readonly disabled?: boolean;
  readonly className?: string;
}

/**
 * 时刻输入。
 * @param props - 见 {@link TimeFieldProps}。
 * @returns 原生 time input 的受控包装。
 */
export function TimeField({
  value = '',
  onValueChange,
  label,
  min,
  max,
  step,
  disabled = false,
  className,
}: TimeFieldProps): ReactElement {
  useUiPrimitivesStyles();
  const id = useId();
  return (
    <div className={clsx('dsh-invest-ui-time', className)}>
      <label className="dsh-invest-ui-time-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        type="time"
        className="dsh-invest-ui-time-input"
        value={value}
        {...(min === undefined ? {} : { min })}
        {...(max === undefined ? {} : { max })}
        {...(step === undefined ? {} : { step })}
        disabled={disabled}
        onChange={(event) => { onValueChange?.(event.target.value); }}
      />
    </div>
  );
}
