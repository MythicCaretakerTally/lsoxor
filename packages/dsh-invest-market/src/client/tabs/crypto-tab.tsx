// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 加密货币分类页：市场总览 + 市值 / 成交额 / 24h 涨幅 / 24h 跌幅 四张榜。
 *
 * CoinGecko 的 markets 端点不按涨跌幅排序，所以涨跌榜是「先扫市值前 100，再在
 * provider 里按 24h 涨跌排序后取前 N」；成交额榜走上游的 `order=volume_desc`。
 * 四张榜是同一场景的四种 `sort`，总览是另一条 dataset（`coingecko:global-stats`）。
 *
 * @module dsh-invest-market/client/tabs/crypto-tab
 */

import type { ReactNode } from 'react';
import { useDataset, type DatasetState } from '../use-dataset.ts';
import { useModulePrefs } from '../module-prefs.ts';
import { LayoutFooter } from '../components/layout-footer.tsx';
import { ModuleSlot } from '../components/module-slot.tsx';
import { SCENE_CRYPTO_TOP } from '../../shared/scenes.ts';
import { SCENE_CRYPTO_GLOBAL } from '../../shared/surface-scenes.ts';
import {
  COIN_GAINERS_PARAMS,
  COIN_LOSERS_PARAMS,
  COIN_MARKET_CAP_PARAMS,
  COIN_VOLUME_PARAMS,
} from '../dataset-params.ts';
import { formatAmount, formatPct, formatPrice, toneOf } from '../format.ts';
import type { GlobalStatsPayload, TopCoinRow, TopCoinsPayload } from '../market-data.ts';
import type { Translate } from '../i18n.ts';
import type { MarketTabProps, OpenInstrumentTarget } from '../types.ts';
import {
  Card,
  EmptyState,
  Row,
  Section,
  SectionBody,
  SkeletonRows,
  dataChip,
  listOf,
  maybeChip,
  retryActionOf,
  useLocale,
  useReportDataTime,
} from '../components/modules/shared.tsx';

