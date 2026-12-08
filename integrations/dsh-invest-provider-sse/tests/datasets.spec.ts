// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 上交所两个 dataset：ETF 份额解析、e 互动 HTML/时间解析、错误码。全部走 fixture。 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  interactionUrl,
  latestTradingDay,
  normalizeFeedTime,
  parseEtfShares,
  parseInteractionPage,
  sharesUrl,
  sseDatasets,
  shanghaiToday,
} from '../src/host/datasets.ts';

const NOW = Date.parse('2026-12-05T10:00:00+08:00');

/** 一份正常的份额响应。 */
const SHARES_BODY = {
  pageHelp: {
    total: 2,
    data: [
      { STAT_DATE: '2026-12-04', ETF_TYPE: '单市', SEC_CODE: '510010', NUM: '1', SEC_NAME: '治理ETF', TOT_VOL: '12652.44' },
      { STAT_DATE: '2026-12-04', ETF_TYPE: '跨境', SEC_CODE: '513050', NUM: '2', SEC_NAME: '中概互联网ETF', TOT_VOL: '3484.8' },
    ],
  },
};

/** 一条问答：问题块 + 回复块。 */
function feed(id: string, company: string, code: string, askTime: string, answerTime: string): string {
  return `
<div class="m_feed_item" id="item-${id}">
  <div class="m_feed_detail m_qa_detail">
    <div class="m_feed_face">
      <a rel="face" uid="11" href="user.do?uid=11" title="投资者_A" alt="">
        <img title="投资者_A" src="a.png"></a>
      <p>投资者_A</p>
    </div>
    <div class="m_feed_cnt">
      <div class="m_feed_txt" id="m_feed_txt-${id}">
        <a href='user.do?uid=1677' >:${company}(${code})</a>公司为什么长期低于净资产？
      </div>
      <div class="m_feed_from"><span>${askTime}</span><em>来自</em></div>
    </div>
  </div>
  <div class="m_feed_detail m_qa">
    <div class="m_feed_face">
      <a class="ansface" rel="tag" uid="1677" href="user.do?uid=1677" title="${company}">
        <img title="${company}" src="b.png"></a>
    </div>
    <div class="m_feed_cnt">
      <div class="m_feed_txt" id="m_feed_txt-${id}">您好！感谢您的关注。</div>
      <div class="m_feed_from" style="padding-left: 35px;"><span>${answerTime}</span><em>来自</em></div>
    </div>
  </div>
</div>`;
}

function providerOf(id: string, now: () => number = () => NOW): DatasetProvider {
  const provider = sseDatasets({ now }).find((one) => one.id === id);
  if (provider === undefined) throw new Error(`没有 ${id}`);
  return provider;
}

/** 造一次读取；`fetchJson` 由用例给。 */
function read(provider: DatasetProvider, params: Record<string, unknown>, fetchJson: EgressPort['fetchJson']): Promise<unknown> {
  const ctx = {
    params,
    port: { fetchJson },
    signal: new AbortController().signal,
  } as DatasetReadContext;
  return provider.read(ctx);
}

