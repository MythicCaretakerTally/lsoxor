// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图内 outcome legend。Vela 原生 legend 只有「标题 + 单值」，表达不了
 * 每个 outcome 各自的价格；这里按原型在 chart cell 左上角画一组 chip，
 * 并把叠加开关放在同一块里，图内就能开/关。
 */

import {
  isPredictionOverlayEnabled,
  setPredictionOverlayEnabled,
} from './prediction-overlay.ts';
import { priceText } from './prediction-view.ts';

export const PREDICTION_LEGEND_TESTID = 'prediction-legend';

export interface PredictionLegendOutcome {
  readonly ticker: string;
  readonly label: string;
  readonly price?: number;
  readonly selected: boolean;
  readonly color: string;
}

export interface PredictionLegendModel {
  readonly venue: string;
  readonly ticker: string;
  readonly question: string;
  readonly locale: 'zh' | 'en';
  readonly outcomes: readonly PredictionLegendOutcome[];
}

export function mountPredictionLegend(cell: HTMLElement): HTMLElement {
  const existing = cell.querySelector<HTMLElement>(`[data-testid="${PREDICTION_LEGEND_TESTID}"]`);
  if (existing !== null) return existing;
  if (getComputedStyle(cell).position === 'static') cell.style.position = 'relative';
  const root = document.createElement('div');
  root.dataset.testid = PREDICTION_LEGEND_TESTID;
  root.className = 'dsh-invest-prediction-legend';
  cell.append(root);
  return root;
}

export function renderPredictionLegend(root: HTMLElement, model: PredictionLegendModel | undefined): void {
  if (model === undefined) {
    root.replaceChildren();
    root.style.display = 'none';
    return;
  }
  root.style.display = 'flex';
  const host = root.parentElement;
  const hostBox = host?.getBoundingClientRect();
  let top = 8;
  if (host !== null && host !== undefined && hostBox !== undefined) {
    for (const selector of ['.vela-widget-topbar', '.vela-statusline']) {
      const bar = host.querySelector(selector);
      if (!(bar instanceof HTMLElement)) continue;
      top = Math.max(top, bar.getBoundingClientRect().bottom - hostBox.top + 6);
    }
  }
  root.style.top = `${top}px`;
  root.replaceChildren();
  const head = document.createElement('div');
  head.className = 'dsh-invest-prediction-legend-head';
  const identity = document.createElement('span');
  identity.textContent = `${model.venue.toUpperCase()} · ${model.ticker}`;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'dsh-invest-prediction-legend-toggle';
  toggle.dataset.testid = 'prediction-legend-overlay';
  const enabled = isPredictionOverlayEnabled();
  toggle.setAttribute('aria-pressed', String(enabled));
  toggle.textContent = model.locale === 'zh' ? (enabled ? '叠加开' : '叠加关') : (enabled ? 'Overlay on' : 'Overlay off');
  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    setPredictionOverlayEnabled(!isPredictionOverlayEnabled());
    const next = isPredictionOverlayEnabled();
    toggle.setAttribute('aria-pressed', String(next));
    toggle.textContent = model.locale === 'zh' ? (next ? '叠加开' : '叠加关') : (next ? 'Overlay on' : 'Overlay off');
  });
  head.append(identity, toggle);
  const items = document.createElement('div');
  items.className = 'dsh-invest-prediction-legend-items';
  const readable: string[] = [];
  for (const outcome of model.outcomes) {
    const item = document.createElement('span');
    item.className = 'dsh-invest-prediction-legend-item';
    item.dataset.ticker = outcome.ticker;
    item.setAttribute('role', 'listitem');
    item.style.setProperty('--outcome-color', outcome.color);
    if (outcome.selected) item.setAttribute('aria-current', 'true');
    const dot = document.createElement('span');
    dot.className = 'dsh-invest-prediction-legend-dot';
    const label = document.createElement('span');
    label.textContent = outcome.label;
    label.style.overflow = 'hidden';
    label.style.textOverflow = 'ellipsis';
    label.style.whiteSpace = 'nowrap';
    label.style.maxWidth = '150px';
    const value = document.createElement('b');
    value.textContent = priceText(outcome.price);
    value.style.fontVariantNumeric = 'tabular-nums';
    item.append(dot, label, value);
    items.append(item);
    readable.push(`${outcome.label} ${priceText(outcome.price)}`);
  }
  root.append(head, items);
  root.title = model.question;
  root.setAttribute('role', 'list');
  root.setAttribute('aria-label', `${model.question}，${readable.join('，')}`);
}
