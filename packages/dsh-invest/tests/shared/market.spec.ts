// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 契约层(`src/shared/market/**`)的单测。
 *
 * 这一层是纯函数,所以它**不需要**任何替身:没有 IO、没有宿主、没有 React。
 * 一个纯契约层能这样被测,本身就是"依赖只向下"这条约束的收益之一
 * (见 docs/architecture/05-data.md §1)。
 *
 * 断言刻意只钉**契约里写下来的性质**,不钉实现细节:例如
 * "代码不是身份"、"没挂牌是正常事实而不是错误"、"少一个字段就不算覆盖"。
 */

import { describe, expect, it } from 'vitest';
import {
  ASSET_CLASSES,
  DATA_FIELDS,
  LATEST,
  asOfAt,
  asOfKey,
  cellCovers,
  dataError,
  dataFail,
  dataOk,
  epochMs,
  instrumentId,
  isAssetClass,
  isDataField,
  isResolution,
  isRetryable,
  listingAt,
  listingId,
  planProvider,
  requestKey,
  canonicalTimeframe,
  isCanonicalTimeframe,
  resolutionMs,
  type CoverageCell,
  type DataNeed,
  type Instrument,
  type ProviderDescriptor,
} from '../../src/shared/market/index.ts';

/** 一个测试用的实体:沪市 600519 与港股 00700 不是同一只,这里只用一个市场。 */
function instrument(): Instrument {
  const id = instrumentId('inst-1');
  return {
    id,
    assetClass: 'equity',
    name: { zh: '示例', en: 'Example' },
    listings: [
      {
        id: listingId('listing-old'),
        instrumentId: id,
        venue: 'SSE',
        code: '600000',
        currency: 'CNY',
        validFrom: epochMs(0),
        validTo: epochMs(1_000),
      },
      {
        id: listingId('listing-new'),
        instrumentId: id,
        venue: 'SSE',
        code: '600001',
        currency: 'CNY',
        validFrom: epochMs(1_000),
      },
    ],
  };
}

describe('标识模型', () => {
  it('非空字符串才构成 id,且两端空白被剪掉', () => {
    expect(instrumentId('  inst-1  ')).toBe('inst-1');
    expect(listingId(' listing-1 ')).toBe('listing-1');
  });

  it('空字符串不是 id —— 静默接受会让"没有身份"伪装成"有身份"', () => {
    expect(() => instrumentId('   ')).toThrow(TypeError);
    expect(() => listingId('')).toThrow(TypeError);
  });

  it('品种类别是封闭集合:未知类别不得落进某个默认分支', () => {
    expect(ASSET_CLASSES.every((value) => isAssetClass(value))).toBe(true);
    expect(isAssetClass('equity')).toBe(true);
    expect(isAssetClass('warrant')).toBe(false);
    expect(isAssetClass(42)).toBe(false);
  });

  it('按时点查挂牌:同一个实体在不同时期是两个代码,交界处只归属一侧', () => {
    const example = instrument();
    expect(listingAt(example, 'SSE', epochMs(999))?.code).toBe('600000');
    // 半开区间 [validFrom, validTo):1000 属于后一段。
    expect(listingAt(example, 'SSE', epochMs(1_000))?.code).toBe('600001');
    // 仍在交易的那一段没有上界。
    expect(listingAt(example, 'SSE', epochMs(9_999_999))?.code).toBe('600001');
  });

  it('当时没挂牌是正常事实,不是错误', () => {
    const example = instrument();
    expect(listingAt(example, 'HKEX', epochMs(1_000))).toBeUndefined();
  });
});

