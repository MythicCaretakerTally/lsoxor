// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 七张东财卡片与六个详情的浏览器半行为。
 *
 * 断言的是**卡片 body 的契约**:五态各有可读文本、行点击进标的详情且不触发整卡
 * 打开、板块行没有行内动作(点哪里都进卡片详情)、涨停卡是「总数 + 5 行」而详情
 * 是完整列表、数据中心卡是静态入口且没有标的行。整卡打开由首页的 `CardFrame`
 * 实现,这里用一个同规则的极简外框复现它的冒泡判据(`[data-card-interactive]` /
 * 原生控件让路)。
 *
 * @module tests/client/cards
 */

import { act, createElement, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  NeedOptions,
  QuoteBatchState,
  UseDataJournal,
  UseDataNeed,
  UsePrice,
  UseQuoteBatch,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import type {
  HomeCardData,
  HomeCardDetailProps,
  HomeCardProps,
  HomeCardView,
} from 'dsh-invest-home/client/service';
import { apply } from '../../src/client/index.tsx';
import { DataCenterCard } from '../../src/client/cards/data-center.tsx';
import {
  LhbCard,
  LhbDetail,
  LockupCard,
  LockupDetail,
  StRiskCard,
  StRiskDetail,
} from '../../src/client/cards/name-lists.tsx';
import { SignalCard, SignalDetail } from '../../src/client/cards/signal-lists.tsx';
import { MaCard, MaDetail } from '../../src/client/cards/ma.tsx';
import { EASTMONEY_CSS } from '../../src/client/styles.ts';
import {
  DATA_CENTER_CARD,
  DATA_CENTER_PAGE_ID,
  type CalendarPayload,
  type CapitalFlowPayload,
  type HotSectorsPayload,
  type HotStocksPayload,
  type LimitUpPayload,
  type MaPayload,
} from '../../src/shared/datasets.ts';

type QuoteRows = Parameters<UseQuoteBatch>[0];

type QuoteCalls = Array<{
  readonly rows: QuoteRows;
  readonly options: NeedOptions | undefined;
}>;

function quoteHook(
  state: QuoteBatchState,
  calls: QuoteCalls,
): UseQuoteBatch {
  return ((rows: QuoteRows, options?: NeedOptions) => {
    calls.push({ rows, options });
    return state;
  }) as UseQuoteBatch;
}

const HOT_STOCKS_ID = 'eastmoney:hot-stocks';
const HOT_SECTORS_ID = 'eastmoney:hot-sectors';
const LIMIT_UP_ID = 'eastmoney:limit-up';
const CAPITAL_FLOW_ID = 'eastmoney:capital-flow';
const CALENDAR_ID = 'eastmoney:calendar';
const MA_ID = 'eastmoney:ma';
const ST_RISK_ID = 'eastmoney:st-risk';
const LOCKUP_ID = 'eastmoney:lockup';
const LHB_ID = 'eastmoney:lhb';
const MONITOR_ID = 'eastmoney:monitor';
const ANOMALY_ID = 'eastmoney:anomaly';
const IPO_ID = 'eastmoney:ipo-calendar';
const HOT_RANK_ID = 'eastmoney:hot-rank';

/* ── 渲染工具 ─────────────────────────────────────────────────────── */

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  act(() => {
    for (const { root } of mounted) root.unmount();
  });
  for (const { container } of mounted) container.remove();
  mounted.length = 0;
  vi.useRealTimers();
});

/** 把「今天」钉在北京时间 2026-11-28,日期类状态章才有确定答案。 */
function freezeAt(utc: string): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(utc));
}

/** 挂进 jsdom,返回容器。 */
function mount(element: ReactElement): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | undefined;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  mounted.push({ root: root as Root, container });
  return container;
}

/** 找一个纯文本节点(避免匹配到包含子元素的父节点)。 */
function byText(container: HTMLElement, text: string): HTMLElement {
  for (const element of container.querySelectorAll<HTMLElement>('*')) {
    if (element.children.length === 0 && element.textContent === text) return element;
  }
  throw new Error(`没有找到文本「${text}」:${container.textContent ?? ''}`);
}

/** 在 act 里点一下。 */
function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

/**
 * 首页 CardFrame 的交互让路判据。
 *
 * 值必须与 `packages/dsh-invest-home/src/client/discover/card-frame.tsx` 的
 * `INTERACTIVE_SELECTOR` 一致;本包只能 `import type` 首页,拿不到那个值,所以这里抄
 * 一份。首页改选择器时,这条用例与首页自己的 card-frame 用例会一起暴露分歧。
 */
const FRAME_INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [role="button"], [data-card-interactive]';

/**
 * 用同一条判据复现外框点击:原生控件与 `[data-card-interactive]` 让路,其余冒泡到
 * 外框 → 整卡打开。
 */
function FrameHarness(props: { readonly open: () => void; readonly children: ReactElement }): ReactElement {
  const onClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (target instanceof Element && target.closest(FRAME_INTERACTIVE_SELECTOR) !== null) return;
    props.open();
  };
  return createElement('div', { onClick, 'data-frame': 'true' }, props.children);
}

/* ── 替身 props ───────────────────────────────────────────────────── */

/** 一张卡片在布局里的视图。 */
function cardView(id: string): HomeCardView {
  return {
    id,
    local: id.split(':').at(-1) ?? id,
    variants: [],
    name: { zh: '卡片', en: 'Card' },
    description: { zh: '说明', en: 'Description' },
    defaultSpan: 1,
    dataset: { id },
    available: true,
    enabled: true,
    position: 0,
    span: 1,
  };
}

/** 卡片 props;只覆盖用例关心的字段。 */
const EMPTY_QUOTES: QuoteBatchState = {
  status: 'empty',
  byId: new Map(),
  missing: new Set<string>(),
  stale: false,
  retry: () => undefined,
  quoteOf: () => undefined,
};

/** 测试里的 quoteOf 只看 venue+ticker；组件不再自己拼键。 */
function quoteOfMap(map: ReadonlyMap<string, WatchlistQuote>) {
  return (target: { readonly venue?: string; readonly ticker: string }) =>
    map.get(`${target.venue ?? ''}:${target.ticker}`);
}

