// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 全球分类页：全球指数（按三个区域）+ 股指期货 + 外盘异动 + 要闻 + 快讯。
 *
 * 设计稿的全球页就是前三块：九格指数、八格股指期货、财经资讯；外盘异动是
 * 后来补的 —— 东财的港美涨跌榜早就装在这套里了（美股/港股页一直在用），这里接
 * 同一份 dataset，不再让全球页只有指数。
 *
 * @module dsh-invest-market/client/tabs/global-tab
 */

import type { ReactNode } from 'react';
import {
  FLASH_PARAMS,
  HEADLINES_PARAMS,
  HK_MOVERS_PARAMS,
  US_MOVERS_PARAMS,
} from '../dataset-params.ts';
import { useDataset, type DatasetState } from '../use-dataset.ts';
import { SCENE_WORLD_INDICES } from '../../shared/board-scenes.ts';
import { SCENE_FUTURES, SCENE_HK_MOVERS, SCENE_US_MOVERS } from '../../shared/surface-scenes.ts';
import { SCENE_MARKET_FLASH, SCENE_MARKET_HEADLINES } from '../../shared/live-scenes.ts';
import { useModulePrefs } from '../module-prefs.ts';
import { LayoutFooter } from '../components/layout-footer.tsx';
import { futuresInstrumentOf, worldIndexTargetOf } from '../instrument-link.ts';
import { ModuleSlot } from '../components/module-slot.tsx';
import type { DictKey } from '../i18n.ts';
import type { NewsPayload, OverseasPayload } from '../market-data.ts';
import type { MarketTabProps } from '../types.ts';
import { QuoteBoard, type QuoteBoardGroup } from '../components/modules/quote-board.tsx';
import { CrossAssetStrip } from '../components/modules/cross-asset.tsx';
import { OverseasMoversBoard } from '../components/modules/overseas-movers.tsx';
import { NewsList } from '../components/modules/news.tsx';
import {
  Card,
  EmptyCard,
  Section,
  SectionBody,
  SkeletonRows,
  dataChip,
  maybeChip,
  retryActionOf,
  useLocale,
  useReportDataTime,
} from '../components/modules/shared.tsx';

/** 三个交易时段的九格指数。 */
const WORLD_GROUPS: readonly QuoteBoardGroup[] = [
  { id: 'asiaPacific', titleKey: 'region.asiaPacific', ids: ['hsi', 'hscei', 'nikkei'] },
  { id: 'europe', titleKey: 'region.europe', ids: ['ftse', 'dax', 'cac'] },
  { id: 'americas', titleKey: 'region.americas', ids: ['dji', 'nasdaq', 'sp500'] },
];

/** 股指期货：中金所四个 + 外盘四个。 */
const INDEX_FUTURES_GROUP: readonly QuoteBoardGroup[] = [
  { id: 'indexFutures', ids: ['a50', 'hsiF', 'ym', 'nkF', 'if', 'ic', 'ih', 'im'] },
];

/**
 * 全球页。
 * @param props - 数据面、语言面、刷新 nonce 与打开动作。
 * @returns 页面内容。
 */