/** 读一份响应，返回结果或错误码。 */
async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('sse:etf-shares', () => {
  it('解析行并把份额折成数字', async () => {
    let seen: { url: string; referer: string | undefined } | undefined;
    const payload = await read(providerOf('sse:etf-shares'), { date: '2026-12-04' }, async (url, init) => {
      seen = { url, referer: init?.headers?.['Referer'] };
      return { status: 200, body: SHARES_BODY };
    }) as { date: string; total: number; rows: unknown[] };

    expect(seen?.url).toContain('STAT_DATE=2026-12-04');
    expect(seen?.url).toContain('sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L');
    expect(seen?.url).toContain('pageHelp.pageSize=10000');
    expect(seen?.referer).toBe('https://www.sse.com.cn/');
    expect(payload.date).toBe('2026-12-04');
    expect(payload.total).toBe(2);
    expect(payload.rows).toEqual([
      { code: '510010', name: '治理ETF', etfType: '单市', shares10k: 12652.44 },
      { code: '513050', name: '中概互联网ETF', etfType: '跨境', shares10k: 3484.8 },
    ]);
  });

  it('缺省日期取最近交易日（周六取周五）', async () => {
    const requested: string[] = [];
    await read(providerOf('sse:etf-shares'), {}, async (url) => {
      requested.push(new URL(url).searchParams.get('STAT_DATE') ?? '');
      return { status: 200, body: SHARES_BODY };
    });
    expect(requested).toEqual(['2026-12-04']);
  });

  it('非交易日回空表是 not-covered，不是空数据', async () => {
    const error = await read(providerOf('sse:etf-shares'), { date: '2026-12-05' }, async () => ({
      status: 200,
      body: { pageHelp: { total: 0, data: [] } },
    })).catch((thrown: unknown) => thrown);
    expect((error as { code?: string }).code).toBe('not-covered');
  });

  it('行数不等于自报总数是 upstream-error', async () => {
    const body = { pageHelp: { total: 3, data: SHARES_BODY.pageHelp.data } };
    expect(await codeOf(read(providerOf('sse:etf-shares'), { date: '2026-12-04' }, async () => ({ status: 200, body })))).toBe('upstream-error');
  });

  it('行日期不等于请求日是 upstream-error', async () => {
    const body = { pageHelp: { total: 1, data: [{ ...SHARES_BODY.pageHelp.data[0], STAT_DATE: '2026-12-03' }] } };
    expect(await codeOf(read(providerOf('sse:etf-shares'), { date: '2026-12-04' }, async () => ({ status: 200, body })))).toBe('upstream-error');
  });

  it('结构变化（没有 pageHelp）是 upstream-error', async () => {
    expect(await codeOf(read(providerOf('sse:etf-shares'), { date: '2026-12-04' }, async () => ({ status: 200, body: { result: [] } })))).toBe('upstream-error');
  });

  it('429 折成 rate-limited，5xx 折成 upstream-error', async () => {
    const provider = providerOf('sse:etf-shares');
    const limited = await read(provider, {}, async () => ({ status: 429, body: undefined })).catch((thrown: unknown) => thrown);
    expect(provider.classifyError?.(limited)).toBe('rate-limited');
    const broken = await read(provider, {}, async () => ({ status: 503, body: undefined })).catch((thrown: unknown) => thrown);
    expect(provider.classifyError?.(broken)).toBe('upstream-error');
  });

  it('日期形状不对是 bad-args', async () => {
    expect(await codeOf(read(providerOf('sse:etf-shares'), { date: '2026/12/04' }, async () => ({ status: 200, body: SHARES_BODY })))).toBe('bad-args');
  });
});