const DEFAULT_QUOTE_HOOK = quoteHook(EMPTY_QUOTES, []);
const EMPTY_NEED = { status: 'loading', retry: () => undefined };
const DEFAULT_DATA_NEED = (() => EMPTY_NEED) as unknown as UseDataNeed;
const DEFAULT_PRICE = (() => EMPTY_NEED) as unknown as UsePrice;
const DEFAULT_JOURNAL = (() => EMPTY_NEED) as unknown as UseDataJournal;

function props(overrides: Partial<HomeCardProps> = {}): HomeCardProps {
  return {
    useDataNeed: DEFAULT_DATA_NEED,
    usePrice: DEFAULT_PRICE,
    useQuoteBatch: DEFAULT_QUOTE_HOOK,
    useDataJournal: DEFAULT_JOURNAL,
    id: HOT_STOCKS_ID,
    locale: 'zh',
    active: true,
    card: cardView(HOT_STOCKS_ID),
    data: { status: 'loading' },
    open: vi.fn(),
    openInstrument: vi.fn(),
    openPage: vi.fn(),
    ...overrides,
  };
}

/** 详情 props。 */
function detailProps(overrides: Partial<HomeCardDetailProps> = {}): HomeCardDetailProps {
  return {
    card: cardView(HOT_STOCKS_ID),
    locale: 'zh',
    data: { status: 'loading' },
    close: vi.fn(),
    openInstrument: vi.fn(),
    openPage: vi.fn(),
    ...overrides,
  };
}

/** `ready` 数据视图。 */
function ready(value: unknown, stale = false): HomeCardData {
  return {
    status: 'ready',
    value,
    asOf: 1,
    ...(stale ? { stale: true as const } : {}),
  };
}

/* ── fixtures(与 Task 19 的载荷契约一致) ─────────────────────────── */

const HOT_STOCKS: HotStocksPayload = {
  rows: [
    { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 1.2, turnover: 1e9 },
    { ticker: '000001', name: '平安银行', price: 12.34, changePct: -0.5, turnover: 2.5e8 },
    ...Array.from({ length: 10 }, (_, index) => ({
      ticker: String(600000 + index).padStart(6, '0'),
      name: `样本股票${index + 3}`,
      price: 10 + index,
      changePct: index % 2 === 0 ? 0.8 : -1.1,
      turnover: 1e7 * (index + 1),
    })),
  ],
};

const HOT_SECTORS: HotSectorsPayload = {
  rows: [
    { code: 'BK0475', name: '银行', changePct: 2.4, leader: '招商银行', inflow: 1.2e9 },
    { code: 'BK0473', name: '证券', changePct: -0.8 },
    { code: 'BK0447', name: '半导体', changePct: 3.1, leader: '中芯国际', inflow: -2.5e8 },
    { code: 'BK0428', name: '光伏设备', changePct: 1.7, leader: '隆基绿能', inflow: 3.4e8 },
    { code: 'BK0727', name: '汽车整车', changePct: 0.9, leader: '比亚迪', inflow: 6.1e8 },
    { code: 'BK0478', name: '酿酒行业', changePct: -1.3, leader: '贵州茅台', inflow: -9.9e8 },
    { code: 'BK0465', name: '医药商业', changePct: 0.6, leader: '老百姓', inflow: 8.8e7 },
    { code: 'BK0459', name: '消费电子', changePct: -0.4, leader: '立讯精密', inflow: -1.6e8 },
  ],
};

const LIMIT_UP: LimitUpPayload = {
  count: 42,
  rows: [
    { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 10, streak: 3, time: '09:25:00', reason: '酿酒行业', industry: '酿酒行业' },
    { ticker: '000001', name: '平安银行', price: 12.34, changePct: 10.02 },
    { ticker: '600000', name: '浦发银行', price: 9.8, changePct: 10, streak: 2, time: '09:30:12', reason: '银行' },
    { ticker: '000002', name: '万科A', price: 7.7, changePct: 10, streak: 1, time: '09:31:00', reason: '房地产' },
    { ticker: '600036', name: '招商银行', price: 36.5, changePct: 10, streak: 4, time: '09:32:00', reason: '银行' },
    { ticker: '601318', name: '中国平安', price: 51.2, changePct: 10, streak: 1, time: '09:33:00', reason: '保险' },
    { ticker: '600030', name: '中信证券', price: 26.8, changePct: 10, streak: 5, time: '09:34:00', reason: '证券' },
  ],
};

const CAPITAL_FLOW: CapitalFlowPayload = {
  rows: [
    { ticker: '300750', name: '宁德时代', price: 210, changePct: 1.2, mainNet: 5e8, mainPct: 12.34 },
    { ticker: '002594', name: '比亚迪', price: 250, changePct: -1.6, mainNet: -3e8, mainPct: -8.76 },
    { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 0.8, mainNet: 2.4e8, mainPct: 6.2 },
    { ticker: '000001', name: '平安银行', price: 12.34, changePct: -0.5, mainNet: 8.8e7, mainPct: 3.1 },
    { ticker: '601318', name: '中国平安', price: 51.2, changePct: 0.3, mainNet: 6.1e7, mainPct: 2.4 },
    { ticker: '600036', name: '招商银行', price: 36.5, changePct: -0.2, mainNet: 4.2e6, mainPct: 0.9 },
    { ticker: '600030', name: '中信证券', price: 26.8, changePct: 2.1, mainNet: 3.3e8, mainPct: 9.8 },
    { ticker: '000002', name: '万科A', price: 7.7, changePct: -1.1, mainNet: -1.2e8, mainPct: -4.5 },
  ],
};

const CALENDAR: CalendarPayload = {
  rows: [
    {
      date: '2026-11-19', time: '09:30', event: '中国11月LPR报价', importance: 4, country: '中国',
      previous: '3.10%', forecast: '3.10%', actual: '3.10%',
      url: 'https://wallstreetcn.com/calendar/CN123456/overview',
      foresight: '前瞻:本周关注LPR与美联储表态',
    },
    { date: '2026-11-19', time: '21:30', event: '美国初请失业金人数', importance: 2, country: '美国', previous: '21.0万人', forecast: '21.5万人' },
    { date: '2026-11-20', event: '欧元区CPI同比', importance: 3, country: '欧元区', forecast: '2.1%' },
    { date: '2026-11-20', time: '22:45', event: '美国11月Markit制造业PMI', importance: 3, country: '美国', previous: '51.2', foresight: '前瞻:制造景气度' },
    { date: '2026-11-21', time: '02:00', event: '英国央行行长讲话', importance: 1, country: '英国' },
    { date: '2026-11-21', time: '07:30', event: '日本10月核心CPI', importance: 2, country: '日本', forecast: '2.8%', actual: '2.9%' },
    { date: '2026-11-22', time: '21:30', event: '加拿大9月零售销售', importance: 2, country: '加拿大', forecast: '0.4%' },
    { date: '2026-11-23', time: '21:30', event: '美国11月非农就业', importance: 4, country: '美国', forecast: '18.0万' },
  ],
};

