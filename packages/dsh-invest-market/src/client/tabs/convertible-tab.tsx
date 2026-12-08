/**
 * 可转债分类页：成交额 / 涨幅 / 跌幅三张榜单。
 *
 * 新浪的转债列表在同一张表上换 `sort`/`asc` 就能给出三种口径，所以页面用同一
 * dataset 的三次订阅，而不是三条 dataset。点一行进整页详情：K 线走东财的股票
 * venue（沪市 `11xxxx` / 深市 `12xxxx` 在它的代码段里），模板 `market:bond`
 * 只画报价 + 图，不挂个股的研报/股东/资金流 tab（转债没有那些面）。
 *
 * @module dsh-invest-market/client/tabs/convertible-tab
 */

import type { ReactNode } from 'react';
import { useDataset, type DatasetState } from '../use-dataset.ts';
import { SCENE_CONVERTIBLE_RANKING } from '../../shared/board-scenes.ts';
import { useModulePrefs } from '../module-prefs.ts';
import { LayoutFooter } from '../components/layout-footer.tsx';
import { ModuleSlot } from '../components/module-slot.tsx';
import {
  CONVERTIBLE_AMOUNT_PARAMS,
  CONVERTIBLE_GAINERS_PARAMS,
  CONVERTIBLE_LOSERS_PARAMS,
} from '../dataset-params.ts';
import { formatAmount, formatPct, toneOf } from '../format.ts';
import type { Translate } from '../i18n.ts';
import { convertibleInstrumentOf } from '../instrument-link.ts';
import type { ConvertibleRow, ConvertiblesPayload } from '../market-data.ts';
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

/** 一张榜单里的行。 */
function ConvertibleRows(props: {
  readonly rows: readonly ConvertibleRow[];
  readonly t: Translate;
  readonly locale: string;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}): ReactNode {
  const { rows, t, locale, onOpenInstrument } = props;
  const viewRows = rows.map((row) => {
    const target = convertibleInstrumentOf(row.code);
    return {
      ...row,
      target: target === undefined
        ? undefined
        : { ...target, template: 'market:bond', name: row.name, price: row.price, changePct: row.changePct },
    };
  });
  if (viewRows.length === 0) return <EmptyState t={t} closed={false} />;
  return (
    <ul className="dsh-invest-market-rows">
      {viewRows.map((row, index) => (
        <Row
          key={row.code}
          rank={index + 1}
          name={row.name}
          code={row.code}
          tone={toneOf(row.changePct)}
          primary={formatPct(row.changePct)}
          secondary={row.amount === undefined ? undefined : formatAmount(row.amount, locale)}
          {...(onOpenInstrument === undefined || row.target === undefined
            ? {}
            : {
              openLabel: t('instrument.open', { name: row.name }),
              onOpen: () => { onOpenInstrument(row.target!); },
            })}
        />
      ))}
    </ul>
  );
}

/**
 * 可转债页。
 * @param props - 页面 props。
 * @returns 页面内容。
 */
export function ConvertibleTab(props: MarketTabProps): ReactNode {
  const { data, nonce, localeSource } = props;
  const { t, locale } = useLocale(localeSource);
  const prefs = useModulePrefs('convertible');
  const amount = useDataset<ConvertiblesPayload>(data, SCENE_CONVERTIBLE_RANKING, CONVERTIBLE_AMOUNT_PARAMS, nonce, { enabled: prefs.enabled('convertible.amount'), scene: true });
  const gainers = useDataset<ConvertiblesPayload>(data, SCENE_CONVERTIBLE_RANKING, CONVERTIBLE_GAINERS_PARAMS, nonce, { enabled: prefs.enabled('convertible.gainers'), scene: true });
  const losers = useDataset<ConvertiblesPayload>(data, SCENE_CONVERTIBLE_RANKING, CONVERTIBLE_LOSERS_PARAMS, nonce, { enabled: prefs.enabled('convertible.losers'), scene: true });
  const states = [amount, gainers, losers] as const;
  useReportDataTime(states as readonly DatasetState<unknown>[], props.onDataTime);

  const open = props.onOpenInstrument;
  const board = (title: string, module: string, state: DatasetState<ConvertiblesPayload>): ReactNode => (
    <Card
      module={module}
      title={title}
      t={t}
      chips={maybeChip(dataChip(t, state, locale))}
      retry={retryActionOf(t, state)?.onClick}
    >
      <SectionBody state={state} t={t} closed={false} skeleton={<SkeletonRows rows={5} />}>
        {(value) => (
          <ConvertibleRows rows={listOf(value.rows)} t={t} locale={locale} {...(open === undefined ? {} : { onOpenInstrument: open })} />
        )}
      </SectionBody>
    </Card>
  );

  return (
    <div className="dsh-invest-market-page">
      <Section kind="convertibles" title={t('section.convertibles')}>
        <div className="dsh-invest-market-lists">
          <ModuleSlot prefs={prefs} id="convertible.amount">{board(t('convertible.byAmount'), 'cb-amount', amount)}</ModuleSlot>
          <ModuleSlot prefs={prefs} id="convertible.gainers">{board(t('convertible.gainers'), 'cb-gainers', gainers)}</ModuleSlot>
          <ModuleSlot prefs={prefs} id="convertible.losers">{board(t('convertible.losers'), 'cb-losers', losers)}</ModuleSlot>
        </div>
      </Section>
      <LayoutFooter pageKey="convertible" localeSource={localeSource} />
    </div>
  );
}