describe('时间轴', () => {
  it('时间戳必须有限,并向下取整到毫秒', () => {
    expect(epochMs(1_000.9)).toBe(1_000);
    expect(() => epochMs(Number.NaN)).toThrow(TypeError);
    expect(() => epochMs(Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });

  it('频率是契约的 N+单位语法,是 Vela 的超集;1m 与 1M 大小写敏感', () => {
    expect(isResolution('1m')).toBe(true);
    expect(isResolution('1M')).toBe(true);
    expect(isResolution('1h')).toBe(true);
    expect(isResolution('1s')).toBe(true);
    expect(isResolution('45m')).toBe(true);
    expect(isResolution('3M')).toBe(true);
    expect(isResolution('5t')).toBe(true);
    expect(isResolution('1min')).toBe(false);
    expect(isResolution('1q')).toBe(false);
    expect(isResolution('1y')).toBe(true);
    expect(isResolution('1Y')).toBe(true);
    expect(isResolution('D')).toBe(true);
    expect(isResolution('60')).toBe(true);
    expect(isResolution('H')).toBe(true);
    expect(isResolution(60)).toBe(false);
  });

  it('等价位折成规范写法', () => {
    expect(canonicalTimeframe('60m')).toBe('1h');
    expect(canonicalTimeframe('24h')).toBe('1d');
    expect(canonicalTimeframe('7d')).toBe('1w');
    expect(canonicalTimeframe('60')).toBe('1h');
    expect(canonicalTimeframe('525600')).toBe('1y');
    expect(canonicalTimeframe('1051200')).toBe('2y');
    expect(canonicalTimeframe('1D')).toBe('1d');
    expect(canonicalTimeframe('1Y')).toBe('1y');
    expect(canonicalTimeframe('12M')).toBe('12M');
    expect(canonicalTimeframe('tick')).toBe('1t');
    expect(isCanonicalTimeframe('1h')).toBe(true);
    expect(isCanonicalTimeframe('1y')).toBe(true);
    expect(isCanonicalTimeframe('60m')).toBe(false);
  });

  it('只有固定时长的频率才给毫秒数:月依赖日历,乘法会让时间窗月末偏移', () => {
    expect(resolutionMs('1d')).toBe(86_400_000);
    expect(resolutionMs('1m')).toBe(60_000);
    expect(resolutionMs('1h')).toBe(3_600_000);
    expect(resolutionMs('90m')).toBe(5_400_000);
    expect(resolutionMs('1s')).toBe(1_000);
    expect(resolutionMs('1M')).toBeUndefined();
    expect(resolutionMs('1y')).toBeUndefined();
    expect(resolutionMs('1t')).toBeUndefined();
  });

  it('AsOf 只有两种取值,且序列化稳定 —— 缓存键必须含它', () => {
    expect(asOfKey(LATEST)).toBe('latest');
    expect(asOfKey(asOfAt(epochMs(1_700_000_000_000)))).toBe('at:1700000000000');
    // 冻结:调用方各自造同形对象会让浅比较失效。
    expect(Object.isFrozen(LATEST)).toBe(true);
    expect(Object.isFrozen(asOfAt(epochMs(1)))).toBe(true);
  });
});

describe('读取结果', () => {
  it('失败是返回值,不是异常', () => {
    expect(dataOk(1)).toEqual({ ok: true, value: 1 });
    const failed = dataFail('not-covered', '没有源');
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error.code).toBe('not-covered');
      expect(failed.error.retryable).toBe(false);
    }
  });

  it('retryable 由 code 推导,调用方不许自己填', () => {
    expect(isRetryable('rate-limited')).toBe(true);
    expect(isRetryable('upstream-error')).toBe(true);
    expect(isRetryable('storage-unavailable')).toBe(true);
    expect(isRetryable('unconfigured')).toBe(false);
    // 这三条重试一万次也一样;自动重试它们只会把实际的故障埋进日志。
    expect(isRetryable('not-covered')).toBe(false);
    expect(isRetryable('no-provider')).toBe(false);
    expect(isRetryable('bad-request')).toBe(false);
    expect(dataError('rate-limited', '稍后再试').retryable).toBe(true);
  });

  it('失败可以带上是哪个源报的,以及建议的等待时间', () => {
    const error = dataError('rate-limited', '稍后再试', {
      providerId: 'builtin:public-quote',
      retryAfterMs: 2_000,
    });
    expect(error.providerId).toBe('builtin:public-quote');
    expect(error.retryAfterMs).toBe(2_000);
    // 不给 detail 时两个字段存在但为空 —— 形状稳定,消费方不必分支。
    expect(dataError('bad-request', '参数不对').providerId).toBeUndefined();
  });

  it('缓存键:字段的书写顺序不影响身份,但 asOf 必须参与', () => {
    const base = {
      instrumentId: 'inst-1',
      resolution: '1d',
      asOf: LATEST,
      fields: ['close', 'open'],
    } as const;
    expect(requestKey(base)).toBe(requestKey({ ...base, fields: ['open', 'close'] }));
    expect(requestKey(base)).not.toBe(requestKey({ ...base, asOf: asOfAt(epochMs(1)) }));
    expect(requestKey(base)).toContain('latest');
  });
});

