import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 测试替身：只实现本包用到的宿主 Menu 语义（锚点 + portal + 关闭）。 */
export function Menu({ open, anchor, children, onClose, listClassName, side }: {
  readonly open: boolean;
  readonly anchor: ReactNode;
  readonly children?: ReactNode;
  readonly listClassName?: string;
  readonly side?: 'top' | 'bottom' | 'right';
  onClose(): void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);
  return (
    <span>
      {anchor}
      {open ? createPortal(<div className={listClassName} role="menu" data-side={side}>{children}</div>, document.body) : null}
    </span>
  );
}

export function MenuItemButton({ children, onSelect, disabled = false }: {
  readonly children: ReactNode;
  onSelect(): void;
  readonly disabled?: boolean;
}) {
  return <button type="button" role="menuitem" disabled={disabled} onClick={onSelect}>{children}</button>;
}

/** 测试替身：图标只保留尺寸，不引入宿主 artwork。 */
export function IconEllipsisOutlineRegular({ size = 16 }: { readonly size?: number }) {
  return <svg data-icon="ellipsis" width={size} height={size} aria-hidden="true" />;
}

export function IconCheckOutlineRegular({ size = 16, className }: { readonly size?: number; readonly className?: string }) {
  return <svg data-icon="check" width={size} height={size} className={className} aria-hidden="true" />;
}

export function IconPluginPinwheelOutlineRegular({ size = 16 }: { readonly size?: number }) {
  return <svg data-icon="pinwheel" width={size} height={size} aria-hidden="true" />;
}

export function IconPlusOutlineRegular({ size = 16 }: { readonly size?: number }) {
  return <svg data-icon="plus" width={size} height={size} aria-hidden="true" />;
}

export function IconChevronUpOutlineRegular({ size = 16 }: { readonly size?: number }) {
  return <svg data-icon="chevron-up" width={size} height={size} aria-hidden="true" />;
}

export function IconChevronUpOutlineMedium({ size = 16 }: { readonly size?: number }) {
  return <svg data-icon="chevron-up" width={size} height={size} aria-hidden="true" />;
}




