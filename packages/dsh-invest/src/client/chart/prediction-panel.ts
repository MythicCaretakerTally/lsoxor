// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 预测市场 outcomes 侧栏：事件问题、当前价格、24h 变化、结算与全部候选。
 *
 * 面板带 `when`（只在预测市场标的上出现），由贡献安装器按当前标的登记/撤销；
 * 控制器负责在进入预测标的时自动打开、离开时关掉。数据走
 * `MarketApi.symbols()` / 控制器预取的 store，不直接认识 Polymarket。
 *
 * @module dsh-invest/client/chart/prediction-panel
 */

import type { ChartPanelContribution, PanelApi } from '../../shared/chart-contributions/types.ts';
import { domIdOf } from '../../shared/chart-contributions/ids.ts';
import { loadPredictionRows } from './prediction-data.ts';
import {
  loadPredictionProfile,
  type PredictionMeta,
} from './prediction-meta.ts';
import {
  lastPriceOf,
  predictionGroupOf,
  PREDICTION_MAX_OUTCOMES,
  priceDeltaText,
  priceText,
  tickerOfChartSymbol,
  type PredictionOutcomeView,
} from './prediction-view.ts';
import { venueOfChartSymbol } from './prediction.ts';
import { timeframeMs } from '../../shared/timeframe.ts';
import { hostVenueInfo, hostVenueIsPrediction } from './host-provider.ts';
import {
  isPredictionOverlayEnabled,
  predictionOverlayData,
  setPredictionOverlayEnabled,
  subscribePredictionOverlayData,
  subscribePredictionOverlayEnabled,
  type PredictionOverlaySeries,
} from './prediction-overlay.ts';

/** 控制器在当前标的上应该对面板做什么。 */
export function predictionPanelAction(isPrediction: boolean, opened: boolean): 'open' | 'close' | 'none' {
  if (isPrediction) return opened ? 'none' : 'open';
  return opened ? 'close' : 'none';
}

/** 面板的注册 id；控制器用它开关面板。 */
export const PREDICTION_PANEL_CONTRIBUTION_ID = 'dsh-invest:prediction';
/** Vela DOM 里的面板 id。 */
export const PREDICTION_PANEL_ID = domIdOf(PREDICTION_PANEL_CONTRIBUTION_ID);

const LOAD_TIMEOUT_MS = 15_000;

function textOf(locale: 'zh' | 'en'): {
  loading: string;
  unsupported: string;
  empty: string;
  failed: string;
  retry: string;
  overlay: string;
  outcomes: string;
  noTrades: string;
  stale: string;
  live: string;
  resolved: string;
  unknownResolution: string;
  awaiting: string;
  resolvesIn: (days: number) => string;
} {
  return locale === 'zh'
    ? {
      loading: '正在读取 outcomes…',
      unsupported: '当前标的不属于预测市场。',
      empty: '没有同市场的其他 outcome。',
      failed: '读取失败。',
      retry: '重试',
      overlay: '叠加全部 outcome',
      outcomes: 'Outcomes',
      noTrades: '还没有成交',
      stale: '数据陈旧',
      live: '实时',
      resolved: '已结算',
      unknownResolution: '结算时间未知',
      awaiting: '等待结算',
      resolvesIn: (days) => `${days} 天后结算`,
    }
    : {
      loading: 'Loading outcomes…',
      unsupported: 'This symbol is not a prediction market.',
      empty: 'No sibling outcomes.',
      failed: 'Could not load.',
      retry: 'Retry',
      overlay: 'Overlay all outcomes',
      outcomes: 'Outcomes',
      noTrades: 'No trades yet',
      stale: 'Stale',
      live: 'Live',
      resolved: 'Resolved',
      unknownResolution: 'resolution date unknown',
      awaiting: 'awaiting resolution',
      resolvesIn: (days) => `resolves in ${days}d`,
    };
}

function withTimeout<T>(promise: Promise<T>, ms = LOAD_TIMEOUT_MS): Promise<T | undefined> {
  return Promise.race([
    promise,
    new Promise<undefined>((resolve) => { setTimeout(() => resolve(undefined), ms); }),
  ]);
}

function valueOf(series: readonly PredictionOverlaySeries[] | undefined, ticker: string): number | undefined {
  const found = series?.find((one) => one.ticker === ticker);
  return found === undefined ? undefined : lastPriceOf(found.bars);
}

