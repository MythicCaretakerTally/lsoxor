// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 海外分类页：港股 / 美股 / 期货 / 黄金共用的一页。
 *
 * 四页的差别只有订阅哪条 dataset、按什么分组，所以是一个带配置的页面，不是四份
 * 复制。分组标题与资产标签都走字典（载荷里没有名字，见 `quote-board` 的注释）。
 *
 * @module dsh-invest-market/client/tabs/quote-tab
 */

import type { ReactNode } from 'react';
import { useDataset } from '../use-dataset.ts';
import { SCENE_HK_QUOTES, SCENE_US_QUOTES } from '../../shared/board-scenes.ts';
import { SCENE_FUTURES, SCENE_METALS } from '../../shared/surface-scenes.ts';
import type { DictKey } from '../i18n.ts';
import type { OverseasPayload } from '../market-data.ts';
import type { MarketTabProps } from '../types.ts';
import { QuoteBoard, type QuoteBoardGroup } from '../components/modules/quote-board.tsx';
import {
  etfInstrumentOf,
  futuresInstrumentOf,
  hkStockInstrumentOf,
  usStockInstrumentOf,
  worldIndexTargetOf,
} from '../instrument-link.ts';
import {
  Section,
  SectionBody,
  SkeletonRows,
  dataChip,
  maybeChip,
  retryActionOf,
  useLocale,
  useReportDataTime,
} from '../components/modules/shared.tsx';

/** 点一格时打开的详情 target。 */
export interface QuoteTarget {
  readonly ticker: string;
  readonly venue?: string;
  readonly market?: string;
  readonly template: string;
}

/** 一个海外分类页的配置。 */
export interface QuotePageConfig {
  /** 场景 id（可换源）；单源也走场景，不再直连 dataset。 */
  readonly sceneId: string;
  /** 分级组：组标题 + 资产 id。 */
  readonly groups: readonly QuoteBoardGroup[];
  /** 点一格时的标的与模板（期货/贵金属有 K 线，港美个股仍只有报价）。 */
  readonly targetOf: (id: string) => QuoteTarget;
}

/** 港股：三大指数 + 蓝筹。 */
export const HK_QUOTE_CONFIG: QuotePageConfig = {
  sceneId: SCENE_HK_QUOTES,
  groups: [
    { id: 'indices', titleKey: 'quotes.group.indices', ids: ['hsi', 'hscei', 'hstech'] },
    { id: 'blueChips', titleKey: 'quotes.group.hkBlue', ids: ['00700', '09988', '03690', '01810', '00939', '02318', '00388'] },
    { id: 'tech', titleKey: 'quotes.group.hkTech', ids: ['09999', '09618', '00981', '01024', '09868'] },
  ],
  targetOf: (id) => {
    // 三条指数在腾讯有 K 线；个股走东财港股 venue；两个都没有时退回 quote-only。
    const index = worldIndexTargetOf(id);
    if (index.template === 'market:index') return index;
    const stock = hkStockInstrumentOf(id);
    if (stock !== undefined) return { ...stock, template: 'market:index' };
    return { ticker: id, template: 'market:quote' };
  },
};

/** 美股页的指数 id → 全球页那份快照的 id（标普在两边叫法不同）。 */
const US_INDEX_WORLD_ID: Readonly<Record<string, string>> = {
  dji: 'dji',
  ixic: 'nasdaq',
  spx: 'sp500',
};

/** 美股：三大指数 + 科技龙头。 */
export const US_QUOTE_CONFIG: QuotePageConfig = {
  sceneId: SCENE_US_QUOTES,
  groups: [
    { id: 'indices', titleKey: 'quotes.group.indices', ids: ['dji', 'ixic', 'spx'] },
    { id: 'megaCaps', titleKey: 'quotes.group.usMega', ids: ['aapl', 'msft', 'nvda', 'tsla', 'amzn', 'googl', 'meta'] },
    { id: 'china', titleKey: 'quotes.group.usChina', ids: ['pdd', 'baba', 'jd', 'nio', 'bidu'] },
  ],
  targetOf: (id) => {
    // 美股页的指数 id 是 `dji/ixic/spx`，全球页那份快照里标普叫 `sp500`。
    const index = worldIndexTargetOf(US_INDEX_WORLD_ID[id] ?? id);
    if (index.template === 'market:index') return index;
    const stock = usStockInstrumentOf(id);
    if (stock !== undefined) return { ...stock, template: 'market:index' };
    return { ticker: id, template: 'market:quote' };
  },
};

