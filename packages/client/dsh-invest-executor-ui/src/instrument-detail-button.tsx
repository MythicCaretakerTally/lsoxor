/**
 * 「打开标的详情」按钮：给自绘标的选择器的 provider ticket 复用。
 *
 * 只画按钮，导航由调用方注入；不依赖票据包的样式表。
 *
 * @module dsh-invest-executor-ui/instrument-detail-button
 */

import type { ReactElement } from 'react';

export interface InstrumentDetailButtonProps {
  readonly label: string;
  onOpen(): void;
  readonly disabled?: boolean;
}

export function InstrumentDetailButton({ label, onOpen, disabled = false }: InstrumentDetailButtonProps): ReactElement {
  return (
    <button
      type="button"
      data-ticket-open-instrument
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={onOpen}
      style={{
        width: 34,
        flex: '0 0 34px',
        alignSelf: 'stretch',
        display: 'grid',
        placeItems: 'center',
        padding: 0,
        border: '1px solid var(--dsw-alias-border-l2, #dde5ee)',
        borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-2, #f6f8fb)',
        color: 'var(--dsw-alias-label-tertiary, #8794a6)',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? .5 : 1,
      }}
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 4h6v6M20 4l-9 9" />
        <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
      </svg>
    </button>
  );
}
