// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 预测市场的左上角 symbol 槽。
 *
 * Vela 只往这里写 ticker；原型要求「事件问题在上、当前 outcome 在下」，
 * 且不把 1h / 67.8% 这类随时间变的读数塞进标的按钮。顶栏与窄屏底栏两个节点
 * 都改，Vela 自己重置后由观察者补回来。
 *
 * @module dsh-invest/client/chart/prediction-symbol
 */

const TARGETS = '.vela-widget-symbol, .vela-mb-symbol';

export interface PredictionSymbolModel {
  readonly question: string;
  readonly outcome: string;
  readonly color: string;
}

const observers = new Map<Element, { observer: MutationObserver; model: PredictionSymbolModel }>();

function paint(node: Element, model: PredictionSymbolModel): void {
  const existing = node.querySelector<HTMLElement>('.dsh-invest-prediction-symbol');
  if (existing !== null && existing.dataset.outcome === model.outcome && existing.dataset.question === model.question) {
    return;
  }
  const detail = document.createElement('span');
  detail.className = 'dsh-invest-prediction-symbol';
  detail.dataset.question = model.question;
  detail.dataset.outcome = model.outcome;
  detail.style.setProperty('--outcome-color', model.color);
  const question = document.createElement('span');
  question.className = 'dsh-invest-prediction-symbol-question';
  question.textContent = model.question;
  const outcome = document.createElement('span');
  outcome.className = 'dsh-invest-prediction-symbol-outcome';
  const dot = document.createElement('span');
  dot.className = 'dsh-invest-prediction-symbol-dot';
  const label = document.createElement('span');
  label.textContent = model.outcome;
  outcome.append(dot, label);
  detail.append(question, outcome);
  node.replaceChildren(detail);
  node.setAttribute('title', `${model.question} · ${model.outcome}`);
}

/**
 * 把事件问题与当前 outcome 写进顶栏/底栏的 symbol 槽。
 * @param root - 图表容器。
 * @param model - 问题、outcome 与颜色。
 */
export function renderPredictionSymbol(root: HTMLElement | undefined, model: PredictionSymbolModel): void {
  if (root === undefined) return;
  for (const node of root.querySelectorAll(TARGETS)) {
    paint(node, model);
    const observed = observers.get(node);
    if (observed !== undefined) {
      observed.model = model;
      continue;
    }
    const observer = new MutationObserver(() => {
      const current = observers.get(node);
      if (current !== undefined) paint(node, current.model);
    });
    observer.observe(node, { childList: true, subtree: true, characterData: true });
    observers.set(node, { observer, model });
  }
}

/** 离开预测市场时撤掉观察者；symbol 文字交给 symbolLabels 重新贴。 */
export function clearPredictionSymbol(root: HTMLElement | undefined): void {
  if (root === undefined) return;
  for (const [node, observed] of observers) {
    if (!root.contains(node)) {
      observed.observer.disconnect();
      observers.delete(node);
    }
  }
  for (const node of root.querySelectorAll(TARGETS)) {
    const observed = observers.get(node);
    if (observed !== undefined) {
      observed.observer.disconnect();
      observers.delete(node);
    }
    node.querySelector('.dsh-invest-prediction-symbol')?.remove();
  }
}