/** 期货：国内商品主连 + 外盘（K 线走 sina.futures）。 */
export const FUTURES_QUOTE_CONFIG: QuotePageConfig = {
  sceneId: SCENE_FUTURES,
  groups: [
    { id: 'index', titleKey: 'quotes.group.indexFutures', ids: ['a50', 'hsiF', 'ym', 'nkF', 'if', 'ic', 'ih', 'im'] },
    { id: 'bonds', titleKey: 'quotes.group.futuresBonds', ids: ['t', 'tf', 'ts', 'tl'] },
    { id: 'domestic', titleKey: 'quotes.group.futuresDomestic', ids: ['au', 'ag', 'cu', 'rb', 'i', 'sc', 'ru', 'm'] },
    { id: 'overseas', titleKey: 'quotes.group.futuresOverseas', ids: ['gc', 'si', 'cl', 'oil'] },
  ],
  targetOf: (id) => ({ ...futuresInstrumentOf(id), template: 'market:index' }),
};

/** 黄金：伦敦金银现货 + 纽约/上海期货 + 场内基金。 */
export const GOLD_QUOTE_CONFIG: QuotePageConfig = {
  sceneId: SCENE_METALS,
  groups: [
    { id: 'spot', titleKey: 'quotes.group.metalsSpot', ids: ['xau', 'xag'] },
    { id: 'futures', titleKey: 'quotes.group.metalsFutures', ids: ['gc', 'si', 'au', 'ag'] },
    { id: 'etf', titleKey: 'quotes.group.metalsEtf', ids: ['518880', '161226'] },
  ],
  targetOf: (id) => {
    // 两只场内基金不是期货：K 线与持仓走腾讯/东财的 ETF 面，模板也不同。
    const etf = etfInstrumentOf(id);
    if (etf !== undefined) return { ...etf, template: 'market:etf' };
    return { ...futuresInstrumentOf(id), template: 'market:index' };
  },
};

/**
 * 一个海外分类页。
 * @param props - 页面 props + 配置。
 * @returns 页面内容。
 */
export function QuoteTab(props: MarketTabProps & {
  readonly config: QuotePageConfig;
  /** 模块被设置隐藏时置 false：不订阅。 */
  readonly enabled?: boolean;
}): ReactNode {
  const { data, nonce, localeSource, config, enabled = true } = props;
  const { t, locale } = useLocale(localeSource);
  const state = useDataset<OverseasPayload>(data, config.sceneId, undefined, nonce, { enabled, scene: true });
  useReportDataTime([state], props.onDataTime);

  return (
    <div className="dsh-invest-market-page">
      <Section
        kind="quotes"
        title={t('section.quotes')}
        chips={maybeChip(dataChip(t, state, locale))}
        retry={retryActionOf(t, state)}
      >
        <SectionBody state={state} t={t} closed={false} skeleton={<SkeletonRows rows={3} />}>
          {(value) => (
            <QuoteBoard
              value={value}
              groups={config.groups}
              t={t}
              locale={locale}
              {...(props.onOpenInstrument === undefined
                ? {}
                : {
                  onOpen: (id, quote) => {
                    props.onOpenInstrument?.({
                      ...config.targetOf(id),
                      name: t(`quote.${id}` as DictKey),
                      price: quote.price,
                      changePct: quote.changePct,
                    });
                  },
                })}
            />
          )}
        </SectionBody>
      </Section>
    </div>
  );
}
