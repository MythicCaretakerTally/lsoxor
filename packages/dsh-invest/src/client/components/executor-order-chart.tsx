// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Executor Session 下单 dock 左侧的只读 K 线。
 *
 * Vela 与行情都在这一层：会话展示包只给位置，不 import 图表库。标的跟随下单
 * 表单；订单/成交/持仓标注由会话 view 推导，不额外订阅账本。
 *
 * @module dsh-invest/client/components/executor-order-chart
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import type { OrderChartSubject } from 'dsh-invest-executor-session-ui';
import { orderChartAnnotations, orderChartDefaultTimeframe, orderChartRef, orderChartTimeframes } from '../chart/order-chart-model.ts';
import { velaSymbolOf } from '../../shared/invest/identity.ts';
import { mountOrderChart, type OrderChartDescribe, type OrderChartHandle, type OrderChartStatus } from '../chart/order-chart.ts';
import { readDocumentTheme } from '../chart/theme.ts';
import { venueTimeframesOf } from '../chart/venue-timeframes.ts';
import type { Translate } from '../i18n.ts';

export interface ExecutorOrderChartProps {
  readonly t: Translate;
  readonly locale: 'zh' | 'en';
  readonly view: ExecutorSessionView;
  readonly subject: OrderChartSubject;
}

function priceText(price: number): string {
  return Number.isInteger(price) ? String(price) : price.toLocaleString(undefined, { maximumFractionDigits: 8 });
}

