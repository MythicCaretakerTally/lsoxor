// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import type { DetailFetchJson, DetailPorts } from 'dsh-invest';
import {
  eastmoneyQuoteReader,
  eastmoneyDetailProvider,
  parseEastmoneyNews,
} from '../src/host/detail.ts';

const NOW = Date.parse('2026-11-05T12:00:00+08:00');

function bodyOf(rows: unknown[], hitsTotal = rows.length) {
  return { result: { cmsArticleWebOld: rows }, hitsTotal };
}

function newsRow(index: number) {
  return {
    code: `n${index}`,
    title: `<em>标题</em>${index}`,
    content: `<p>摘要 ${index}</p>`,
    date: '2026-11-05 10:30:00',
    mediaName: '证券时报',
    url: `https://example.com/${index}`,
  };
}

function ports(fetchJson: DetailFetchJson): DetailPorts {
  return { fetchJson, now: () => NOW, warn: () => {} };
}

describe('eastmoney news provider', () => {
  test('解析标题/摘要/来源/时间/URL，pageSize+nextCursor', async () => {
    const mock = vi.fn(async () => ({ status: 200, body: bodyOf([newsRow(1), newsRow(2)], 5) }));
    const fetchJson = mock as unknown as DetailFetchJson;
    const result = await eastmoneyDetailProvider().news!(
      { venue: 'tencent', ticker: '600519', locale: 'zh', limit: 2 },
      ports(fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items).toHaveLength(2);
    expect(result.data.items[0]).toMatchObject({
      id: 'n1',
      title: '标题1',
      summary: '摘要 1',
      source: '证券时报',
      url: 'https://example.com/1',
      kind: 'news',
    });
    expect(result.data.nextCursor).toBe('2');
    expect(result.asOf).toBe(Date.parse('2026-11-05T10:30:00+08:00'));
    const [url] = mock.mock.calls[0] as unknown as [string];
    expect(decodeURIComponent(url)).toContain('"pageIndex":1');
    expect(decodeURIComponent(url)).toContain('"pageSize":2');
  });

  test('空列表是 ok:true 空 items，不是 error', async () => {
    const fetchJson = vi.fn(async () => ({ status: 200, body: bodyOf([], 0) })) as unknown as DetailFetchJson;
    const result = await eastmoneyDetailProvider().news!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items).toEqual([]);
    expect(result.data.nextCursor).toBeUndefined();
  });

  test('404 → not-covered；429 → rate-limited', async () => {
    const missing = vi.fn(async () => ({ status: 404, body: {} })) as unknown as DetailFetchJson;
    expect(await eastmoneyDetailProvider().news!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(missing),
    )).toMatchObject({ ok: false, code: 'not-covered' });

    const limited = vi.fn(async () => ({ status: 429, body: {} })) as unknown as DetailFetchJson;
    expect(await eastmoneyDetailProvider().news!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(limited),
    )).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });

  test('认沪深 A 股与场内 ETF，不认其它市场', () => {
    const provider = eastmoneyDetailProvider();
    expect(provider.accepts({ venue: 'tencent', ticker: '600519' })).toBe(true);
    expect(provider.accepts({ venue: 'eastmoney.sh.etf', ticker: '510300' })).toBe(true);
    expect(provider.accepts({ venue: 'sse', ticker: 'sh510050' })).toBe(true);
    expect(provider.accepts({ venue: 'szse', ticker: '159915' })).toBe(true);
    expect(provider.accepts({ venue: 'tencent', ticker: '700.HK' })).toBe(false);
    expect(provider.accepts({ venue: 'tencent', ticker: 'sh159915' })).toBe(false);
    expect(provider.accepts({ venue: 'binance', ticker: '510300' })).toBe(false);
  });

  test('连续两次请求都到达上游：没有隐藏队列/抖动等待', async () => {
    const fetchJson = vi.fn(async () => (
      { status: 200, body: bodyOf([newsRow(1)]) }
    )) as unknown as DetailFetchJson;
    const provider = eastmoneyDetailProvider();
    const first = await provider.news!({ venue: 'tencent', ticker: '600519', locale: 'zh' }, ports(fetchJson));
    const second = await provider.news!({ venue: 'tencent', ticker: '600519', locale: 'zh' }, ports(fetchJson));
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  test('429 不做 provider 侧冷却：下一次仍打上游', async () => {
    const limited = vi.fn(async () => ({ status: 429, body: {} })) as unknown as DetailFetchJson;
    const provider = eastmoneyDetailProvider();
    expect(await provider.news!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(limited),
    )).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
    expect(await provider.news!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(limited),
    )).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
    expect(limited).toHaveBeenCalledTimes(2);
  });
});