const MA: MaPayload = {
  rows: [
    {
      date: '2026-11-19', code: '600095', listedName: '湘财股份', name: '上海大智慧股份有限公司',
      acquirer: '湘财股份有限公司', progress: '交易所中止审核', amount: 3.34e9,
    },
    { date: '2026-11-18', name: '某标的资产', progress: '签署协议' },
    { date: '2026-11-18', code: '000001', name: '香港某股权', acquirer: '买方甲', progress: '实施中' },
    { date: '2026-11-17', code: '600000', name: '标的乙', acquirer: '买方乙', progress: '实施中', amount: 5000 },
    { date: '2026-11-16', name: '标的丙', progress: '实施中' },
    { date: '2026-11-15', code: '600004', name: '标的丁', acquirer: '买方丁', progress: '达成意向', amount: 2.5e8 },
    { date: '2026-11-14', name: '标的戊', progress: '失败' },
    { date: '2026-11-13', name: '标的己', progress: '实施完成', amount: 1.2e7 },
  ],
};

/* ── 五态 ─────────────────────────────────────────────────────────── */

const CARD_CASES = [
  { name: '并购重组', id: MA_ID, Card: MaCard, loading: '加载中', empty: '暂无数据' },
] as const;

for (const item of CARD_CASES) {
  const Card = item.Card;
  describe(`${item.name}的五态`, () => {
    it('loading 有可读文本', () => {
      const container = mount(createElement(Card, props({ id: item.id, card: cardView(item.id), data: { status: 'loading' } })));
      expect(container.textContent).toContain(item.loading);
    });

    it('empty 有可读文本', () => {
      const container = mount(createElement(Card, props({ id: item.id, card: cardView(item.id), data: { status: 'empty' } })));
      expect(container.textContent).toContain(item.empty);
    });

    it('ready 但没有行时按 empty 画', () => {
      const emptyValue: unknown = { rows: [] };
      const container = mount(createElement(Card, props({ id: item.id, card: cardView(item.id), data: ready(emptyValue) })));
      expect(container.textContent).toContain(item.empty);
    });

    it('static 有可读文本', () => {
      const container = mount(createElement(Card, props({ id: item.id, card: cardView(item.id), data: { status: 'static' } })));
      expect(container.textContent).toContain(item.empty);
    });

    it('error 只答原因与重试,状态词留给外框状态章', () => {
      const retry = vi.fn();
      const container = mount(createElement(Card, props({
        id: item.id,
        card: cardView(item.id),
        data: { status: 'error', code: 'upstream-error', message: '上游不可用', retry },
      })));
      expect(container.textContent).toContain('上游不可用');
      expect(container.textContent).not.toContain('加载失败');
      click(byText(container, '重试'));
      expect(retry).toHaveBeenCalledTimes(1);
    });

    it('error 没有消息时退回状态词,不画空行', () => {
      const container = mount(createElement(Card, props({
        id: item.id,
        card: cardView(item.id),
        data: { status: 'error', code: 'upstream-error', message: '  ', retry: () => undefined },
      })));
      expect(container.textContent).toContain('加载失败');
    });
  });
}

/* ── 热门股票 ─────────────────────────────────────────────────────── */



/* ── 热门板块 ─────────────────────────────────────────────────────── */



/* ── 涨停聚焦 ─────────────────────────────────────────────────────── */



/* ── 主力资金 ─────────────────────────────────────────────────────── */



/* ── 财经日历 ─────────────────────────────────────────────────────── */



/* ── 并购重组 ─────────────────────────────────────────────────────── */