/** 价格的变化，单位是报价币种价格本身（0.04 → +0.04）。 */
function deltaOf(
  series: readonly PredictionOverlaySeries[] | undefined,
  ticker: string,
  timeframe: string,
): number | undefined {
  const bars = series?.find((one) => one.ticker === ticker)?.bars;
  if (bars === undefined || bars.length < 2) return undefined;
  const last = bars[bars.length - 1]!;
  const span = timeframeMs(timeframe);
  const target = last.time - 24 * 3_600_000;
  let previous: number | undefined;
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    const bar = bars[index];
    if (bar === undefined) continue;
    if (bar.time <= target) { previous = bar.close; break; }
    // 没有 24h 前的点：用最早一根作为近似，别编一个 0。
    previous = bar.close;
    if (index === 0) break;
    if (bar.time < target + span) break;
  }
  return previous === undefined ? undefined : last.close - previous;
}

function resolutionText(meta: PredictionMeta | undefined, locale: 'zh' | 'en'): string {
  const text = textOf(locale);
  if (meta?.closed === true) return text.resolved;
  if (meta?.endDate === undefined) return text.unknownResolution;
  const days = Math.ceil((meta.endDate - Date.now()) / 86_400_000);
  return days > 0 ? text.resolvesIn(days) : text.awaiting;
}

function statusOf(
  price: number | undefined,
  meta: PredictionMeta | undefined,
  series: readonly PredictionOverlaySeries[] | undefined,
  ticker: string,
  timeframe: string,
  locale: 'zh' | 'en',
): { label: string; tone: 'live' | 'stale' | 'empty' | 'resolved' } {
  const text = textOf(locale);
  if (meta?.closed === true) return { label: text.resolved, tone: 'resolved' };
  if (price === undefined) return { label: text.noTrades, tone: 'empty' };
  const bars = series?.find((one) => one.ticker === ticker)?.bars;
  const last = bars === undefined || bars.length === 0 ? undefined : bars[bars.length - 1];
  const span = timeframeMs(timeframe);
  if (last !== undefined && Date.now() - last.time > span * 2) {
    return { label: text.stale, tone: 'stale' };
  }
  return { label: text.live, tone: 'live' };
}

interface OutcomePrice {
  readonly outcome: PredictionOutcomeView;
  readonly price?: number;
}

interface Loaded {
  question: string;
  rows: readonly OutcomePrice[];
  meta?: PredictionMeta;
}

async function loadOutcomes(api: PanelApi): Promise<Loaded | undefined> {
  const venue = venueOfChartSymbol(api.symbol);
  if (venue === '') return undefined;
  const ticker = api.instrument?.ticker ?? tickerOfChartSymbol(api.symbol);
  const [rows, profile] = await Promise.all([
    withTimeout(loadPredictionRows(venue, ticker)),
    loadPredictionProfile(venue, ticker),
  ]);
  if (rows === undefined) return undefined;
  const group = predictionGroupOf(api.symbol, rows);
  if (group === undefined) {
    return {
      question: profile.title ?? ticker,
      rows: [],
      ...(profile.meta === undefined ? {} : { meta: profile.meta }),
    };
  }
  const outcomes = group.outcomes.slice(0, PREDICTION_MAX_OUTCOMES).map((outcome) => ({
    outcome,
    ...(outcome.price === undefined ? {} : { price: outcome.price }),
  }));
  return {
    question: group.question,
    rows: outcomes,
    ...(profile.meta === undefined ? {} : { meta: profile.meta }),
  };
}

/**
 * 面板贡献。`when` 由核心在注册时补上（见 `extensions.ts`）：不是预测市场就不进
 * 面板条。挂在这里的 `id` 也用于控制器自动打开面板。
 */
