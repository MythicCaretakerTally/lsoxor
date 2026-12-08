// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 第三方线性图标（Lucide，ISC）。
 *
 * 不引入运行时依赖：只内联路径，避免把图标包打进 client bundle，也避免宿主没装
 * primitives 时整块 UI 消失。图标只做识别，不做装饰，默认 aria-hidden。
 * @module dsh-invest-executor-context/client/icons
 */
import type { ReactElement, ReactNode } from 'react';

interface IconProps {
  readonly size?: number;
  readonly className?: string;
}

function Glyph({ size = 14, className, children }: IconProps & { readonly children: ReactNode }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function IconRefresh(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </Glyph>
  );
}

export function IconTerminal(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <polyline points="4 17 10 11 4 5" />
      <line x1="12" y1="19" x2="20" y2="19" />
    </Glyph>
  );
}

export function IconList(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <line x1="8" y1="6" x2="21" y2="6" />
      <line x1="8" y1="12" x2="21" y2="12" />
      <line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" />
      <line x1="3" y1="12" x2="3.01" y2="12" />
      <line x1="3" y1="18" x2="3.01" y2="18" />
    </Glyph>
  );
}

export function IconChart(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M3 3v18h18" />
      <path d="M18 17V9" />
      <path d="M13 17V5" />
      <path d="M8 17v-3" />
    </Glyph>
  );
}

export function IconActivity(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </Glyph>
  );
}

export function IconPlus(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Glyph>
  );
}

export function IconMinus(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M5 12h14" />
    </Glyph>
  );
}

export function IconCopy(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </Glyph>
  );
}

export function IconCheck(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M20 6 9 17l-5-5" />
    </Glyph>
  );
}

export function IconServer(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect width="20" height="8" x="2" y="2" rx="2" />
      <rect width="20" height="8" x="2" y="14" rx="2" />
      <line x1="6" y1="6" x2="6.01" y2="6" />
      <line x1="6" y1="18" x2="6.01" y2="18" />
    </Glyph>
  );
}

export function IconMonitor(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect width="20" height="14" x="2" y="3" rx="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="17" x2="12" y2="21" />
    </Glyph>
  );
}

export function IconAlert(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Glyph>
  );
}

export function IconDownload(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </Glyph>
  );
}