export function GlobalTab(props: MarketTabProps): ReactNode {
  const { data, nonce, localeSource } = props;
  const { t, locale } = useLocale(localeSource);
  const prefs = useModulePrefs('global');

  const world = useDataset<OverseasPayload>(data, SCENE_WORLD_INDICES, undefined, nonce, { enabled: prefs.enabled('global.indices'), scene: true });
  const futures = useDataset<OverseasPayload>(data, SCENE_FUTURES, undefined, nonce, { enabled: prefs.enabled('global.futures'), scene: true });
  const headlines = useDataset<NewsPayload>(data, SCENE_MARKET_HEADLINES, HEADLINES_PARAMS, nonce, { enabled: prefs.enabled('global.news'), scene: true });
  const flash = useDataset<NewsPayload>(data, SCENE_MARKET_FLASH, FLASH_PARAMS, nonce, { enabled: prefs.enabled('global.news'), scene: true });

  const states = [world, futures, headlines, flash] as const;
  useReportDataTime(states as readonly DatasetState<unknown>[], props.onDataTime);

  const allEmpty = states.every((one) => one.status === 'empty');
  const open = props.onOpenInstrument;

  return (
    <div className="dsh-invest-market-page">
      {allEmpty ? (
        <EmptyCard
          title={t('emptyCard.title')}
          body={t('emptyCard.body')}
          actionLabel={t('emptyCard.action')}
          {...(props.onRestartGuide === undefined ? {} : { onAction: props.onRestartGuide })}
        />
      ) : null}

      <ModuleSlot prefs={prefs} id="global.cross-asset">
      <Section kind="cross-asset" title={t('section.crossAsset')}>
        <CrossAssetStrip data={data} nonce={nonce} localeSource={localeSource} />
      </Section>
      </ModuleSlot>

      <ModuleSlot prefs={prefs} id="global.indices">
      <Section
        kind="global-indices"
        title={t('section.globalIndices')}
        chips={maybeChip(dataChip(t, world, locale))}
        retry={retryActionOf(t, world)}
      >
        <SectionBody state={world} t={t} closed={false} skeleton={<SkeletonRows rows={3} />}>
          {(value) => (
            <QuoteBoard
              value={value}
              groups={WORLD_GROUPS}
              layout="regions"
              t={t}
              locale={locale}
              {...(open === undefined
                ? {}
                : {
                  onOpen: (id, quote) => {
                    open({
                      ...worldIndexTargetOf(id),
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
      </ModuleSlot>

      <ModuleSlot prefs={prefs} id="global.futures">
      <Section
        kind="index-futures"
        title={t('section.indexFutures')}
        chips={maybeChip(dataChip(t, futures, locale))}
        retry={retryActionOf(t, futures)}
      >
        <SectionBody state={futures} t={t} closed={false} skeleton={<SkeletonRows rows={3} />}>
          {(value) => (
            <QuoteBoard
              value={value}
              groups={INDEX_FUTURES_GROUP}
              t={t}
              locale={locale}
              {...(open === undefined
                ? {}
                : {
                  onOpen: (id, quote) => {
                    open({
                      ...futuresInstrumentOf(id),
                      template: 'market:index',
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
      </ModuleSlot>

      <ModuleSlot prefs={prefs} id="global.movers">
        <OverseasMoversBoard
          sceneId={SCENE_US_MOVERS}
          params={US_MOVERS_PARAMS}
          titleKey="section.usMovers"
          kind="us-movers"
          emptyHintKey="movers.usEmpty"
          data={data}
          nonce={nonce}
          localeSource={localeSource}
          {...(open === undefined ? {} : { onOpenInstrument: open })}
          targetOf={(row) => ({ venue: 'eastmoney.us.stock', ticker: row.code.toUpperCase() })}
          template="market:index"
        />
        <OverseasMoversBoard
          sceneId={SCENE_HK_MOVERS}
          params={HK_MOVERS_PARAMS}
          titleKey="section.hkMovers"
          kind="hk-movers"
          emptyHintKey="movers.hkEmpty"
          data={data}
          nonce={nonce}
          localeSource={localeSource}
          {...(open === undefined ? {} : { onOpenInstrument: open })}
          targetOf={(row) => ({ venue: 'eastmoney.hk.stock', ticker: row.code })}
          template="market:index"
        />
      </ModuleSlot>

      <ModuleSlot prefs={prefs} id="global.news">
      <Section kind="news" title={t('section.news')}>
        <div className="dsh-invest-market-news-grid">
          <Card
            module="headlines"
            title={t('news.headlines')}
            className="dsh-invest-market-news-card"
            t={t}
            chips={maybeChip(dataChip(t, headlines, locale))}
            retry={headlines.status === 'ready' && (headlines.cached || headlines.stale) ? headlines.retry : undefined}
          >
            <SectionBody state={headlines} t={t} closed={false}>
              {(value) => <NewsList value={value} t={t} closed={false} variant="lead" />}
            </SectionBody>
          </Card>
          <Card
            module="flash"
            title={t('news.flash')}
            className="dsh-invest-market-news-card"
            t={t}
            chips={maybeChip(dataChip(t, flash, locale))}
            retry={flash.status === 'ready' && (flash.cached || flash.stale) ? flash.retry : undefined}
          >
            <SectionBody state={flash} t={t} closed={false}>
              {(value) => <NewsList value={value} t={t} closed={false} variant="wire" />}
            </SectionBody>
          </Card>
        </div>
      </Section>
      </ModuleSlot>
      <LayoutFooter pageKey="global" localeSource={localeSource} />
    </div>
  );
}