describe('parseEastmoneyNews', () => {
  test('坏行被跳过，URL 只留 http(s)', () => {
    const parsed = parseEastmoneyNews({
      result: { cmsArticleWebOld: [
        { title: '', url: 'https://x' },
        { title: 'ok', content: '', mediaName: '', date: 'bad', url: 'javascript:alert(1)' },
      ] },
      hitsTotal: 1,
    }, NOW);
    expect(parsed.feed.items).toHaveLength(1);
    expect(parsed.feed.items[0]?.url).toBeUndefined();
    expect(parsed.feed.items[0]?.source).toBe('东方财富');
  });
});

describe('eastmoney profile (F10)', () => {
  const survey = {
    jbzl: [{
      SECURITY_NAME_ABBR: '贵州茅台', SECURITY_CODE: '600519', ORG_NAME: '贵州茅台酒股份有限公司',
      TRADE_MARKET: '上海证券交易所', SECURITY_TYPE: '上交所主板A股', EM2016: '食品饮料-白酒',
      INDUSTRYCSRC1: '制造业-酒', REG_ADDRESS: '贵州', ADDRESS: '茅台镇', ORG_WEB: 'www.moutaichina.com',
      ORG_EMAIL: 'x@example.com', ORG_TEL: '0851', CHAIRMAN: '陈华', PRESIDENT: '王莉', SECRETARY: '余思明',
      LEGAL_PERSON: '陈华', EMP_NUM: 34992, REG_CAPITAL: 125008.1601, ORG_PROFILE: '公司简介', BUSINESS_SCOPE: '经营范围',
    }],
    fxxg: [{ FOUND_DATE: '1999-11-20', LISTING_DATE: '2001-08-27', ISSUE_PRICE: 31.39, TOTAL_ISSUE_NUM: 7150,
      AFTER_ISSUE_PE: 23.93, NET_RAISE_FUNDS: 1996000000, OPEN_PRICE: 34.51, CLOSE_PRICE: 35.55, HIGH_PRICE: 37.78,
      TURNOVERRATE: 56.74 }],
  };
  const operations = {
    ssbk: [{ BOARD_NAME: '食品饮料', BOARD_RANK: 1 }, { BOARD_NAME: '白酒', BOARD_RANK: 2 }],
    hxtc: [{ KEYWORD: '茅台酒', MAINPOINT_CONTENT: '主营茅台酒' }],
    zyzb: [{ REPORT_DATE_NAME: '2026三季报', TOTALOPERATEREVE: 133283652508, TOTALOPERATEREVETZ: 1.81,
      PARENTNETPROFIT: 64467425981, PARENTNETPROFITTZ: -0.24, KCFJCXSYJLR: 64324824599, EPSJB: 51.53,
      ROEJQ: 24.47, XSMLL: 89.58, XSJLL: 50.94, ZCFZL: 11.9, MGJYXJJE: 67.24 }],
    yctj_chart: [{ YEAR: 2026, EPS: 66.85, PE: 21.7, PARENT_NETPROFIT: 84000000000, PARENT_NETPROFIT_RATIO: 5.2 }],
    ybzy: [{ publish_time: '2026-11-04', source: '国信证券', em_rating_name: '增持', title: '三季报点评' }],
    zxgg: [{ notice_date: '2026-11-03', title: '第三季度报告' }],
    tszb: [{ INDICATOR_NAME: '53度飞天茅台价格', VALUE: 1822, UNIT: '元', SOURCE: '京东' }],
  };
  const shareholders = {
    gdrs: [{ HOLDER_TOTAL_NUM: 220000, AVG_FREE_SHARES: 5600 }],
    sjkzr: [{ HOLDER_NAME: '茅台集团' }],
    sdltgd: [{ HOLDER_RANK: 1, HOLDER_NAME: '茅台集团', HOLD_NUM: 700000000, FREE_HOLDNUM_RATIO: 55.6, HOLD_NUM_CHANGE: 0 }],
  };
  const business = {
    zygcfx: [{ REPORT_DATE: '2026-09-30', MAINOP_TYPE: '2', ITEM_NAME: '茅台酒', MAIN_BUSINESS_INCOME: 100000000000, MBI_RATIO: 0.85, GROSS_RPOFIT_RATIO: 0.94 }],
    jyps: [{ BUSINESS_REVIEW: '经营评述文本' }],
    zyfw: [{ BUSINESS_SCOPE: '经营范围文本' }],
  };
  const bonus = { fhyx: [{ NOTICE_DATE: '2026-06-20', IMPL_PLAN_PROFILE: '10派300元', ASSIGN_PROGRESS: '实施', EQUITY_RECORD_DATE: '2026-06-25', EX_DIVIDEND_DATE: '2026-06-26' }] };

  /** 数据中心 / 概念热度的四段（与 F10 走不同主机）。 */
  const datacenter = (data: readonly Record<string, unknown>[]) => ({
    success: true, code: 0, result: { count: data.length, data },
  });
  const surveyRows = [{
    NOTICE_DATE: '2026-11-02 00:00:00', RECEIVE_START_DATE: '2026-10-09 00:00:00', SUM: 11,
    RECEIVE_WAY_EXPLAIN: '特定对象调研', RECEPTIONIST: '董秘 蒋焰',
  }];
  const insiderRows = [{
    NOTICE_DATE: '2025-12-30 00:00:00', HOLDER_NAME: '茅台集团', DIRECTION: '增持',
    CHANGE_NUM_SYMBOL: 127.4234, TRADE_AVERAGE_PRICE: 1443.1361,
  }];
  const buybackRows = [{
    REPURPROGRESS: '004', REPURAMOUNTLOWER: 100000000, REPURAMOUNTLIMIT: 200000000,
    REPURPRICECAP: 9.9, REPURAMOUNT: 50000000, UPDATEDATE: '2026-11-28 00:00:00',
  }];
  const conceptRows = [{ conceptName: '白酒', hitCount: 6867 }, { conceptName: '茅指数', hitCount: 116 }];
  const seatBuyRows = [
    { TRADE_DATE: '2026-11-27 00:00:00', OPERATEDEPT_NAME: '中信证券北京总部', OPERATEDEPT_CODE: '10361413', BUY: 266827239.7, SELL: 3984965, NET: 262842274.7 },
    { TRADE_DATE: '2026-11-27 00:00:00', OPERATEDEPT_NAME: '机构专用', OPERATEDEPT_CODE: '0', BUY: 308320928.71, SELL: 349060687.52, NET: -40739758.81 },
  ];
  const pledgeRows = [{
    TRADE_DATE: '2026-11-27 00:00:00', PLEDGE_RATIO: 0.15, REPURCHASE_BALANCE: 191.96,
    PLEDGE_MARKET_CAP: 282634.2256, PLEDGE_DEAL_NUM: 24,
  }];
  const seatSellRows = [
    { TRADE_DATE: '2026-11-27 00:00:00', OPERATEDEPT_NAME: '华泰证券天津', OPERATEDEPT_CODE: '10147201', BUY: 1458323.2, SELL: 199561315.54, NET: -198102992.34 },
  ];

  function profileFetch(failPath?: string) {
    return vi.fn(async (url: string) => {
      if (failPath !== undefined && url.includes(failPath)) return { status: 500, body: {} };
      if (url.includes('CompanySurvey')) return { status: 200, body: survey };
      if (url.includes('OperationsRequired')) return { status: 200, body: operations };
      if (url.includes('ShareholderResearch')) return { status: 200, body: shareholders };
      if (url.includes('BusinessAnalysis')) return { status: 200, body: business };
      if (url.includes('BonusFinancing')) return { status: 200, body: bonus };
      if (url.includes('RPT_ORG_SURVEYNEW')) return { status: 200, body: datacenter(surveyRows) };
      if (url.includes('RPT_SHARE_HOLDER_INCREASE')) return { status: 200, body: datacenter(insiderRows) };
      if (url.includes('RPTA_WEB_GETHGLIST_NEW')) return { status: 200, body: datacenter(buybackRows) };
      if (url.includes('getHotStockRankList')) return { status: 200, body: { data: conceptRows } };
      if (url.includes('RPT_BILLBOARD_DAILYDETAILSBUY')) return { status: 200, body: datacenter(seatBuyRows) };
      if (url.includes('RPT_BILLBOARD_DAILYDETAILSSELL')) return { status: 200, body: datacenter(seatSellRows) };
      if (url.includes('RPT_CSDC_LIST')) return { status: 200, body: datacenter(pledgeRows) };
      return { status: 404, body: {} };
    });
  }

  test('15 段：概况/发行/板块/题材/财务/预测/观点/股东/分红/主营/评述/公告/简介/范围/特色', async () => {
    const mock = profileFetch();
    const result = await eastmoneyDetailProvider().profile!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      { ...ports(mock as unknown as DetailFetchJson) },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.title).toBe('贵州茅台');
    expect(result.data.sections.length).toBe(21);
    const ids = result.data.sections.map((one) => one.id);
    expect(ids).toEqual(expect.arrayContaining(['overview', 'ipo', 'sectors', 'themes', 'financials', 'forecast', 'opinions', 'shareholders', 'dividends', 'business', 'review', 'notices', 'profile', 'scope', 'features', 'survey', 'insider-trades', 'buyback', 'hot-concepts', 'lhb-seats', 'pledge']));
    const financials = result.data.sections.find((one) => one.id === 'financials');
    expect(financials?.kind).toBe('table');
    expect(result.data.sections.find((one) => one.id === 'overview')?.kind).toBe('facts');
    const overview = result.data.sections.find((one) => one.id === 'overview');
    expect(overview?.kind === 'facts' ? overview.facts.find((one) => one.label === '注册资本')?.value : undefined).toBe('12.50亿');
    const main = result.data.sections.find((one) => one.id === 'business');
    expect(main?.kind).toBe('table');
    expect(main?.kind === 'table' ? main.rows[0] : undefined).toEqual(['产品', '茅台酒', '1000.00亿', '85.00%', '94.00%']);
    expect(result.data.warnings).toBeUndefined();
    const surveySection = result.data.sections.find((one) => one.id === 'survey');
    expect(surveySection?.kind === 'table' ? surveySection.rows[0] : undefined)
      .toEqual(['2026-11-02', '2026-10-09', '11', '特定对象调研', '董秘 蒋焰']);
    const insider = result.data.sections.find((one) => one.id === 'insider-trades');
    expect(insider?.kind === 'table' ? insider.rows[0] : undefined)
      .toEqual(['2025-12-30', '茅台集团', '增持', '127.4234', '1443.14元']);
    const buybackSection = result.data.sections.find((one) => one.id === 'buyback');
    expect(buybackSection?.kind === 'table' ? buybackSection.rows[0] : undefined)
      .toEqual(['实施中', '1.00亿~2.00亿', '9.90元', '5000.00万', '2026-11-28']);
    const concepts = result.data.sections.find((one) => one.id === 'hot-concepts');
    expect(concepts?.kind === 'facts' ? concepts.facts[0] : undefined)
      .toEqual({ label: '白酒', value: '6867' });
    const seats = result.data.sections.find((one) => one.id === 'lhb-seats');
    expect(seats?.kind).toBe('table');
    if (seats?.kind === 'table') {
      expect(seats.rows[0]).toEqual(['买入', '中信证券北京总部', '2.67亿', '398.50万', '2.63亿']);
      expect(seats.rows.at(-1)?.[0]).toBe('卖出');
      expect(seats.note).toBe('机构专用净额：-4073.98万');
    }
    const pledgeSection = result.data.sections.find((one) => one.id === 'pledge');
    expect(pledgeSection?.kind === 'table' ? pledgeSection.rows[0] : undefined)
      .toEqual(['2026-11-27', '0.15%', '191.96万', '28.26亿', '24']);
  });

  test('可选段失败 → ok + warnings；公司概况失败 → error', async () => {
    const optional = await eastmoneyDetailProvider().profile!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(profileFetch('OperationsRequired') as unknown as DetailFetchJson),
    );
    expect(optional.ok).toBe(true);
    if (optional.ok) {
      expect(optional.data.warnings?.length).toBeGreaterThan(0);
      expect(optional.data.sections.some((one) => one.id === 'overview')).toBe(true);
    }

    const required = await eastmoneyDetailProvider().profile!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(profileFetch('CompanySurvey') as unknown as DetailFetchJson),
    );
    expect(required).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
  });

  test('200 但没有 jbzl → upstream-error，不把空 F10 当 ready', async () => {
    const fetchJson = vi.fn(async () => ({ status: 200, body: {} })) as unknown as DetailFetchJson;
    const result = await eastmoneyDetailProvider().profile!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
  });
});

