/**
 * ETF 分类页：场内 ETF 行情板 + 三只代表基金的概况。
 *
 * 同一个 dataset 用不同 `sort` 订阅三次：上游 `clist` 本来就支持按成交额（f6）或
 * 涨跌幅（f3，po 反向即跌幅）排序。三条订阅各自有数据态与重试，一条失败不影响另外两条；
 * 行情板把「当前看哪条榜」交给分段控件，宽栏自动铺回三列。
 *
 * @module dsh-invest-market/client/tabs/etf-tab
 */

import type { ReactNode } from 'react';
import { useDataset, type DatasetState } from '../use-dataset.ts';
import { SCENE_ETF_RANKING } from '../../shared/board-scenes.ts';
import { useModulePrefs } from '../module-prefs.ts';
import { LayoutFooter } from '../components/layout-footer.tsx';
import { ModuleSlot } from '../components/module-slot.tsx';
import {
  ETF_AMOUNT_PARAMS,
  ETF_GAINERS_PARAMS,
  ETF_LOSERS_PARAMS,
} from '../dataset-params.ts';
import { EtfBoard, type EtfLaneSpec } from '../components/etf-board.tsx';
import { EtfProfiles } from '../components/modules/etf-profiles.tsx';
import { etfInstrumentOf } from '../instrument-link.ts';
import type { Translate } from '../i18n.ts';
import type { EtfQuoteRow, EtfQuotesPayload } from '../market-data.ts';
import type { MarketTabProps } from '../types.ts';
import {
  Section,
  useLocale,
  useReportDataTime,
} from '../components/modules/shared.tsx';

/**
 * 榜单列表（设置里的顺序就是行情板上榜单的顺序）。
 * @param t - 翻译函数。
 * @returns 三张榜的 id、设置 id、行容器 id 与标题。
 */
function laneSpecsOf(t: Translate): readonly {
  readonly id: EtfLaneSpec['id'];
  readonly pref: string;
  readonly module: string;
  readonly title: string;
}[] {
  return [
    { id: 'amount', pref: 'etf.amount', module: 'etf-amount', title: t('etf.byAmount') },
    { id: 'gainers', pref: 'etf.gainers', module: 'etf-gainers', title: t('etf.gainers') },
    { id: 'losers', pref: 'etf.losers', module: 'etf-losers', title: t('etf.losers') },
  ];
}

/**
 * ETF 页。
 * @param props - 页面 props。
 * @returns 页面内容。
 */
export function EtfTab(props: MarketTabProps): ReactNode {
  const { data, nonce, localeSource } = props;
  const { t, locale } = useLocale(localeSource);
  const prefs = useModulePrefs('etf');
  const amount = useDataset<EtfQuotesPayload>(data, SCENE_ETF_RANKING, ETF_AMOUNT_PARAMS, nonce, { enabled: prefs.enabled('etf.amount'), scene: true });
  const gainers = useDataset<EtfQuotesPayload>(data, SCENE_ETF_RANKING, ETF_GAINERS_PARAMS, nonce, { enabled: prefs.enabled('etf.gainers'), scene: true });
  const losers = useDataset<EtfQuotesPayload>(data, SCENE_ETF_RANKING, ETF_LOSERS_PARAMS, nonce, { enabled: prefs.enabled('etf.losers'), scene: true });
  const states = [amount, gainers, losers] as const;
  useReportDataTime(states as readonly DatasetState<unknown>[], props.onDataTime);

  const open = props.onOpenInstrument;
  const openRow = open === undefined
    ? undefined
    : (row: EtfQuoteRow): void => {
      const target = etfInstrumentOf(row.code);
      if (target === undefined) return;
      open({
        ...target,
        template: 'market:etf',
        name: row.name,
        price: row.price,
        changePct: row.changePct,
      });
    };

  const byId = { amount, gainers, losers } as const;
  const lanes: EtfLaneSpec[] = laneSpecsOf(t)
    .filter((one) => prefs.enabled(one.pref))
    .sort((left, right) => prefs.order(left.pref) - prefs.order(right.pref))
    .map((one) => ({
      id: one.id,
      module: one.module,
      title: one.title,
      state: byId[one.id],
    }));

  return (
    <div className="dsh-invest-market-page">
      {lanes.length === 0 ? null : (
        <Section kind="etf" title={t('section.etf')}>
          <EtfBoard
            lanes={lanes}
            locale={locale}
            t={t}
            {...(openRow === undefined ? {} : { onOpen: openRow })}
          />
        </Section>
      )}

      <ModuleSlot prefs={prefs} id="etf.profiles">
        <EtfProfiles data={data} nonce={nonce} localeSource={localeSource} />
      </ModuleSlot>
      <LayoutFooter pageKey="etf" localeSource={localeSource} />
    </div>
  );
}
