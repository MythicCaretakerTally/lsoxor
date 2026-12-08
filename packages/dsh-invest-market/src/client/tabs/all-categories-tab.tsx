// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全部分类：九类索引 + 覆盖度。
 *
 * 「全部分类」是**导航与诚实度的目录**：每行说清这一类现在
 * 能画多少（完整 / 部分 / 暂无），点一行切过去。它自己不订阅任何 dataset —— 覆盖度
 * 是注册表里的静态事实，不需要再发一次请求来证明。
 *
 * @module dsh-invest-market/client/tabs/all-categories-tab
 */

import type { ReactNode } from 'react';
import type { MarketTabProps } from '../types.ts';
import { useLocale, useReportDataTime } from '../components/modules/shared.tsx';

/**
 * 全部分类页。
 * @param props - 分类注册表、当前分类与切换动作。
 * @returns 页面内容。
 */
export function AllCategoriesTab(props: MarketTabProps): ReactNode {
  const { t } = useLocale(props.localeSource);
  // 本页没有数据：页头的「更新于」应当是「等待数据」。
  useReportDataTime([], props.onDataTime);

  const rows = props.categories.filter((one) => one.id !== 'all');

  return (
    <div className="dsh-invest-market-page">
      <ul className="dsh-invest-market-categories" aria-label={t('tabs.label')}>
        {rows.map((category) => (
          <li key={category.id}>
            <button
              type="button"
              className="dsh-invest-market-category-row"
              data-category={category.id}
              data-coverage={category.coverage}
              aria-current={category.id === props.activeId ? 'page' : undefined}
              onClick={() => { props.selectTab(category.id); }}
            >
              <span className="dsh-invest-market-category-icon" aria-hidden="true">
                {category.icon(18)}
              </span>
              <span className="dsh-invest-market-category-main">
                <span className="dsh-invest-market-category-title">{t(category.titleKey)}</span>
                <span className="dsh-invest-market-category-summary">{t(category.summaryKey)}</span>
              </span>
              <span className={`dsh-invest-market-category-badge is-${category.coverage}`}>
                {t(`coverage.${category.coverage}`)}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {props.onRestartGuide === undefined ? null : (
        <div className="dsh-invest-market-guide-entry">
          <button
            type="button"
            className="dsh-invest-market-empty-card-action"
            onClick={props.onRestartGuide}
          >
            {t('emptyCard.action')}
          </button>
        </div>
      )}
    </div>
  );
}