describe('并购重组卡', () => {
  it('6 行：日期、交易标的、买方、进展与金额', () => {
    const container = mount(createElement(MaCard, props({
      id: MA_ID,
      card: cardView(MA_ID),
      data: ready(MA),
    })));
    const rows = container.querySelectorAll('[data-ma-index]');
    expect(rows.length).toBe(6);
    const first = rows[0] as HTMLElement;
    // 列里画 MM-DD(全年份会把日期截断),完整日期留在 title 里。
    expect(first.textContent).toContain('11-19');
    expect(first.querySelector('.dsh-invest-eastmoney-ma-date')?.getAttribute('title')).toBe('2026-11-19');
    expect(first.textContent).toContain('上海大智慧股份有限公司');
    expect(first.textContent).toContain('湘财股份有限公司');
    expect(first.textContent).toContain('交易所中止审核');
    expect(first.textContent).toContain('33.40亿');
    // 缺买方/金额的行不编造「买方 —」或 0。
    const second = rows[1] as HTMLElement;
    expect(second.textContent).toContain('某标的资产');
    expect(second.textContent).toContain('签署协议');
    expect(second.textContent).not.toContain('买方');
    // 第 7 行留给详情。
    expect(container.textContent).not.toContain('标的戊');
  });

  it('金额已是人民币元：25900 万元那笔画 2.59亿 / 259.00M', () => {
    const payload = {
      rows: [{ date: '2026-11-18', name: '某证券股权', progress: '实施中', amount: 259_000_000 }],
    } satisfies MaPayload;
    const zh = mount(createElement(MaCard, props({
      id: MA_ID,
      card: cardView(MA_ID),
      data: ready(payload),
    })));
    expect(zh.textContent).toContain('2.59亿');
    const en = mount(createElement(MaCard, props({
      id: MA_ID,
      card: cardView(MA_ID),
      locale: 'en',
      data: ready(payload),
    })));
    expect(en.textContent).toContain('259.00M');
  });

  it('上市公司是行内按钮,点它进标的详情;点行仍落到整卡 open()', () => {
    const open = vi.fn();
    const openInstrument = vi.fn();
    const container = mount(createElement(FrameHarness, {
      open,
      children: createElement(MaCard, props({
        id: MA_ID,
        card: cardView(MA_ID),
        data: ready(MA),
        open,
        openInstrument,
      })),
    }));
    const listed = container.querySelector('[data-ma-listed="600095"]');
    expect(listed?.getAttribute('data-card-interactive')).toBe('true');
    expect(listed?.textContent).toContain('上市公司');
    expect(listed?.textContent).toContain('湘财股份');
    click(listed as Element);
    expect(openInstrument).toHaveBeenCalledWith({ venue: 'eastmoney.sh.stock', ticker: '600095' }, undefined, '湘财股份');
    expect(open).not.toHaveBeenCalled();

    // 没有上市公司代码的行不画这个按钮。
    expect(container.querySelector('[data-ma-index="1"] [data-ma-listed]')).toBeNull();

    // 行本身不是可交互控件:点行(日期格)仍冒泡到整卡。
    const row = container.querySelector('[data-ma-index="0"]');
    expect(row?.getAttribute('data-card-interactive')).toBeNull();
    click(row?.querySelector('.dsh-invest-eastmoney-ma-date') as Element);
    expect(open).toHaveBeenCalledTimes(1);
    expect(openInstrument).toHaveBeenCalledTimes(1);
  });

  it('英文界面用英文标签', () => {
    const container = mount(createElement(MaCard, props({
      id: MA_ID,
      card: cardView(MA_ID),
      locale: 'en',
      data: ready(MA),
    })));
    // 列表头 + 买方前缀都要翻；金额在英文里用 B/M/K。
    expect(container.textContent).toContain('Target');
    expect(container.textContent).toContain('Buyer');
    expect(container.textContent).toContain('Progress');
    expect(container.textContent).toContain('Amount');
    expect(container.textContent).toContain('3.34B');
    expect(container.textContent).not.toContain('买方 湘财股份有限公司');
    // 标的名是数据，不翻译。
    expect(container.textContent).toContain('上海大智慧股份有限公司');

    const detail = mount(createElement(MaDetail, detailProps({
      card: cardView(MA_ID),
      locale: 'en',
      data: ready(MA),
    })));
    // 详情把代码放进标的的元信息行,不再单占一列。
    expect(detail.textContent).toContain('600095');
    expect(detail.textContent).not.toContain('Stock code');
  });

  it('stale 时照画旧值,提示交给外框的状态章', () => {
    const container = mount(createElement(MaCard, props({
      id: MA_ID,
      card: cardView(MA_ID),
      data: ready(MA, true),
    })));
    expect(container.textContent).not.toContain('行情可能已过期');
    expect(container.textContent).toContain('上海大智慧股份有限公司');
  });
});