describe('eastmoney ETF（场内基金）', () => {
  const DETAIL = {
    Datas: {
      FCODE: '510300',
      SHORTNAME: '沪深300ETF华泰柏瑞',
      FULLNAME: '华泰柏瑞沪深300交易型开放式指数证券投资基金',
      FTYPE: '指数型-股票',
      ESTABDATE: '2012-05-04',
      ENDNAV: '106879396730.03',
      FEGMRQ: '2026-09-30',
      JJGS: '华泰柏瑞基金',
      TGYH: '工商银行',
      JJJL: '柳军',
      BENCH: '沪深300指数',
      INDEXCODE: '000300',
      INDEXNAME: '沪深300指数',
      MGREXP: '0.15%',
      TRUSTEXP: '0.05%',
      SALESEXP: '',
    },
    ErrCode: 0,
    TotalCount: 1,
  };
  const BASE = {
    Datas: {
      FCODE: '510300',
      SHORTNAME: '沪深300ETF华泰柏瑞',
      FEGM: '24119587690',
      ENDNAV: '106879396730.03',
      DWJZ: '4.1909',
      FSRQ: '2026-11-05',
    },
    ErrCode: 0,
  };
  const QUOTE_TIME = Math.floor((NOW - 60_000) / 1000);

  function quoteBody(overrides: Record<string, unknown> = {}) {
    return {
      rc: 0,
      data: {
        f43: 4.195,
        f44: 4.216,
        f45: 4.145,
        f46: 4.149,
        f47: 17_982_072,
        f48: 7_523_081_499,
        f51: 4.593,
        f52: 3.758,
        f57: '510300',
        f58: '沪深300ETF华泰柏瑞',
        f59: 3,
        f60: 4.175,
        f86: QUOTE_TIME,
        f168: 3.87,
        f169: 0.02,
        f170: 0.48,
        f26: 20_120_528,
        // 买五 → 买一：f11/f12 买五，f19/f20 买一。
        f11: 4.190, f12: 20_054,
        f13: 4.191, f14: 3_980,
        f15: 4.192, f16: 1_658,
        f17: 4.193, f18: 1_221,
        f19: 4.194, f20: 597,
        // 卖五 → 卖一：f31/f32 卖五，f39/f40 卖一。
        f31: 4.200, f32: 5_469,
        f33: 4.199, f34: 4_150,
        f35: 4.198, f36: 1_186,
        f37: 4.197, f38: 5_896,
        f39: 4.196, f40: 799,
        ...overrides,
      },
    };
  }

  interface EtfFetchOptions {
    readonly detailStatus?: number;
    readonly baseStatus?: number;
    readonly quoteStatus?: number;
    readonly detail?: unknown;
    readonly quote?: unknown;
  }

  function etfFetch(options: EtfFetchOptions = {}) {
    return vi.fn(async (url: string) => {
      if (url.includes('FundDetailInformation')) {
        return { status: options.detailStatus ?? 200, body: options.detail ?? DETAIL };
      }
      if (url.includes('FundBaseTypeInformation')) {
        return { status: options.baseStatus ?? 200, body: BASE };
      }
      if (url.includes('/api/qt/stock/get')) {
        return { status: options.quoteStatus ?? 200, body: options.quote ?? quoteBody() };
      }
      return { status: 404, body: {} };
    });
  }

  test('ETF profile 是基金资料（全称/跟踪指数/费率/规模/上市日/折溢价），不是公司 F10', async () => {
    const result = await eastmoneyDetailProvider().profile!(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(etfFetch() as unknown as DetailFetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.title).toBe('沪深300ETF华泰柏瑞');
    expect(result.data.subtitle).toContain('510300');
    expect(result.data.subtitle).toContain('指数型-股票');
    expect(result.data.sections.map((one) => one.id)).toEqual([
      'fund-overview',
      'fund-fees',
      'fund-size',
      'fund-premium',
    ]);
    const overview = result.data.sections.find((one) => one.id === 'fund-overview');
    expect(overview?.kind).toBe('facts');
    const facts = overview?.kind === 'facts' ? overview.facts : [];
    const fact = (label: string) => facts.find((one) => one.label === label)?.value;
    expect(fact('基金全称')).toBe('华泰柏瑞沪深300交易型开放式指数证券投资基金');
    expect(fact('跟踪指数')).toBe('沪深300指数');
    expect(fact('上市日期')).toBe('2012-05-28');
    expect(fact('成立日期')).toBe('2012-05-04');
    expect(fact('基金管理人')).toBe('华泰柏瑞基金');
    // 不是公司 F10：公司字段一个都不该出现。
    expect(fact('公司全称')).toBeUndefined();
    expect(fact('董事长')).toBeUndefined();

    const fees = result.data.sections.find((one) => one.id === 'fund-fees');
    const feeFacts = fees?.kind === 'facts' ? fees.facts : [];
    expect(feeFacts).toEqual(expect.arrayContaining([
      { label: '管理费率', value: '0.15%' },
      { label: '托管费率', value: '0.05%' },
    ]));

    const size = result.data.sections.find((one) => one.id === 'fund-size');
    const sizeFacts = size?.kind === 'facts' ? size.facts : [];
    expect(sizeFacts).toEqual(expect.arrayContaining([
      { label: '净资产规模', value: '1068.79亿' },
      { label: '份额规模', value: '241.20亿份' },
    ]));

    const premium = result.data.sections.find((one) => one.id === 'fund-premium');
    const premiumFacts = premium?.kind === 'facts' ? premium.facts : [];
    expect(premiumFacts).toEqual(expect.arrayContaining([
      { label: '最新价', value: '4.195' },
      { label: '最新净值', value: '4.1909' },
      { label: '折溢价（按最新净值）', value: '+0.10%' },
    ]));
    expect(result.data.warnings).toBeUndefined();
  });

  test('基金概况读不到 → upstream-error；净值/行情失败只进 warnings', async () => {
    const required = await eastmoneyDetailProvider().profile!(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(etfFetch({ detailStatus: 500 }) as unknown as DetailFetchJson),
    );
    expect(required).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });

    const optional = await eastmoneyDetailProvider().profile!(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(etfFetch({ baseStatus: 500, quoteStatus: 500 }) as unknown as DetailFetchJson),
    );
    expect(optional.ok).toBe(true);
    if (!optional.ok) return;
    expect(optional.data.warnings?.length).toBeGreaterThan(0);
    expect(optional.data.sections.some((one) => one.id === 'fund-overview')).toBe(true);
    expect(optional.data.sections.some((one) => one.id === 'fund-premium')).toBe(false);
    const overview = optional.data.sections.find((one) => one.id === 'fund-overview');
    const facts = overview?.kind === 'facts' ? overview.facts : [];
    expect(facts.some((one) => one.label === '上市日期')).toBe(false);
  });

  test('ETF depth：五档按买一→买五/卖一→卖五，份为单位，上海时钟', async () => {
    const result = await eastmoneyQuoteReader().depth!(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(etfFetch() as unknown as DetailFetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      name: '沪深300ETF华泰柏瑞',
      last: 4.195,
      prevClose: 4.175,
      open: 4.149,
      high: 4.216,
      low: 4.145,
      turnoverRate: 3.87,
      limitUp: 4.593,
      limitDown: 3.758,
      currency: 'CNY',
      timezone: 'Asia/Shanghai',
      volume: 17_982_072 * 100,
      turnover: 7_523_081_499,
    });
    expect(result.asOf).toBe(QUOTE_TIME * 1_000);
    expect(result.data.bids).toEqual([
      { price: 4.194, volume: 59_700 },
      { price: 4.193, volume: 122_100 },
      { price: 4.192, volume: 165_800 },
      { price: 4.191, volume: 398_000 },
      { price: 4.190, volume: 2_005_400 },
    ]);
    expect(result.data.asks).toEqual([
      { price: 4.196, volume: 79_900 },
      { price: 4.197, volume: 589_600 },
      { price: 4.198, volume: 118_600 },
      { price: 4.199, volume: 415_000 },
      { price: 4.200, volume: 546_900 },
    ]);
    expect(result.stale).toBeUndefined();
  });

  test('ETF depth 缺档不补 0；空 data 是 not-covered；429 是 rate-limited', async () => {
    const sparse = await eastmoneyQuoteReader().depth!(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(etfFetch({
        quote: quoteBody({
          f11: '-', f12: '-', f13: '-', f14: '-', f15: '-', f16: '-', f17: '-', f18: '-',
          f31: '-', f32: '-', f33: '-', f34: '-', f35: '-', f36: '-', f37: '-', f38: '-',
        }),
      }) as unknown as DetailFetchJson),
    );
    expect(sparse.ok).toBe(true);
    if (sparse.ok) {
      expect(sparse.data.bids).toEqual([{ price: 4.194, volume: 59_700 }]);
      expect(sparse.data.asks).toEqual([{ price: 4.196, volume: 79_900 }]);
      expect(sparse.data.bids.every((one) => one.volume > 0)).toBe(true);
    }

    const empty = await eastmoneyQuoteReader().depth!(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(etfFetch({ quote: { rc: 0, data: null } }) as unknown as DetailFetchJson),
    );
    expect(empty).toMatchObject({ ok: false, code: 'not-covered' });

    const limited = await eastmoneyQuoteReader().depth!(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(etfFetch({ quoteStatus: 429 }) as unknown as DetailFetchJson),
    );
    expect(limited).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });

  test('A 股盘口不由本 provider 提供（行为不变）', async () => {
    const result = await eastmoneyQuoteReader().depth!(
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      ports(vi.fn() as unknown as DetailFetchJson),
    );
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
  });
});