describe('覆盖判定', () => {
  /** 一格能力:沪市股票,日线,OHLCV。 */
  function cell(): CoverageCell {
    return {
      venue: 'SSE',
      assetClass: 'equity',
      resolutions: ['1d'],
      fields: ['open', 'high', 'low', 'close', 'volume'],
    };
  }

  /** 一次需求。 */
  function need(patch: Partial<DataNeed> = {}): DataNeed {
    return {
      instrumentId: instrumentId('inst-1'),
      venue: 'SSE',
      assetClass: 'equity',
      resolution: '1d',
      fields: ['close'],
      ...patch,
    };
  }

  it('字段名是归一化后的内部名', () => {
    expect(DATA_FIELDS.every((value) => isDataField(value))).toBe(true);
    expect(isDataField('close')).toBe(true);
    expect(isDataField('收盘价')).toBe(false);
    expect(isDataField(null)).toBe(false);
  });

  it('覆盖要求市场与品种相等、频率包含、字段全包含', () => {
    expect(cellCovers(cell(), need())).toBe(true);
    expect(cellCovers(cell(), need({ venue: 'SZSE' }))).toBe(false);
    expect(cellCovers(cell(), need({ assetClass: 'index' }))).toBe(false);
    expect(cellCovers(cell(), need({ resolution: '1m' }))).toBe(false);
    // 字段是"包含"而不是"相交":少一个字段就不是这次读取的数据源。
    expect(cellCovers(cell(), need({ fields: ['close', 'bid'] }))).toBe(false);
  });

  it('有源就 serve,顺序即优先级', () => {
    const first: ProviderDescriptor = {
      id: 'user:my-file',
      kind: 'user-file',
      label: { zh: '我的文件', en: 'My file' },
      capabilities: [cell()],
      freshness: 'eod',
      credentials: 'none',
    };
    const second: ProviderDescriptor = {
      id: 'builtin:public-quote',
      kind: 'public-endpoint',
      label: { zh: '公开行情', en: 'Public quotes' },
      capabilities: [cell()],
      freshness: 'delayed',
      credentials: 'none',
      limits: { rps: 5 },
    };
    const plan = planProvider([first, second], need());
    expect(plan.kind).toBe('serve');
    if (plan.kind === 'serve') expect(plan.provider.id).toBe('user:my-file');
  });

  it('没有源不是异常,而是一条说得清原因的失败说明', () => {
    const empty = planProvider([], need());
    expect(empty.kind).toBe('missing');
    if (empty.kind === 'missing') {
      expect(empty.error.code).toBe('not-covered');
      expect(empty.error.retryable).toBe(false);
      expect(empty.error.message).toContain('SSE/equity/1d');
    }
    // 有 provider 但能力不匹配,同样落到 missing(而不是抛错或静默返回空数组)。
    const mismatched = planProvider([{
      id: 'user:us-only',
      kind: 'user-http',
      label: { zh: '仅美股', en: 'US only' },
      capabilities: [{ ...cell(), venue: 'NASDAQ', assetClass: 'equity' }],
      freshness: 'realtime',
      credentials: 'user-provided',
    }], need());
    expect(mismatched.kind).toBe('missing');
  });

  it('声明了 instruments 的 provider 只服务那些标的 —— 否则一份文件会回答任何标的', () => {
    const scoped: ProviderDescriptor = {
      id: 'user:my-csv',
      kind: 'user-file',
      label: { zh: '我的 CSV', en: 'My CSV' },
      capabilities: [cell()],
      freshness: 'historical-only',
      credentials: 'none',
      instruments: [instrumentId('inst-1')],
    };
    expect(planProvider([scoped], need()).kind).toBe('serve');
    // 换成别的标的:能力格明明覆盖,但选中它会是"数字看着都对,只是属于另一只票"。
    expect(planProvider([scoped], need({ instrumentId: instrumentId('inst-2') })).kind).toBe('missing');
    // 不声明 instruments 的照旧服务任何标的(公开端点源的常态)。
    const { instruments: _scoped, ...unscoped } = scoped;
    const open: ProviderDescriptor = { ...unscoped, id: 'builtin:quote' };
    expect(planProvider([open], need({ instrumentId: instrumentId('inst-9') })).kind).toBe('serve');
  });
});