/** 一张榜里的行。 */
function CoinRows(props: {
  readonly rows: readonly TopCoinRow[];
  readonly t: Translate;
  readonly locale: string;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { rows, t, locale, onOpenInstrument } = props;
  const viewRows = rows.map((row) => {
    const symbol = row.symbol.toUpperCase();
    return {
      ...row,
      symbol,
      target: {
        ticker: symbol,
        template: 'stock',
        name: row.name,
        price: row.price,
        changePct: row.changePct24h,
      } satisfies OpenInstrumentTarget,
    };
  });
  if (viewRows.length === 0) return <EmptyState t={t} closed={false} />;
  return (
    <ul className="dsh-invest-market-rows">
      {viewRows.map((row, index) => {
        const symbol = row.symbol;
        return (
          <Row
            key={row.id}
            rank={Number.isFinite(row.rank) && row.rank > 0 ? row.rank : index + 1}
            name={row.name}
            code={row.marketCap === undefined ? symbol : `${symbol} · ${formatAmount(row.marketCap, locale)}`}
            tone={toneOf(row.changePct24h)}
            primary={formatPrice(row.price, locale)}
            secondary={formatPct(row.changePct24h)}
            secondaryTone={toneOf(row.changePct24h)}
            {...(onOpenInstrument === undefined
              ? {}
              : {
                openLabel: t('instrument.open', { name: row.name }),
                onOpen: () => { onOpenInstrument(row.target); },
              })}
          />
        );
      })}
    </ul>
  );
}

/** 一格总览数字。 */
function StatTile(props: {
  readonly label: string;
  readonly value: string;
  readonly tone?: 'up' | 'down';
}): ReactNode {
  return (
    <div className="dsh-invest-market-stat">
      <span className="dsh-invest-market-stat-label">{props.label}</span>
      <span className={`dsh-invest-market-stat-value${props.tone === undefined ? '' : ` is-${props.tone}`}`}>
        {props.value}
      </span>
    </div>
  );
}

/** 总览条。 */
function StatsStrip(props: {
  readonly value: GlobalStatsPayload;
  readonly t: Translate;
  readonly locale: string;
}): ReactNode {
  const { value, t, locale } = props;
  const tone = value.marketCapChangePct24h >= 0 ? 'up' : 'down';
  return (
    <div className="dsh-invest-market-stats">
      <StatTile label={t('crypto.stats.cap')} value={formatAmount(value.totalMarketCapUsd, locale)} />
      <StatTile label={t('crypto.stats.volume')} value={formatAmount(value.totalVolumeUsd, locale)} />
      <StatTile label={t('crypto.stats.dominance')} value={`${value.btcDominancePct.toFixed(1)}%`} />
      <StatTile label={t('crypto.stats.change')} value={formatPct(value.marketCapChangePct24h)} tone={tone} />
    </div>
  );
}

/**
 * 加密货币页。
 * @param props - 页面 props。
 * @returns 页面内容。
 */
export function CryptoTab(props: MarketTabProps): ReactNode {
  const { data, nonce, localeSource } = props;
  const { t, locale } = useLocale(localeSource);
  const prefs = useModulePrefs('crypto');
  const stats = useDataset<GlobalStatsPayload>(data, SCENE_CRYPTO_GLOBAL, undefined, nonce, {
    enabled: prefs.enabled('crypto.stats'),
    scene: true,
  });
  const cap = useDataset<TopCoinsPayload>(data, SCENE_CRYPTO_TOP, COIN_MARKET_CAP_PARAMS, nonce, { enabled: prefs.enabled('crypto.market-cap'), scene: true });
  const volume = useDataset<TopCoinsPayload>(data, SCENE_CRYPTO_TOP, COIN_VOLUME_PARAMS, nonce, { enabled: prefs.enabled('crypto.volume'), scene: true });
  const gainers = useDataset<TopCoinsPayload>(data, SCENE_CRYPTO_TOP, COIN_GAINERS_PARAMS, nonce, { enabled: prefs.enabled('crypto.gainers'), scene: true });
  const losers = useDataset<TopCoinsPayload>(data, SCENE_CRYPTO_TOP, COIN_LOSERS_PARAMS, nonce, { enabled: prefs.enabled('crypto.losers'), scene: true });
  const states = [stats, cap, volume, gainers, losers] as const;
  useReportDataTime(states as readonly DatasetState<unknown>[], props.onDataTime);

  const open = props.onOpenInstrument;
  const board = (title: string, module: string, state: DatasetState<TopCoinsPayload>): ReactNode => (
    <Card
      module={module}
      title={title}
      t={t}
      chips={maybeChip(dataChip(t, state, locale))}
      retry={retryActionOf(t, state)?.onClick}
    >
      <SectionBody state={state} t={t} closed={false} skeleton={<SkeletonRows rows={5} />}>
        {(value) => (
          <CoinRows rows={listOf(value.rows)} t={t} locale={locale} {...(open === undefined ? {} : { onOpenInstrument: open })} />
        )}
      </SectionBody>
    </Card>
  );

  return (
    <div className="dsh-invest-market-page">
      <Section
        kind="crypto"
        title={t('section.crypto')}
        chips={maybeChip(dataChip(t, stats, locale))}
        retry={retryActionOf(t, stats)}
      >
        <ModuleSlot prefs={prefs} id="crypto.stats">
          <SectionBody state={stats} t={t} closed={false} skeleton={<SkeletonRows rows={1} />}>
            {(value) => <StatsStrip value={value} t={t} locale={locale} />}
          </SectionBody>
        </ModuleSlot>
        <div className="dsh-invest-market-lists is-four">
          <ModuleSlot prefs={prefs} id="crypto.market-cap">{board(t('crypto.byMarketCap'), 'coin-cap', cap)}</ModuleSlot>
          <ModuleSlot prefs={prefs} id="crypto.volume">{board(t('crypto.byVolume'), 'coin-volume', volume)}</ModuleSlot>
          <ModuleSlot prefs={prefs} id="crypto.gainers">{board(t('crypto.gainers'), 'coin-gainers', gainers)}</ModuleSlot>
          <ModuleSlot prefs={prefs} id="crypto.losers">{board(t('crypto.losers'), 'coin-losers', losers)}</ModuleSlot>
        </div>
      </Section>
      <LayoutFooter pageKey="crypto" localeSource={localeSource} />
    </div>
  );
}