describe('sse:e-interaction', () => {
  it('解析问答、提问者与回复', async () => {
    const html = feed('1813802', '明泰铝业', '601677', '2026年11月27日 13:36', '昨天 18:28');
    let seen: { url: string; referer: string | undefined } | undefined;
    const payload = await read(providerOf('sse:e-interaction'), { limit: 1 }, async (url, init) => {
      seen = { url, referer: init?.headers?.['Referer'] };
      return { status: 200, body: html };
    }) as { rows: unknown[] };

    expect(seen?.url).toContain('type=11');
    expect(seen?.url).toContain('pageSize=1');
    expect(seen?.referer).toBe('https://sns.sseinfo.com/');
    expect(payload.rows).toEqual([{
      id: '1813802',
      code: '601677',
      name: '明泰铝业',
      asker: '投资者_A',
      question: '公司为什么长期低于净资产？',
      questionTime: '2026-11-27 13:36',
      answer: '您好！感谢您的关注。',
      answerTime: '2026-12-04 18:28',
    }]);
  });

  it('绝对写法 YYYY-MM-DD HH:MM 与相对写法都认', () => {
    expect(normalizeFeedTime('2026-10-21 17:47', NOW, '问题')).toBe('2026-10-21 17:47');
    expect(normalizeFeedTime('昨天 18:22', NOW, '回复')).toBe('2026-12-04 18:22');
    expect(normalizeFeedTime('今天 09:05', NOW, '回复')).toBe('2026-12-05 09:05');
  });

  it('认不出的时间写法是 upstream-error，不返回 null', () => {
    expect(() => normalizeFeedTime('前天 18:22', NOW, '回复')).toThrow();
    expect(() => normalizeFeedTime('2026-02-30 10:00', NOW, '问题')).toThrow();
  });

  it('没有问答但有「暂无」提示时返回空表', async () => {
    const payload = await read(providerOf('sse:e-interaction'), {}, async () => ({
      status: 200,
      body: '<div class="m_feed_empty">暂无问答</div>',
    })) as { rows: unknown[] };
    expect(payload.rows).toEqual([]);
  });

  it('既没有问答也没有提示是 upstream-error', async () => {
    expect(await codeOf(read(providerOf('sse:e-interaction'), {}, async () => ({ status: 200, body: '<html></html>' })))).toBe('upstream-error');
  });

  it('单条问答缺公司代码是 upstream-error', async () => {
    const html = '<div class="m_feed_item" id="item-1"><div class="m_feed_detail m_qa_detail"><div class="m_feed_txt" id="m_feed_txt-1">没有代码</div><div class="m_feed_from"><span>昨天 18:22</span></div></div></div>';
    expect(await codeOf(read(providerOf('sse:e-interaction'), {}, async () => ({ status: 200, body: html })))).toBe('upstream-error');
  });

  it('limit 越界是 bad-args；缺省 20 写进 pageSize', async () => {
    expect(await codeOf(read(providerOf('sse:e-interaction'), { limit: 0 }, async () => ({ status: 200, body: '暂无' })))).toBe('bad-args');
    expect(await codeOf(read(providerOf('sse:e-interaction'), { limit: 51 }, async () => ({ status: 200, body: '暂无' })))).toBe('bad-args');

    const urls: string[] = [];
    await read(providerOf('sse:e-interaction'), {}, async (url) => {
      urls.push(url);
      return { status: 200, body: '暂无' };
    });
    expect(new URL(urls[0]!).searchParams.get('pageSize')).toBe('20');
  });

  it('429 折成 rate-limited，5xx 折成 upstream-error', async () => {
    const provider = providerOf('sse:e-interaction');
    const limited = await read(provider, {}, async () => ({ status: 429, body: undefined })).catch((thrown: unknown) => thrown);
    expect(provider.classifyError?.(limited)).toBe('rate-limited');
    const broken = await read(provider, {}, async () => ({ status: 500, body: undefined })).catch((thrown: unknown) => thrown);
    expect(provider.classifyError?.(broken)).toBe('upstream-error');
  });
});

describe('日期与时区辅助', () => {
  it('上海今天与最近交易日', () => {
    expect(shanghaiToday(NOW)).toBe('2026-12-05');
    expect(latestTradingDay(Date.parse('2026-10-01T10:00:00+08:00'))).toBe('2026-09-30');
  });

  it('URL 构造只带约定的参数', () => {
    expect(sharesUrl('2026-12-04')).toBe(
      'https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&STAT_DATE=2026-12-04&isPagination=true&pageHelp.pageSize=10000&pageHelp.pageNo=1&pageHelp.beginPage=1&pageHelp.cacheSize=1&pageHelp.endPage=1',
    );
    expect(interactionUrl(20)).toBe('https://sns.sseinfo.com/ajax/feeds.do?type=11&pageSize=20&lastid=-1&show=1&page=1');
  });
});

describe('parseEtfShares / parseInteractionPage 直接入口', () => {
  it('行字段缺失时报错', () => {
    const body = { pageHelp: { total: 1, data: [{ STAT_DATE: '2026-12-04', SEC_CODE: '510010' }] } };
    expect(() => parseEtfShares(body, '2026-12-04')).toThrow();
  });

  it('一页问答按出现顺序返回', () => {
    const html = `${feed('1', '甲公司', '600001', '2026-12-01 09:00', '2026-12-01 10:00')}
${feed('2', '乙公司', '600002', '2026-12-02 09:00', '2026-12-02 10:00')}`;
    const payload = parseInteractionPage(html, NOW);
    expect(payload.rows.map((row) => row.id)).toEqual(['1', '2']);
    expect(payload.rows.map((row) => row.code)).toEqual(['600001', '600002']);
  });
});
