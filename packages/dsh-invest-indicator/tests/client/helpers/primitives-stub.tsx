import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

/** 图标替身：只保留尺寸与 class。 */
export function IconCopyOutlineRegular({ size = 16, className }: { size?: number; className?: string }) {
  return <svg width={size} height={size} className={className} data-icon="copy" />;
}

export function IconCheckOutlineRegular({ size = 16, className }: { size?: number; className?: string }) {
  return <svg width={size} height={size} className={className} data-icon="check" />;
}

/** 宿主 Button 的 jsdom 替身：保留 button 语义、样式类与属性透传。 */
export const Button = forwardRef<HTMLButtonElement, {
  variant?: 'primary' | 'ghost' | 'outline' | 'toolbar';
  size?: 'md' | 'sm';
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>>(function Button(
  { variant = 'ghost', size = 'md', icon, className, children, ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      data-variant={variant}
      data-size={size}
      className={className}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});