describe('并购重组详情', () => {
  it('画更大的事件表：fixture 的 8 行与代码/买方/金额列', () => {
    const container = mount(createElement(MaDetail, detailProps({
      card: cardView(MA_ID),
      data: ready(MA),
    })));
    const rows = container.querySelectorAll('[data-ma-index]');
    expect(rows.length).toBe(8);
    expect(container.textContent).toContain('交易标的');
    expect(container.textContent).toContain('买方');
    expect(container.textContent).toContain('进展');
    expect(container.textContent).toContain('金额');
    expect(container.textContent).toContain('标的戊');
    expect((rows[0] as HTMLElement).textContent).toContain('600095');
    expect(container.textContent).toContain('33.40亿');
  });

  it('详情最多画 20 行：与卡片订阅的 limit 一致，不假装“全部”', () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({
      date: '2026-11-19',
      name: `标的${index}`,
      progress: '实施中',
    }));
    const container = mount(createElement(MaDetail, detailProps({
      card: cardView(MA_ID),
      data: ready({ rows } satisfies MaPayload),
    })));
    expect(container.querySelectorAll('[data-ma-index]').length).toBe(20);
    expect(container.textContent).not.toContain('标的24');
  });

  it('没有标的行；错误的详情也有重试', () => {
    const open = vi.fn();
    const openInstrument = vi.fn();
    const ok = mount(createElement(FrameHarness, {
      open,
      children: createElement(MaDetail, detailProps({
        card: cardView(MA_ID),
        data: ready(MA),
        openInstrument,
      })),
    }));
    click(ok.querySelector('[data-ma-index="0"]') as Element);
    expect(open).toHaveBeenCalledTimes(1);
    expect(openInstrument).not.toHaveBeenCalled();

    const retry = vi.fn();
    const failed = mount(createElement(MaDetail, detailProps({
      card: cardView(MA_ID),
      data: { status: 'error', code: 'upstream-error', message: '上游不可用', retry },
    })));
    expect(failed.textContent).toContain('上游不可用');
    click(byText(failed, '重试'));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

/* ── 数据中心(静态入口) ───────────────────────────────────────────── */

describe('数据中心卡', () => {
  /** 静态卡片的 props:没有 dataset,数据视图恒为 `static`。 */
  function staticProps(overrides: Partial<HomeCardProps> = {}): HomeCardProps {
    return props({
      id: DATA_CENTER_CARD,
      card: cardView(DATA_CENTER_CARD),
      data: { status: 'static' },
      ...overrides,
    });
  }

  it('画 4 个入口,没有标的行', () => {
    const container = mount(createElement(DataCenterCard, staticProps()));
    expect(container.querySelectorAll('[data-data-center-entry]')).toHaveLength(4);
    for (const text of ['公告', '研报', '数据', '资讯']) {
      expect(byText(container, text)).toBeTruthy();
    }
    // 入口都去行情页,而行情页没有公告/研报分区 —— 底部必须说清它们实际在哪。
    expect(byText(container, '入口打开行情页；公告/研报在标的详情查看')).toBeTruthy();
    // 被截断的 hint 有完整 title(窄容器里 hint 会省略)。
    const hint = container.querySelector('[data-data-center-entry="announcements"] .dsh-invest-eastmoney-dc-hint');
    expect(hint?.getAttribute('title')).toBe('新股与公司公告');
    // 静态入口不订阅数据:不应出现任何五态文案,也不应有标的/榜单行。
    expect(container.textContent).not.toContain('加载中');
    expect(container.textContent).not.toContain('暂无数据');
    expect(container.querySelectorAll(
      '[data-stock-ticker], [data-sector-code], [data-limit-up-ticker], [data-capital-flow-ticker]',
    )).toHaveLength(0);
  });

  it('每个入口都调用 openPage(选定的页面),不走标的详情', () => {
    const open = vi.fn();
    const openInstrument = vi.fn();
    const openPage = vi.fn();
    const container = mount(createElement(FrameHarness, {
      open,
      children: createElement(DataCenterCard, staticProps({ open, openInstrument, openPage })),
    }));
    const entries = [...container.querySelectorAll('[data-data-center-entry]')];
    for (const entry of entries) {
      expect(entry.tagName).toBe('BUTTON');
      expect(entry.getAttribute('data-card-interactive')).toBe('true');
      click(entry);
    }
    expect(openPage).toHaveBeenCalledTimes(4);
    expect(openPage.mock.calls.every(([pageId]) => pageId === DATA_CENTER_PAGE_ID)).toBe(true);
    expect(openInstrument).not.toHaveBeenCalled();
    // 入口是显式可交互元素:自己的动作优先,整卡打开让路。
    expect(open).not.toHaveBeenCalled();

    // 非交互区域(说明行)冒泡到外框 → 整卡打开(即首页的 page target)。
    click(byText(container, '数据入口'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('英文界面用英文入口文案', () => {
    const container = mount(createElement(DataCenterCard, staticProps({ locale: 'en' })));
    for (const text of ['Announcements', 'Research', 'Data', 'News']) {
      expect(byText(container, text)).toBeTruthy();
    }
    expect(byText(container, 'Opens the market page; announcements/research live in instrument details'))
      .toBeTruthy();
    expect(container.textContent).not.toContain('公告');
  });
});

/* ── 样式 ─────────────────────────────────────────────────────────── */

describe('样式表', () => {
  const ST_RISK_FOR_STYLE = {
    count: 2,
    rows: [
      { ticker: '600001', name: '*ST沪市', market: 'sh', price: 3.21, changePct: 5 },
      { ticker: '920001', name: '*ST北交', market: 'bj', changePct: -1.2 },
    ],
  };
  const LOCKUP_FOR_STYLE = {
    from: '2026-11-28',
    to: '2027-02-26',
    count: 1,
    rows: [{ ticker: '301568', name: '思泰克', date: '2026-12-05', type: '首发原股东限售股份', shares: 63_375_450, ratioPct: 35.01 }],
  };
  const LHB_FOR_STYLE = {
    date: '2026-11-27',
    count: 1,
    rows: [{ ticker: '300502', name: '新易盛', reason: '日涨幅达到15%', netBuy: 627_800_000, changePct: 16.2 }],
  };
  const MONITOR_FOR_STYLE = {
    count: 1,
    rows: [{ ticker: '600001', name: '*ST沪市', market: 'sh', from: '2026-11-20', to: '2026-12-04' }],
  };
  const ANOMALY_FOR_STYLE = {
    date: '2026-11-27',
    count: 1,
    rows: [{ ticker: '603324', name: '盛剑科技', market: 'sh', changePct: 5.35, deviation: 97.46, days: 9, ruleText: '规则' }],
  };
  const IPO_FOR_STYLE = {
    from: '2026-11-20',
    count: 1,
    rows: [{ ticker: '301661', name: '猎奇智能', board: '深交所创业板', applyDate: '2026-11-26', issuePrice: 97.53, winRatePct: 0.0181 }],
  };

  it('卡片与详情渲染出的每个 eastmoney 类都在样式表里有定义', () => {
    const classNames = new Set<string>();
    const collect = (element: ReactElement): void => {
      const container = mount(element);
      for (const node of container.querySelectorAll<HTMLElement>('[class]')) {
        for (const name of node.classList) {
          if (name.startsWith('dsh-invest-eastmoney-')) classNames.add(name);
        }
      }
    };
    collect(createElement(MaCard, props({ data: ready(MA) })));
    collect(createElement(MaCard, props({ data: ready(MA, true) })));
    collect(createElement(MaCard, props({ data: { status: 'loading' } })));
    collect(createElement(MaCard, props({ data: { status: 'empty' } })));
    collect(createElement(MaCard, props({
      data: { status: 'error', code: 'upstream-error', message: '上游不可用', retry: () => {} },
    })));
    collect(createElement(MaDetail, detailProps({ data: ready(MA) })));
    collect(createElement(DataCenterCard, props({
      id: DATA_CENTER_CARD,
      card: cardView(DATA_CENTER_CARD),
      data: { status: 'static' },
    })));
    collect(createElement(StRiskCard, props({ id: ST_RISK_ID, card: cardView(ST_RISK_ID), data: ready(ST_RISK_FOR_STYLE) })));
    collect(createElement(LockupCard, props({ id: LOCKUP_ID, card: cardView(LOCKUP_ID), data: ready(LOCKUP_FOR_STYLE) })));
    collect(createElement(LhbCard, props({ id: LHB_ID, card: cardView(LHB_ID), data: ready(LHB_FOR_STYLE) })));
    collect(createElement(SignalCard, props({ id: MONITOR_ID, card: cardView(MONITOR_ID), data: ready(MONITOR_FOR_STYLE) })));
    collect(createElement(SignalCard, props({ id: ANOMALY_ID, card: cardView(ANOMALY_ID), data: ready(ANOMALY_FOR_STYLE) })));
    collect(createElement(SignalCard, props({ id: IPO_ID, card: cardView(IPO_ID), data: ready(IPO_FOR_STYLE) })));
    collect(createElement(StRiskDetail, detailProps({ data: ready(ST_RISK_FOR_STYLE) })));
    collect(createElement(LockupDetail, detailProps({ data: ready(LOCKUP_FOR_STYLE) })));
    collect(createElement(LhbDetail, detailProps({ data: ready(LHB_FOR_STYLE) })));
    collect(createElement(SignalDetail, detailProps({ card: cardView(MONITOR_ID), data: ready(MONITOR_FOR_STYLE) })));
    collect(createElement(SignalDetail, detailProps({ card: cardView(ANOMALY_ID), data: ready(ANOMALY_FOR_STYLE) })));
    collect(createElement(SignalDetail, detailProps({ card: cardView(IPO_ID), data: ready(IPO_FOR_STYLE) })));

    expect(classNames.size).toBeGreaterThan(10);
    const missing = [...classNames].filter((name) => !EASTMONEY_CSS.includes(`.${name}`));
    expect(missing).toEqual([]);
  });

  it('每个顶层选择器都在 dsh-invest 命名空间里', () => {
    // CSS 只有 @media / @container 两层嵌套块;按 `{` 切段,取每段里最后一个 `}`
    // 之后的部分就是该规则的选择器。@ 开头的 at-rule 自身跳过。
    // 先去掉 CSS 注释:注释里可能有 `{`/`}`,不属于选择器。
    const css = EASTMONEY_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = css.split('{')
      .slice(0, -1)
      .map((chunk) => chunk.slice(chunk.lastIndexOf('}') + 1).trim())
      .filter((selector) => selector !== '' && !selector.startsWith('@'));
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors) {
      for (const one of selector.split(',')) {
        expect(one.trim().startsWith('.dsh-invest-')).toBe(true);
      }
    }
  });
});

/* ── 注册面 ───────────────────────────────────────────────────────── */

describe('client 半注册', () => {
  it('八张卡与七个详情按 id 注册到首页席位', () => {
    const registered = new Map<string, string[]>();
    const slots = {
      inject(_name: string, fn: () => (() => void) | void): () => void {
        fn();
        return () => {};
      },
      register(spec: Record<string, unknown>, _component: unknown): () => void {
        const name = String(spec['name']);
        const id = String(spec['id']);
        const list = registered.get(name) ?? [];
        list.push(id);
        registered.set(name, list);
        return () => {};
      },
      entries(): unknown {
        return [];
      },
    };
    const ctx = {
      effect(fn: () => (() => void) | void): unknown {
        return fn();
      },
      slots,
    };

    apply(ctx);

    const full = (id: string) => `dsh-invest-provider-eastmoney:${id.split(':').at(-1)}`;
    expect(registered.get('dsh-invest-home.cards')).toEqual([
      full(MA_ID), full(DATA_CENTER_CARD),
      full(ST_RISK_ID), full(LOCKUP_ID), full(LHB_ID), full(MONITOR_ID),
      full(ANOMALY_ID), full(IPO_ID),
    ]);
    expect(registered.get('dsh-invest-home.card-details')).toEqual([
      full(MA_ID),
      full(ST_RISK_ID), full(LOCKUP_ID), full(LHB_ID), full(MONITOR_ID),
      full(ANOMALY_ID), full(IPO_ID),
    ]);
    // 同页第二次挂载不重复注册(席位账本跨挂载不去重)。
    apply(ctx);
    expect(registered.get('dsh-invest-home.cards')).toHaveLength(8);
    expect(registered.get('dsh-invest-home.card-details')).toHaveLength(7);
  });

  it('账本里已经坐着的 id 不再注册', () => {
    const registered = new Map<string, string[]>();
    const slots = {
      inject(_name: string, fn: () => (() => void) | void): () => void {
        fn();
        return () => {};
      },
      register(spec: Record<string, unknown>, _component: unknown): () => void {
        const name = String(spec['name']);
        const id = String(spec['id']);
        const list = registered.get(name) ?? [];
        list.push(id);
        registered.set(name, list);
        return () => {};
      },
      entries(name: string): unknown {
        if (name !== 'dsh-invest-home.cards') return [];
        return [{ options: { id: 'dsh-invest-provider-eastmoney:ma' } }];
      },
    };

    apply({ effect: (fn) => fn(), slots });

    const full = (id: string) => `dsh-invest-provider-eastmoney:${id.split(':').at(-1)}`;
    // 账本里已经坐着 ma：这一条不再注册，其余照常。
    expect(registered.get('dsh-invest-home.cards')).toEqual([
      full(DATA_CENTER_CARD),
      full(ST_RISK_ID), full(LOCKUP_ID), full(LHB_ID), full(MONITOR_ID),
      full(ANOMALY_ID), full(IPO_ID),
    ]);
    expect(registered.get('dsh-invest-home.card-details')).toHaveLength(7);
  });
});

/* ── 三张名单卡（风险警示 / 解禁日历 / 全市场龙虎榜） ───────────── */

describe('风险警示卡', () => {
  const ST_RISK = {
    count: 3,
    rows: [
      { ticker: '600001', name: '*ST沪市', market: 'sh', price: 3.21, changePct: 4.9 },
      { ticker: '920001', name: '*ST北交', market: 'bj', changePct: -1.2 },
    ],
  };

  it('画总数 + 5 行以内；缺价格时只给涨跌幅', () => {
    const container = mount(createElement(StRiskCard, props({
      id: ST_RISK_ID, card: cardView(ST_RISK_ID), data: ready(ST_RISK),
    })));
    expect(container.textContent).toContain('3 只');
    const rows = container.querySelectorAll('[data-ticker]');
    expect(rows).toHaveLength(2);
    expect((rows[0] as HTMLElement).textContent).toContain('*ST沪市');
    expect((rows[0] as HTMLElement).textContent).toContain('+4.90%');
    expect((rows[1] as HTMLElement).textContent).toContain('-1.20%');
  });

  it('点一行打开标的详情', () => {
    const openInstrument = vi.fn();
    const container = mount(createElement(StRiskCard, props({
      id: ST_RISK_ID, card: cardView(ST_RISK_ID), data: ready(ST_RISK), openInstrument,
    })));
    click(container.querySelectorAll('[data-ticker]')[0] as Element);
    expect(openInstrument).toHaveBeenCalledTimes(1);
    expect((openInstrument.mock.calls[0]?.[0] as { ticker: string }).ticker).toContain('600001');
  });

  it('顶到涨跌停时加状态章：主板 5%、创业板 20%、北交所 30%', () => {
    const container = mount(createElement(StRiskCard, props({
      id: ST_RISK_ID,
      card: cardView(ST_RISK_ID),
      data: ready({
        count: 4,
        rows: [
          { ticker: '600001', name: '*ST沪市', market: 'sh', price: 3.21, changePct: 5 },
          { ticker: '300001', name: '*ST创业', market: 'sz', price: 8.8, changePct: 20 },
          { ticker: '600002', name: '*ST跌停', market: 'sh', price: 2.11, changePct: -5 },
          { ticker: '600003', name: '*ST平常', market: 'sh', price: 4.44, changePct: 1.2 },
        ],
      }),
    })));
    const rows = [...container.querySelectorAll<HTMLElement>('[data-ticker]')];
    expect(rows[0]!.textContent).toContain('涨停');
    expect(rows[1]!.textContent).toContain('涨停');
    expect(rows[2]!.textContent).toContain('跌停');
    expect(rows[3]!.textContent).not.toContain('涨停');
    expect(rows[3]!.textContent).not.toContain('跌停');
  });

  it('坏载荷是空态，不编造行', () => {
    expect(mount(createElement(StRiskCard, props({
      id: ST_RISK_ID, card: cardView(ST_RISK_ID), data: ready({ rows: [{}] }),
    }))).textContent).toContain('暂无数据');
  });

  it('详情画表头与完整名单', () => {
    const container = mount(createElement(StRiskDetail, detailProps({ data: ready(ST_RISK) })));
    expect(container.textContent).toContain('涨跌幅');
    expect(container.querySelectorAll('[data-ticker]')).toHaveLength(2);
  });

  it('卡片与详情都不再重复过期提示', () => {
    const card = mount(createElement(StRiskCard, props({
      id: ST_RISK_ID, card: cardView(ST_RISK_ID), data: ready(ST_RISK, true),
    })));
    expect(card.textContent).not.toContain('行情可能已过期');
    const detail = mount(createElement(StRiskDetail, detailProps({ data: ready(ST_RISK, true) })));
    expect(detail.textContent).not.toContain('行情可能已过期');
  });
});

describe('解禁日历卡', () => {
  const LOCKUP = {
    from: '2026-11-28',
    to: '2027-02-26',
    count: 12,
    rows: [
      {
        ticker: '301568', name: '思泰克', date: '2026-12-05', type: '首发原股东限售股份',
        shares: 63_375_450, ratioPct: 35.01,
      },
      { ticker: '600268', name: '国电南自', date: '2026-12-10' },
    ],
  };

  it('画批次数、解禁日、股数与占比；缺字段用占位', () => {
    const container = mount(createElement(LockupCard, props({
      id: LOCKUP_ID, card: cardView(LOCKUP_ID), data: ready(LOCKUP),
    })));
    expect(container.textContent).toContain('12 批');
    const rows = container.querySelectorAll('[data-ticker]');
    expect((rows[0] as HTMLElement).textContent).toContain('12-05');
    expect((rows[0] as HTMLElement).textContent).toContain('万');
    expect((rows[0] as HTMLElement).textContent).toContain('35.01%');
    expect((rows[1] as HTMLElement).textContent).toContain('—');
  });

  it('7 天内的批次带倒计时章；更远的不占位', () => {
    freezeAt('2026-11-28T02:00:00Z');
    const container = mount(createElement(LockupCard, props({
      id: LOCKUP_ID,
      card: cardView(LOCKUP_ID),
      data: ready({
        from: '2026-11-28',
        to: '2027-02-26',
        count: 3,
        rows: [
          { ticker: '301568', name: '思泰克', date: '2026-11-28', shares: 10_000_000, ratioPct: 12.5 },
          { ticker: '600268', name: '国电南自', date: '2026-12-05', shares: 10_000_000, ratioPct: 1.2 },
          { ticker: '600269', name: '国电南瑞', date: '2026-12-20', shares: 10_000_000, ratioPct: 0.8 },
        ],
      }),
    })));
    const rows = [...container.querySelectorAll<HTMLElement>('[data-ticker]')];
    expect(rows[0]!.textContent).toContain('今日');
    expect(rows[1]!.textContent).toContain('7 天后');
    expect(rows[2]!.textContent).not.toContain('天后');
    expect(rows[0]!.querySelector('[data-tone="warn"]')).not.toBeNull();
  });

  it('详情画四列表头', () => {
    const container = mount(createElement(LockupDetail, detailProps({ data: ready(LOCKUP) })));
    for (const header of ['解禁日', '解禁股数', '占总股本']) {
      expect(container.textContent).toContain(header);
    }
  });

  it('卡片与详情都不再重复过期提示', () => {
    const card = mount(createElement(LockupCard, props({
      id: LOCKUP_ID, card: cardView(LOCKUP_ID), data: ready(LOCKUP, true),
    })));
    expect(card.textContent).not.toContain('行情可能已过期');
    const detail = mount(createElement(LockupDetail, detailProps({ data: ready(LOCKUP, true) })));
    expect(detail.textContent).not.toContain('行情可能已过期');
  });
});

describe('全市场龙虎榜卡', () => {
  const LHB = {
    date: '2026-11-27',
    count: 86,
    rows: [
      {
        ticker: '300502', name: '新易盛', reason: '日涨幅达到15%', netBuy: 627_800_000,
        buy: 9e8, sell: 2.72e8, close: 120.5, changePct: 16.2,
      },
      { ticker: '900901', name: '云赛B股', reason: '日跌幅达到7%', netBuy: -10_000_000 },
    ],
  };

  it('画交易日、条数、净买入与涨跌幅', () => {
    const container = mount(createElement(LhbCard, props({
      id: LHB_ID, card: cardView(LHB_ID), data: ready(LHB),
    })));
    expect(container.textContent).toContain('2026-11-27');
    expect(container.textContent).toContain('86 条');
    const rows = container.querySelectorAll('[data-ticker]');
    expect((rows[0] as HTMLElement).textContent).toContain('新易盛');
    expect((rows[0] as HTMLElement).textContent).toContain('6.28亿');
    expect((rows[0] as HTMLElement).textContent).toContain('+16.20%');
    expect((rows[1] as HTMLElement).textContent).toContain('-1000.00万');
  });

  it('详情画表头并保留全部行', () => {
    const container = mount(createElement(LhbDetail, detailProps({ data: ready(LHB) })));
    for (const header of ['净买入', '涨跌幅']) expect(container.textContent).toContain(header);
    expect(container.querySelectorAll('[data-ticker]')).toHaveLength(2);
  });

  it('卡片与详情都不再重复过期提示', () => {
    const card = mount(createElement(LhbCard, props({
      id: LHB_ID, card: cardView(LHB_ID), data: ready(LHB, true),
    })));
    expect(card.textContent).not.toContain('行情可能已过期');
    const detail = mount(createElement(LhbDetail, detailProps({ data: ready(LHB, true) })));
    expect(detail.textContent).not.toContain('行情可能已过期');
  });
});

/* ── 四张信号卡（重点监控 / 异动 / 新股 / 人气榜） ─────────────────── */

function cardOf(id: string, value: unknown, openInstrument = vi.fn()) {
  return mount(createElement(SignalCard, props({
    id, card: cardView(id), data: ready(value), openInstrument,
  })));
}

describe('重点监控卡', () => {
  const MONITOR = {
    count: 2,
    rows: [
      { ticker: '600001', name: '*ST沪市', market: 'sh', from: '2026-11-30', to: '2026-12-04' },
      { ticker: '920575', name: '*ST北交', market: 'bj', from: '2026-11-30', to: '2026-12-11' },
    ],
  };

  it('画条数与监控窗口', () => {
    const container = cardOf(MONITOR_ID, MONITOR);
    expect(container.textContent).toContain('2 条');
    expect(container.textContent).toContain('11-30~12-04');
    expect(container.querySelectorAll('[data-ticker]')).toHaveLength(2);
  });

  it('按生效窗口给状态章：未开始 / 最后一天 / 剩 N 天', () => {
    freezeAt('2026-11-28T02:00:00Z');
    const container = cardOf(MONITOR_ID, {
      count: 3,
      rows: [
        { ticker: '600001', name: '*ST未来', market: 'sh', from: '2026-11-30', to: '2026-12-04' },
        { ticker: '600002', name: '*ST今天结束', market: 'sh', from: '2026-11-20', to: '2026-11-28' },
        { ticker: '600003', name: '*ST剩三天', market: 'sh', from: '2026-11-20', to: '2026-12-01' },
        { ticker: '600004', name: '*ST长期', market: 'sh', from: '2026-11-01', to: '2027-01-20' },
      ],
    });
    const rows = [...container.querySelectorAll<HTMLElement>('[data-ticker]')];
    expect(rows[0]!.textContent).toContain('未开始');
    expect(rows[1]!.textContent).toContain('今日结束');
    expect(rows[2]!.textContent).toContain('剩 3 天');
    expect(rows[2]!.querySelector('[data-tone="warn"]')).not.toBeNull();
    // 一周以外的窗口不占状态章:那是「以后再说」,不是「现在要看」。
    expect(rows[3]!.textContent).not.toContain('剩');
    expect(rows[3]!.querySelector('[data-tone]')).toBeNull();
  });

  it('详情带表头', () => {
    const container = mount(createElement(SignalDetail, detailProps({
      card: cardView(MONITOR_ID), data: ready(MONITOR),
    })));
    expect(container.textContent).toContain('监控期');
  });

  it('卡片与详情都不再重复过期提示', () => {
    const card = mount(createElement(SignalCard, props({
      id: MONITOR_ID, card: cardView(MONITOR_ID), data: ready(MONITOR, true),
    })));
    expect(card.textContent).not.toContain('行情可能已过期');
    const detail = mount(createElement(SignalDetail, detailProps({
      card: cardView(MONITOR_ID), data: ready(MONITOR, true),
    })));
    expect(detail.textContent).not.toContain('行情可能已过期');
  });
});

describe('严重异动卡', () => {
  const ANOMALY = {
    date: '2026-11-27',
    count: 2,
    rows: [
      { ticker: '603324', name: '盛剑科技', market: 'sh', changePct: 5.35, deviation: 97.46, days: 9, ruleCode: 4 },
      { ticker: '600001', name: '主板次数类', market: 'sh', changePct: -1.2, deviation: 12.3, days: 10, ruleCode: 1, ruleText: '主板连续 10 个交易日内 4 次同向异常波动' },
    ],
  };

  it('统计日 + 累计偏离；规则文字进副标题', () => {
    const container = cardOf(ANOMALY_ID, ANOMALY);
    expect(container.textContent).toContain('2026-11-27');
    expect(container.textContent).toContain('9日+97.46%');
    expect(container.textContent).toContain('+5.35%');
    expect(container.textContent).toContain('4 次同向异常波动');
  });
});

describe('新股申购卡', () => {
  const IPO = {
    from: '2026-11-26',
    count: 2,
    rows: [
      { ticker: '301661', name: '猎奇智能', board: '深交所创业板', applyDate: '2026-11-26', issuePrice: 97.53, winRatePct: 0.0181 },
      { ticker: '920319', name: '天广实', board: '北交所', applyDate: '2026-12-02' },
    ],
  };

  it('申购日与发行价；定价前发行价是占位符', () => {
    const container = cardOf(IPO_ID, IPO);
    expect(container.textContent).toContain('11-26');
    expect(container.textContent).toContain('97.53');
    expect(container.textContent).toContain('中签率 0.0181%');
    expect(container.querySelectorAll('[data-ticker]')[1]?.textContent).toContain('—');
  });
});

describe('新股申购状态', () => {
  it('申购日决定状态章：已申购 / 今日申购 / 待申购', () => {
    freezeAt('2026-11-28T02:00:00Z');
    const container = cardOf(IPO_ID, {
      from: '2026-11-20',
      count: 3,
      rows: [
        { ticker: '301661', name: '猎奇智能', board: '深交所创业板', applyDate: '2026-11-26', issuePrice: 97.53, winRatePct: 0.0181 },
        { ticker: '301662', name: '今日申购', board: '深交所创业板', applyDate: '2026-11-28', issuePrice: 10.5 },
        { ticker: '920319', name: '天广实', board: '北交所', applyDate: '2026-12-02' },
      ],
    });
    const rows = [...container.querySelectorAll<HTMLElement>('[data-ticker]')];
    expect(rows[0]!.textContent).toContain('已申购');
    expect(rows[1]!.textContent).toContain('今日申购');
    expect(rows[2]!.textContent).toContain('待申购');
    expect(rows[1]!.querySelector('[data-tone="accent"]')).not.toBeNull();
    // 发行价与中签率都在;定价前发行价是占位符。
    expect(rows[0]!.textContent).toContain('97.53');
    expect(rows[0]!.textContent).toContain('中签率');
    expect(rows[2]!.textContent).toContain('—');
  });
});



it('没有 props.local 时用 card.local 分派，不看完整 id 的后缀', () => {
  const card = { ...cardView('x:monitor'), local: 'anomaly' };
  const container = mount(createElement(SignalCard, props({ id: 'x:monitor', card, local: undefined })));
  expect(container.querySelector('[data-eastmoney-card="anomaly"]')).not.toBeNull();
});
