// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 港股 / 美股页：报价板 + 指数估值（配了理杏仁 Token 才有）。
 *
 * 报价板（`QuoteTab`）与估值（`IndexValuationPanel`）各自订阅、各自收数据态：
 * 估值日频、报价十秒级，不该被同一条错误拖垮；没配 Token 时估值面板整段隐藏，
 * 报价页看起来与之前一致。涨跌榜的行同样点开有 K 线（东财港美股 venue）。
 *
 * @module dsh-invest-market/client/tabs/market-pages
 */

import type { ReactNode } from 'react';
import type { MarketTabProps } from '../types.ts';
import type { ValuationSpec } from '../components/modules/valuation.tsx';
import { IndexValuationPair } from '../components/modules/valuation.tsx';
import { OverseasMoversBoard } from '../components/modules/overseas-movers.tsx';
import type { DictKey } from '../i18n.ts';
import { HK_MOVERS_PARAMS, US_MOVERS_PARAMS } from '../dataset-params.ts';
import { SCENE_HK_MOVERS, SCENE_US_MOVERS } from '../../shared/surface-scenes.ts';
import type { OverseasMoverRow } from '../market-data.ts';
import { QuoteTab, HK_QUOTE_CONFIG, US_QUOTE_CONFIG, type QuotePageConfig } from './quote-tab.tsx';
import { useModulePrefs, type ModulePrefsView } from '../module-prefs.ts';
import { ModuleSlot } from '../components/module-slot.tsx';
import { LayoutFooter } from '../components/layout-footer.tsx';

/** 港股页要展示的估值指数。 */
const HK_VALUATIONS: readonly ValuationSpec[] = [
  { id: 'hsi', labelKey: 'valuation.hsi', market: 'hk', index: 'HSI' },
  { id: 'hstech', labelKey: 'valuation.hstech', market: 'hk', index: 'HSTECH' },
];

/** 美股页要展示的估值指数。 */
const US_VALUATIONS: readonly ValuationSpec[] = [
  { id: 'spx', labelKey: 'valuation.spx', market: 'us', index: '.INX' },
  { id: 'ixic', labelKey: 'valuation.ixic', market: 'us', index: '.IXIC' },
];

/** 涨跌榜的页面配置。 */
interface MoversPageConfig {
  readonly sceneId: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly titleKey: DictKey;
  readonly kind: string;
  readonly emptyHintKey: DictKey;
  readonly targetOf: (row: OverseasMoverRow) => { readonly venue?: string; readonly ticker: string };
}

/** 报价 + 涨跌榜 + 估值的页面骨架。 */
function QuoteWithValuations(props: {
  readonly page: MarketTabProps;
  /** 本页的设置 key（模块开关与顺序）。 */
  readonly pageKey: string;
  readonly config: QuotePageConfig;
  readonly valuations: readonly ValuationSpec[];
  readonly movers: MoversPageConfig;
  readonly prefs: ModulePrefsView;
  readonly quotesId: string;
  readonly moversId: string;
  readonly valuationId: string;
}): ReactNode {
  const { page, pageKey, config, valuations, movers, prefs, quotesId, moversId, valuationId } = props;
  return (
    <div className="dsh-invest-market-page">
      <ModuleSlot prefs={prefs} id={quotesId}>
        <QuoteTab {...page} config={config} enabled={prefs.enabled(quotesId)} />
      </ModuleSlot>
      <ModuleSlot prefs={prefs} id={moversId}>
      <OverseasMoversBoard
        sceneId={movers.sceneId}
        params={movers.params}
        titleKey={movers.titleKey}
        kind={movers.kind}
        emptyHintKey={movers.emptyHintKey}
        data={page.data}
        nonce={page.nonce}
        localeSource={page.localeSource}
        {...(page.onOpenInstrument === undefined ? {} : { onOpenInstrument: page.onOpenInstrument })}
        targetOf={movers.targetOf}
        template="market:index"
      />
      </ModuleSlot>
      <ModuleSlot prefs={prefs} id={valuationId}>
      {valuations.length === 2 ? (
        <IndexValuationPair
          specs={valuations as unknown as [ValuationSpec, ValuationSpec]}
          data={page.data}
          nonce={page.nonce}
          localeSource={page.localeSource}
        />
      ) : null}
      </ModuleSlot>
      <LayoutFooter pageKey={pageKey} localeSource={page.localeSource} />
    </div>
  );
}

/** 港股页。 */
export function HkTab(props: MarketTabProps): ReactNode {
  const prefs = useModulePrefs('hk');
  return (
    <QuoteWithValuations
      page={props}
      pageKey="hk"
      prefs={prefs}
      quotesId="hk.quotes"
      moversId="hk.movers"
      valuationId="hk.valuation"
      config={HK_QUOTE_CONFIG}
      valuations={HK_VALUATIONS}
      movers={{
        sceneId: SCENE_HK_MOVERS,
        params: HK_MOVERS_PARAMS,
        titleKey: 'section.hkMovers',
        kind: 'hk-movers',
        emptyHintKey: 'movers.hkEmpty',
        targetOf: (row) => ({ venue: 'eastmoney.hk.stock', ticker: row.code }),
      }}
    />
  );
}

/** 美股页。 */
export function UsTab(props: MarketTabProps): ReactNode {
  const prefs = useModulePrefs('us');
  return (
    <QuoteWithValuations
      page={props}
      pageKey="us"
      prefs={prefs}
      quotesId="us.quotes"
      moversId="us.movers"
      valuationId="us.valuation"
      config={US_QUOTE_CONFIG}
      valuations={US_VALUATIONS}
      movers={{
        sceneId: SCENE_US_MOVERS,
        params: US_MOVERS_PARAMS,
        titleKey: 'section.usMovers',
        kind: 'us-movers',
        emptyHintKey: 'movers.usEmpty',
        targetOf: (row) => ({ venue: 'eastmoney.us.stock', ticker: row.code.toUpperCase() }),
      }}
    />
  );
}