describe('eastmoney ticker（ticker 通道）', () => {
  const QUOTE_TIME = 1_795_680_717;
  const quoteBody = {
    rc: 0,
    data: {
      f43: 1469,
      f44: 1473,
      f45: 1456,
      f46: 1470,
      f47: 32408,
      f48: 4_747_727_455,
      f58: '贵州茅台',
      f59: 2,
      f60: 1474.84,
      f86: QUOTE_TIME,
      f169: -5.84,
      f170: -0.4,
      f19: 1468.99,
      f39: 1469.01,
    },
  };

  test('个股报价：价/昨收/开高低/涨跌幅/量额，量按手折股', async () => {
    const mock = vi.fn(async () => ({ status: 200, body: quoteBody }));
    const result = await eastmoneyQuoteReader().ticker(
      { venue: 'eastmoney.sh.stock', ticker: '600519', locale: 'zh' },
      ports(mock as unknown as DetailFetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      last: 1469,
      bid: 1468.99,
      ask: 1469.01,
      open: 1470,
      high: 1473,
      low: 1456,
      prevClose: 1474.84,
      changePct: -0.4,
      baseVolume: 3_240_800,
      quoteVolume: 4_747_727_455,
      timestamp: QUOTE_TIME * 1_000,
    });
    // 不带 fltt=2&invt=2 时上游把价格给成整数；URL 上钉住这两个参数。
    const [url] = mock.mock.calls[0] as unknown as [string];
    expect(url).toContain('secid=1.600519');
    expect(url).toContain('fltt=2');
    expect(url).toContain('invt=2');
  });

  test('ETF 也走同一份报价；空 data 是 not-covered；429 是 rate-limited', async () => {
    const etf = await eastmoneyQuoteReader().ticker(
      { venue: 'eastmoney.sh.etf', ticker: '510300', locale: 'zh' },
      ports(vi.fn(async () => ({ status: 200, body: { ...quoteBody, data: { ...quoteBody.data, f43: 4.195 } } })) as unknown as DetailFetchJson),
    );
    expect(etf.ok).toBe(true);
    if (etf.ok) expect(etf.data.last).toBe(4.195);

    const empty = await eastmoneyQuoteReader().ticker(
      { venue: 'eastmoney.sh.stock', ticker: '600519', locale: 'zh' },
      ports(vi.fn(async () => ({ status: 200, body: { rc: 0, data: null } })) as unknown as DetailFetchJson),
    );
    expect(empty).toMatchObject({ ok: false, code: 'not-covered' });

    const limited = await eastmoneyQuoteReader().ticker(
      { venue: 'eastmoney.sh.stock', ticker: '600519', locale: 'zh' },
      ports(vi.fn(async () => ({ status: 429, body: {} })) as unknown as DetailFetchJson),
    );
    expect(limited).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });

  test('不认的 venue/代码不认领', () => {
    const reader = eastmoneyQuoteReader();
    expect(reader.accepts({ venue: 'eastmoney.sh.stock', ticker: '600519' })).toBe(true);
    expect(reader.accepts({ venue: 'eastmoney.sh.etf', ticker: '510300' })).toBe(true);
    expect(reader.accepts({ venue: 'eastmoney.sh.etf', ticker: '600519' })).toBe(false);
    expect(reader.accepts({ venue: 'tencent', ticker: '600519' })).toBe(false);
  });
});
