// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分类页底部的「自定义布局」入口。
 *
 * 设置面跟着页面走：每个分类页（A 股按分段）只编辑自己那一页的模块，所以按钮由
 * 页面自己渲染，而不是挂在外壳上共用一份。没有可配置模块的页面（期货/黄金/全部
 * 分类）不画这个入口。
 *
 * @module dsh-invest-market/client/components/layout-footer
 */

import { useState, type ReactNode } from 'react';
import { LayoutGrid } from 'lucide-react';
import type { LocaleSource } from '../i18n.ts';
import { PAGE_MODULES } from '../module-prefs.ts';
import { useLocale } from './modules/shared.tsx';
import { SettingsDialog } from './settings-dialog.tsx';

/** 底部入口的入参。 */
export interface LayoutFooterProps {
  /** 本页的设置 key（`PAGE_MODULES` 的键）。 */
  readonly pageKey: string;
  readonly localeSource: LocaleSource;
}

/**
 * 分类页底部的「自定义布局」。
 * @param props - 页面 key 与语言面。
 * @returns 一个按钮 + 它打开的设置对话框；页面没有可配置模块时为 null。
 */
export function LayoutFooter(props: LayoutFooterProps): ReactNode {
  const { pageKey, localeSource } = props;
  const { t } = useLocale(localeSource);
  const [open, setOpen] = useState(false);
  if (PAGE_MODULES[pageKey] === undefined) return null;
  return (
    <footer className="dsh-invest-market-layout-footer">
      <button
        type="button"
        className="dsh-invest-market-layout-customize"
        data-testid="market-customize"
        onClick={() => { setOpen(true); }}
      >
        <LayoutGrid size={14} aria-hidden="true" />
        {t('layout.customize')}
      </button>
      <SettingsDialog
        open={open}
        onClose={() => { setOpen(false); }}
        pageKeys={[pageKey]}
        localeSource={localeSource}
      />
    </footer>
  );
}
