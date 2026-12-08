// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 港股 / 美股的涨跌榜（东财 `clist`，港股 `m:116`、美股三个交易所）。
 *
 * 一条 dataset 同时给涨幅与跌幅两张榜（provider 并发两次请求），所以页面上是一段
 * 两卡；哪张失败就只坏那一张。点一行打开对应交易所的详情：装了东财时港美个股
 * 有日线 K 线（`eastmoney.hk.stock` / `eastmoney.us.stock`），没装时只剩报价
 * hint —— 模板由调用方给，默认 quote-only。
 *
 * @module dsh-invest-market/client/components/modules/overseas-movers
 */

import type { ReactNode } from 'react';
import { formatPct, formatPrice, toneOf } from '../../format.ts';
import type { DictKey, LocaleSource, Translate } from '../../i18n.ts';
import type { OverseasMoverRow, OverseasMoversPayload } from '../../market-data.ts';
import type { MarketTabProps, OpenInstrumentTarget } from '../../types.ts';
import { useDataset, type DatasetState } from '../../use-dataset.ts';
import {
  Card,
  Row,
  Section,
  SectionBody,
  SkeletonRows,
  dataChip,
  maybeChip,
  retryActionOf,
  useLocale,
} from './shared.tsx';

/** 一张榜的行。 */
function MoverRows(props: {
  readonly rows: readonly (OverseasMoverRow & { readonly target?: OpenInstrumentTarget })[];
  readonly t: Translate;
  readonly locale: string;
  readonly unavailable: boolean;
  readonly emptyHint: string;
  readonly onOpen?: (row: OverseasMoverRow & { readonly target?: OpenInstrumentTarget }) => void;
  readonly openLabelOf?: (row: OverseasMoverRow) => string;
}): ReactNode {
  const { rows, t, locale, unavailable, emptyHint, onOpen, openLabelOf } = props;
  if (unavailable) {
    return <p className="dsh-invest-market-valuation-empty">{emptyHint}</p>;
  }
  if (rows.length === 0) {
    return <p className="dsh-invest-market-valuation-empty">{t('state.emptyHint')}</p>;
  }
  return (
    <ul className="dsh-invest-market-rows">
      {rows.map((row, index) => (
        <Row
          key={row.code}
          rank={index + 1}
          name={row.name}
          code={row.code}
          tone={toneOf(row.changePct)}
          primary={formatPct(row.changePct)}
          secondary={formatPrice(row.price, locale)}
          {...(onOpen === undefined
            ? {}
            : {
              openLabel: openLabelOf?.(row),
              onOpen: () => { onOpen(row); },
            })}
        />
      ))}
    </ul>
  );
}

/** 一段两卡的海外涨跌榜。 */
export function OverseasMoversBoard(props: {
  readonly sceneId: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly titleKey: DictKey;
  readonly kind: string;
  readonly emptyHintKey: DictKey;
  readonly data: MarketTabProps['data'];
  readonly nonce: number;
  readonly localeSource: LocaleSource;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
  readonly targetOf: (row: OverseasMoverRow) => { readonly venue?: string; readonly ticker: string };
  /** 打开用的详情模板；默认 quote-only，接了 K 线的页面传 `market:index`。 */
  readonly template?: string;
}): ReactNode {
  const {
    sceneId, params, titleKey, kind, emptyHintKey, data, nonce, localeSource,
    onOpenInstrument, targetOf, template = 'market:quote',
  } = props;
  const state = useDataset<OverseasMoversPayload>(data, sceneId, params, nonce, { scene: true });
  const { t, locale } = useLocale(localeSource);

  const rowsWithTarget = (rows: readonly OverseasMoverRow[]) => rows.map((row) => ({
    ...row,
    target: {
      ...targetOf(row),
      template,
      name: row.name,
      price: row.price,
      changePct: row.changePct,
    },
  }));
  const open = onOpenInstrument === undefined
    ? undefined
    : (row: OverseasMoverRow & { readonly target?: OpenInstrumentTarget }): void => {
      if (row.target !== undefined) onOpenInstrument(row.target);
    };
  const openLabelOf = (row: OverseasMoverRow): string => t('instrument.open', { name: row.name });

  const card = (which: 'gainers' | 'losers', labelKey: DictKey, stateOf: DatasetState<OverseasMoversPayload>): ReactNode => (
    <Card
      module={`${kind}-${which}`}
      title={t(labelKey)}
      t={t}
      chips={maybeChip(dataChip(t, stateOf, locale))}
      retry={retryActionOf(t, stateOf)?.onClick}
    >
      <SectionBody state={stateOf} t={t} closed={false} skeleton={<SkeletonRows rows={5} />}>
        {(value) => (
          <MoverRows
            rows={rowsWithTarget(value[which])}
            t={t}
            locale={locale}
            unavailable={value.unavailable.includes(which)}
            emptyHint={t(emptyHintKey)}
            {...(open === undefined ? {} : { onOpen: open, openLabelOf })}
          />
        )}
      </SectionBody>
    </Card>
  );

  return (
    <Section kind={kind} title={t(titleKey)} chips={maybeChip(dataChip(t, state, locale))} retry={retryActionOf(t, state)}>
      <div className="dsh-invest-market-lists is-two">
        {card('gainers', 'movers.gainers', state)}
        {card('losers', 'movers.losers', state)}
      </div>
    </Section>
  );
}