export const predictionPanelContribution: ChartPanelContribution = {
  id: PREDICTION_PANEL_CONTRIBUTION_ID,
  title: 'Prediction market',
  icon: 'dsh-watchlist',
  order: 12,
  width: 320,
  minWidth: 260,
  maxWidth: 480,
  resizable: true,
  maximizable: true,
  fill: true,
  mount(container, api) {
    const root = document.createElement('div');
    root.className = 'dsh-invest-prediction-root';
    root.dataset.testid = 'prediction-panel';
    container.append(root);
    const body = document.createElement('div');
    body.className = 'dsh-invest-prediction-body';
    root.append(body);

    let seq = 0;
    let offMarket: (() => void) | undefined;
    let offData: (() => void) | undefined;
    let offEnabled: (() => void) | undefined;
    let last: Loaded | undefined;
    let retries = 0;
    let disposed = false;
    /** venue 元数据比面板晚到时，短延迟重试几次；不先发数据请求。 */
    let metaAttempts = 0;

    const seriesNow = (): readonly PredictionOverlaySeries[] | undefined =>
      predictionOverlayData(api.symbol, api.timeframe);

    const renderMessage = (message: string, retry = false): void => {
      body.replaceChildren();
      const line = document.createElement('div');
      line.className = 'dsh-invest-prediction-muted';
      line.textContent = message;
      body.append(line);
      if (retry) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dsh-invest-prediction-retry';
        button.dataset.testid = 'prediction-retry';
        button.textContent = textOf(api.locale).retry;
        button.addEventListener('click', () => { void refresh(); });
        body.append(button);
      }
    };

    const render = (): void => {
      if (last === undefined) {
        renderMessage(textOf(api.locale).loading);
        return;
      }
      const locale = api.locale;
      const text = textOf(locale);
      const series = seriesNow();
      const selectedTicker = api.instrument?.ticker ?? tickerOfChartSymbol(api.symbol);
      const selected = last.rows.find((item) => item.outcome.ticker === selectedTicker);
      const price = valueOf(series, selectedTicker) ?? selected?.price;
      const delta = deltaOf(series, selectedTicker, api.timeframe);
      const status = statusOf(price, last.meta, series, selectedTicker, api.timeframe, locale);

      body.replaceChildren();

      const question = document.createElement('div');
      question.className = 'dsh-invest-prediction-question';
      question.dataset.testid = 'prediction-question';
      question.textContent = last.question;

      const hero = document.createElement('div');
      hero.className = 'dsh-invest-prediction-hero';
      const heroRow = document.createElement('div');
      heroRow.className = 'dsh-invest-prediction-hero-row';
      const big = document.createElement('div');
      big.className = 'dsh-invest-prediction-big';
      big.dataset.testid = 'prediction-price';
      big.textContent = price === undefined ? '—' : priceText(price);
      const meta = document.createElement('div');
      meta.className = 'dsh-invest-prediction-hero-meta';
      const deltaEl = document.createElement('div');
      deltaEl.className = `dsh-invest-prediction-delta${delta === undefined ? '' : delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : ''}`;
      deltaEl.dataset.testid = 'prediction-delta';
      deltaEl.textContent = `${priceDeltaText(delta)} 24h`;
      const resolve = document.createElement('div');
      resolve.className = 'dsh-invest-prediction-resolve';
      resolve.dataset.testid = 'prediction-resolution';
      resolve.textContent = resolutionText(last.meta, locale);
      meta.append(deltaEl, resolve);
      heroRow.append(big, meta);
      const foot = document.createElement('div');
      foot.className = 'dsh-invest-prediction-hero-foot';
      const updated = document.createElement('span');
      const updatedBars = series?.find((one) => one.ticker === selectedTicker)?.bars;
      const lastBar = updatedBars === undefined ? undefined : updatedBars[updatedBars.length - 1];
      updated.textContent = lastBar === undefined ? '—' : new Date(lastBar.time).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit' });
      foot.append(updated);
      hero.append(heroRow, foot);

      const outcomes = document.createElement('div');
      outcomes.className = 'dsh-invest-prediction-outcomes';
      const head = document.createElement('div');
      head.className = 'dsh-invest-prediction-section';
      const headTitle = document.createElement('span');
      headTitle.textContent = text.outcomes;
      head.append(headTitle);
      const list = document.createElement('div');
      list.className = 'dsh-invest-prediction-list';
      if (last.rows.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'dsh-invest-prediction-muted';
        empty.dataset.testid = 'prediction-empty';
        empty.textContent = text.empty;
        list.append(empty);
      }
      for (const item of last.rows) {
        const itemTicker = item.outcome.ticker;
        const itemPrice = valueOf(series, itemTicker) ?? item.price;
        const itemDelta = deltaOf(series, itemTicker, api.timeframe);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'dsh-invest-prediction-row';
        row.dataset.testid = 'prediction-outcome';
        row.dataset.ticker = itemTicker;
        if (itemTicker === selectedTicker) row.setAttribute('aria-current', 'true');
        const dot = document.createElement('span');
        dot.className = 'dsh-invest-prediction-dot';
        const name = document.createElement('span');
        name.className = 'dsh-invest-prediction-name';
        name.textContent = item.outcome.label;
        const priceEl = document.createElement('span');
        priceEl.className = 'dsh-invest-prediction-price';
        priceEl.textContent = priceText(itemPrice);
        const change = document.createElement('span');
        change.className = `dsh-invest-prediction-change${itemDelta === undefined ? '' : itemDelta > 0 ? ' is-up' : itemDelta < 0 ? ' is-down' : ''}`;
        change.textContent = priceDeltaText(itemDelta);
        row.append(dot, name, priceEl, change);
        row.addEventListener('click', () => {
          if (itemTicker === selectedTicker) return;
          if (api.instrument === undefined) return;
          api.setSymbolWithInstrument({ ...api.instrument, ticker: itemTicker });
        });
        list.append(row);
      }
      outcomes.append(head, list);

      const toggle = document.createElement('label');
      toggle.className = 'dsh-invest-prediction-toggle';
      const toggleInput = document.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.checked = isPredictionOverlayEnabled();
      toggleInput.dataset.testid = 'prediction-overlay-toggle';
      toggleInput.addEventListener('change', () => { setPredictionOverlayEnabled(toggleInput.checked); });
      const toggleText = document.createElement('span');
      toggleText.textContent = text.overlay;
      toggle.append(toggleInput, toggleText);

      const footer = document.createElement('div');
      footer.className = 'dsh-invest-prediction-footer';
      const statusEl = document.createElement('span');
      statusEl.className = `dsh-invest-prediction-status is-${status.tone}`;
      statusEl.dataset.testid = 'prediction-status';
      statusEl.textContent = status.label;
      const source = document.createElement('span');
      source.className = 'dsh-invest-prediction-source';
      const venue = venueOfChartSymbol(api.symbol);
      source.textContent = hostVenueInfo(venue)?.displayName?.[locale] ?? venue.toUpperCase();
      footer.append(statusEl, source);

      body.append(question, hero, outcomes, toggle, footer);
    };

    async function refresh(): Promise<void> {
      if (disposed) return;
      const current = ++seq;
      const venue = venueOfChartSymbol(api.symbol);
      if (hostVenueInfo(venue) === undefined) {
        /*
         * 面板比 `/sources` 先挂载时，不能先发 event/profile 请求：那会在非预测
         * 标的上也拉一整套。元数据晚到就短延迟再看一眼，不猜。
         */
        renderMessage(textOf(api.locale).loading);
        if (metaAttempts < 5) {
          metaAttempts += 1;
          setTimeout(() => { if (!disposed) void refresh(); }, 200);
        } else {
          renderMessage(textOf(api.locale).failed, true);
        }
        return;
      }
      metaAttempts = 0;
      if (!hostVenueIsPrediction(venue)) {
        last = undefined;
        renderMessage(textOf(api.locale).unsupported);
        return;
      }
      render();
      try {
        const loaded = await loadOutcomes(api);
        if (current !== seq) return;
        if (loaded === undefined && retries < 2) {
          retries += 1;
          setTimeout(() => { void refresh(); }, 1_000);
          return;
        }
        if (loaded === undefined) {
          renderMessage(textOf(api.locale).failed, true);
          return;
        }
        retries = 0;
        last = loaded;
        render();
      } catch {
        if (current !== seq) return;
        renderMessage(textOf(api.locale).failed, true);
      }
    }

    offMarket = api.onMarketChange(() => { metaAttempts = 0; void refresh(); });
    offData = subscribePredictionOverlayData(() => { render(); });
    offEnabled = subscribePredictionOverlayEnabled(() => { render(); });
    renderMessage(textOf(api.locale).loading);
    void refresh();

    return () => {
      disposed = true;
      seq += 1;
      offMarket?.();
      offMarket = undefined;
      offData?.();
      offData = undefined;
      offEnabled?.();
      offEnabled = undefined;
      root.remove();
    };
  },
};