function describeFor(t: Translate): OrderChartDescribe {
  const sideWord = (side: 'buy' | 'sell' | undefined): string =>
    side === 'sell' ? t('executor.orderChart.sell') : t('executor.orderChart.buy');
  const timeText = (time: number): string => {
    const tag = t.locale === 'en' ? 'en-US' : 'zh-CN';
    return new Date(time).toLocaleString(tag, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  return {
    orderLine: (_kind, side, qty, price) => t('executor.orderChart.line.order', {
      side: side === undefined ? '' : sideWord(side),
      qty: qty ?? '—',
      price: priceText(price),
    }),
    entryLine: (price) => t('executor.orderChart.line.entry', { price: priceText(price) }),
    breakevenLine: (price) => t('executor.orderChart.line.breakeven', { price: priceText(price) }),
    fillArrow: (side, qty) => t('executor.orderChart.fill.arrow', {
      letter: side === 'buy' ? 'B' : 'S',
      qty,
    }),
    fillTooltip: (side, qty, price, fee, time) => t('executor.orderChart.fill.tooltip', {
      side: sideWord(side),
      qty,
      price: priceText(price),
      fee: fee ?? '—',
      time: timeText(time),
    }),
    fillsGroup: t('executor.orderChart.fillsGroup'),
  };
}

const TIMEFRAME_KEY: Readonly<Record<string, string>> = {
  '15': 'executor.orderChart.timeframe.15',
  '60': 'executor.orderChart.timeframe.60',
  '240': 'executor.orderChart.timeframe.240',
  D: 'executor.orderChart.timeframe.D',
};

/**
 * 下单 dock 的迷你图。
 * @param props - 当前语言、会话视图与标的。
 * @returns 图卡片；数据不可用时只占图槽，不影响表单。
 */
export function ExecutorOrderChart({ t, locale, view, subject }: ExecutorOrderChartProps): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<OrderChartHandle | undefined>(undefined);
  const mountedSymbol = useRef('');
  const mountedTimeframe = useRef('');
  const ref = orderChartRef(subject);
  const symbol = ref === undefined ? '' : velaSymbolOf(ref);
  const venue = ref?.venue ?? subject.venue;
  const chartInstrument = ref === undefined ? undefined : {
    venue,
    ticker: ref.ticker,
    ...(ref.market === undefined ? {} : { market: ref.market }),
    ...(subject.marketType === undefined ? {} : { type: subject.marketType }),
  };
  const annotations = useMemo(() => orderChartAnnotations(view, subject), [view, subject]);
  const describe = useMemo(() => describeFor(t), [t]);
  const [supported, setSupported] = useState<readonly string[] | undefined>(undefined);
  const [timeframe, setTimeframe] = useState('60');
  const [status, setStatus] = useState<OrderChartStatus>({ kind: 'loading' });
  const [visible, setVisible] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [handleVersion, setHandleVersion] = useState(0);
  const appliedSignature = useRef('');
  const appliedDescribe = useRef<OrderChartDescribe | undefined>(undefined);
  const symbolRef = useRef(symbol);
  const timeframeRef = useRef(timeframe);
  const annotationsRef = useRef(annotations);
  const describeRef = useRef(describe);
  symbolRef.current = symbol;
  timeframeRef.current = timeframe;
  annotationsRef.current = annotations;
  describeRef.current = describe;

  useEffect(() => {
    const element = rootRef.current;
    if (element === null) return undefined;
    const sync = (): void => {
      const width = element.clientWidth;
      setVisible(width > 0);
      if (width > 0) handleRef.current?.resize();
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || symbol === '' || venue === '') return undefined;
    let disposed = false;
    let handle: OrderChartHandle | undefined;
    setStatus({ kind: 'loading' });
    void (async () => {
      const list = await venueTimeframesOf(venue, locale).catch(() => undefined);
      if (disposed) return;
      const chips = orderChartTimeframes(list);
      setSupported(chips);
      let nextTimeframe = timeframeRef.current;
      if (!chips.includes(nextTimeframe)) {
        nextTimeframe = orderChartDefaultTimeframe(list);
        setTimeframe(nextTimeframe);
      }
      try {
        handle = await mountOrderChart({
          container: rootRef.current!,
          symbol,
          ...(chartInstrument === undefined ? {} : { instrument: chartInstrument }),
          venue,
          timeframe: nextTimeframe,
          locale,
          theme: readDocumentTheme(),
          annotations: annotationsRef.current,
          describe: describeRef.current,
          onStatus: (next) => { if (!disposed) setStatus(next); },
          onTimeframeFallback: (next) => { if (!disposed) setTimeframe(next); },
        });
      } catch (caught) {
        if (!disposed) setStatus({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
        return;
      }
      if (disposed) { handle.destroy(); return; }
      handleRef.current = handle;
      mountedSymbol.current = symbol;
      mountedTimeframe.current = nextTimeframe;
      appliedSignature.current = '';
      appliedDescribe.current = undefined;
      setHandleVersion((value) => value + 1);
    })();
    return () => {
      disposed = true;
      handleRef.current = undefined;
      handle?.destroy();
    };
    // 换 venue/重试才重建；换标的/周期走 setMarket。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, venue, attempt]);

  useEffect(() => {
    const handle = handleRef.current;
    if (handle === undefined || symbol === '' || symbol === mountedSymbol.current) return;
    mountedSymbol.current = symbol;
    void handle.setMarket(symbol, timeframeRef.current, chartInstrument);
  }, [symbol, handleVersion]);

  useEffect(() => {
    const handle = handleRef.current;
    if (handle === undefined || timeframe === mountedTimeframe.current) return;
    mountedTimeframe.current = timeframe;
    void handle.setTimeframe(timeframe);
  }, [timeframe, handleVersion]);

  useEffect(() => {
    const handle = handleRef.current;
    if (handle === undefined) return;
    if (annotations.signature === appliedSignature.current && describe === appliedDescribe.current) return;
    appliedSignature.current = annotations.signature;
    appliedDescribe.current = describe;
    handle.setAnnotations(annotations, describe);
  }, [annotations, describe, handleVersion]);

  useEffect(() => {
    handleRef.current?.setLocale(locale);
  }, [locale, handleVersion]);

  const chips = supported === undefined ? orderChartTimeframes(undefined) : supported;
  const instrument = ref?.ticker ?? subject.instrument;
  const legend = annotations.lines.slice(0, 6).map((line) => ({
    id: line.id,
    kind: line.kind,
    side: line.side,
    label: line.kind === 'order'
      ? t('executor.orderChart.line.orderShort', {
        side: line.side === 'sell' ? t('executor.orderChart.sell') : t('executor.orderChart.buy'),
        qty: line.qty ?? '—',
      })
      : line.kind === 'breakeven' ? describe.breakevenLine(line.price) : describe.entryLine(line.price),
    title: line.kind === 'order'
      ? describe.orderLine('order', line.side, line.qty, line.price)
      : line.kind === 'breakeven' ? describe.breakevenLine(line.price) : describe.entryLine(line.price),
  }));
  const hiddenLines = Math.max(0, annotations.lines.length - legend.length);
  return (
    <section className="dsh-invest-order-chart" data-order-chart-ui aria-label={t('executor.orderChart.title', { instrument })}>
      <div className="dsh-invest-order-chart-head">
        <span className="dsh-invest-order-chart-symbol" title={subject.instrument}>{instrument}</span>
        <span className="dsh-invest-order-chart-venue">{subject.pluginId}</span>
        <div className="dsh-invest-order-chart-timeframes" role="group" aria-label={t('executor.orderChart.timeframe')}>
          {chips.map((chip) => (
            <button
              key={chip}
              type="button"
              data-order-chart-timeframe={chip}
              aria-pressed={chip === timeframe}
              onClick={() => setTimeframe(chip)}
            >
              {t(TIMEFRAME_KEY[chip] ?? chip)}
            </button>
          ))}
        </div>
      </div>
      {legend.length === 0 && annotations.fills.length === 0 ? null : (
        <div className="dsh-invest-order-chart-legend" data-order-chart-legend>
          {legend.map((item) => (
            <span key={item.id} data-order-chart-line={item.kind} data-side={item.side} title={item.title}>
              <i aria-hidden="true" data-tone={item.kind === 'order' ? (item.side === 'sell' ? 'sell' : 'buy') : item.kind} />
              {item.label}
            </span>
          ))}
          {hiddenLines > 0 ? <span data-order-chart-line-more>+{hiddenLines}</span> : null}
          {annotations.fills.length === 0 ? null : (
            <span data-order-chart-fill-count>{t('executor.orderChart.fillsGroup')} {annotations.fills.length}</span>
          )}
        </div>
      )}
      <div className="dsh-invest-order-chart-body">
        <div ref={rootRef} className="dsh-invest-order-chart-canvas" data-order-chart-canvas />
        {status.kind === 'ready' ? null : (
          <div className="dsh-invest-order-chart-status" data-order-chart-status={status.kind} role="status">
            <span>
              {status.kind === 'loading' ? t('executor.orderChart.loading')
                : status.kind === 'empty' ? t('executor.orderChart.empty')
                  : status.kind === 'unresolved' ? t('executor.orderChart.unresolved')
                    : status.kind === 'unavailable' ? t('executor.orderChart.unavailable')
                      : t('executor.orderChart.error', { message: status.kind === 'error' ? status.message : '' })}
            </span>
            {status.kind === 'error' || status.kind === 'unresolved' ? (
              <button type="button" onClick={() => setAttempt((value) => value + 1)}>{t('executor.orderChart.retry')}</button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
