// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * chart.json 的读取校验。
 *
 * 它只回答一个问题:**这个 JSON 能不能当成 `ChartDocument` 用**。所以它做两件事,
 * 并且刻意只做这两件:
 *  1. 必填字段与数组项的形状不对 → `malformed-source`(调用方据此走备份/默认文档);
 *  2. `schemaVersion` 不认识 → `not-implemented`,**不迁移、不猜**。
 *
 * 未知字段一律透传:文档格式将来只会加字段,读到旧版本的核心必须能原样写回去,
 * 否则一次「打开再保存」就会把新字段吃掉。
 * @module tests/host/document/shape
 */

import { describe, expect, test } from 'vitest';
import { parseDocument } from '../../../src/host/document/shape.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument } from '../../../src/shared/document.ts';

/** 一份字段齐全的文档,可逐项覆盖。 */
function valid(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...DEFAULT_CHART_DOCUMENT, ...overrides };
}

/** 解析成功时返回文档,失败时让用例带着原因失败。 */
function ok(raw: unknown): ChartDocument {
  const result = parseDocument(raw);
  if (!result.ok) throw new Error(`预期解析成功,实际 ${result.code}:${result.message}`);
  return result.doc;
}

/** 一份填满数组项的合法文档。 */
function populated(): Record<string, unknown> {
  return valid({
    revision: 7,
    view: { from: 1_700_000_000_000, to: 1_700_086_400_000 },
    studies: [{
      id: 'study-1',
      language: 'pine',
      visible: true,
      title: '均线',
      source: 'plot(close)',
      inputs: { length: 20 },
    }],
    drawings: [{
      id: 'drawing-1',
      type: 'trendline',
      style: { color: '#f00' },
      points: [{ time: 1_700_000_000_000, price: 42.5 }, { time: 1_700_086_400_000, price: 43 }],
      label: '压力',
    }],
    reports: [{
      id: 'report-1',
      name: 'smoke',
      studyId: 'study-1',
      scriptHash: 'abc123',
      source: { file: 'backtest/smoke/data/a.csv', rows: 10, from: 1, to: 2 },
      metrics: { totalReturnPct: 1.5, maxDrawdownPct: -0.25, sharpe: 2 },
    }],
  });
}

describe('默认文档', () => {
  test('形状自洽:binance:spot:BTC/USDT / 60 / view 0-0 / 空数组 / revision 0', () => {
    expect(DEFAULT_CHART_DOCUMENT.schemaVersion).toBe(2);
    expect(DEFAULT_CHART_DOCUMENT.revision).toBe(0);
    expect(DEFAULT_CHART_DOCUMENT.instrument).toEqual({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' });
    expect(DEFAULT_CHART_DOCUMENT.timeframe).toBe('60');
    expect(DEFAULT_CHART_DOCUMENT.view).toEqual({ from: 0, to: 0 });
    expect(DEFAULT_CHART_DOCUMENT.studies).toEqual([]);
    expect(DEFAULT_CHART_DOCUMENT.drawings).toEqual([]);
    expect(DEFAULT_CHART_DOCUMENT.reports).toEqual([]);
  });

  test('默认文档自身通过校验', () => {
    expect(ok(DEFAULT_CHART_DOCUMENT)).toEqual(DEFAULT_CHART_DOCUMENT);
  });
});

describe('合法文档', () => {
  test('from === to 的视窗归零,避免恢复成一根 bar', () => {
    const doc = ok(valid({ view: { from: 100, to: 100 } }));
    expect(doc.view).toEqual({ from: 0, to: 0 });
  });

  test('study 的 source / nativeType 都可缺席或显式给出', () => {
    const absent = ok(valid({
      studies: [{ id: 'a', language: 'pine', visible: true, title: 'x' }],
    }));
    expect(absent.studies[0]).not.toHaveProperty('source');

    const native = ok(valid({
      studies: [{ id: 'b', language: 'native', visible: true, title: 'Vol', nativeType: 'volume' }],
    }));
    expect(native.studies[0]?.nativeType).toBe('volume');
  });

  test('填满 studies/drawings/reports 也能过,并且字段原样保留', () => {
    const raw = populated();
    expect(ok(raw)).toEqual(raw);
  });

  test('report.studyId 只接受字符串,缺省保持缺省', () => {
    const raw = populated();
    const [report] = raw.reports as Array<Record<string, unknown>>;
    expect((ok(raw).reports[0] as { studyId?: string } | undefined)?.studyId).toBe('study-1');
    const { studyId: _removed, ...reportWithout } = report as Record<string, unknown>;
    const without = valid({ reports: [reportWithout] });
    expect(ok(without).reports[0]).not.toHaveProperty('studyId');
    expect(parseDocument(valid({ reports: [{ ...report, studyId: 7 }] }))).toMatchObject({
      ok: false,
      code: 'malformed-source',
    });
  });

  test('未知的顶层字段被保留(不认识的字段不许吃掉)', () => {
    const doc = ok(valid({ futureField: 1 }));
    expect((doc as unknown as Record<string, unknown>).futureField).toBe(1);
  });

  test('未知字段的任意形状都透传(不因为看不懂就拒绝)', () => {
    const nested = { a: [1, 2, { b: null }] };
    const doc = ok(valid({ future: nested, other: 'x' }));
    expect((doc as unknown as Record<string, unknown>).future).toEqual(nested);
  });

  test('可选字段真的可以缺席(style / label / inputs / metrics 空)', () => {
    const doc = ok(valid({
      studies: [{ id: 'i', language: 'pine', visible: false, title: '', source: '' }],
      drawings: [{ id: 'd', type: 'hline', points: [], style: {} }],
      reports: [{ id: 'r', name: '', scriptHash: 'h', source: { file: 'f', rows: 0, from: 0, to: 0 }, metrics: {} }],
    }));
    expect(doc.studies[0]?.inputs).toBeUndefined();
    expect(doc.drawings[0]?.style).toEqual({});
    expect(doc.drawings[0]?.label).toBeUndefined();
    expect(doc.drawings[0]?.points).toEqual([]);
    expect(doc.reports[0]?.metrics).toEqual({});
  });

  test('数组项里的未知字段也被保留', () => {
    const raw = populated();
    const studies = raw.studies as Array<Record<string, unknown>>;
    studies[0]!.futureStudyField = 'keep';
    const drawings = raw.drawings as Array<Record<string, unknown>>;
    drawings[0]!.futureDrawingField = 7;
    const points = drawings[0]!.points as Array<Record<string, unknown>>;
    points[0]!.futurePointField = true;
    const reports = raw.reports as Array<Record<string, unknown>>;
    reports[0]!.futureReportField = 'keep';
    const source = reports[0]!.source as Record<string, unknown>;
    source.futureSourceField = 'keep';
    const style = drawings[0]!.style as Record<string, unknown>;
    style.futureStyleField = 'keep';
    const metrics = reports[0]!.metrics as Record<string, unknown>;

    const doc = ok(raw);
    expect((doc.studies[0] as unknown as Record<string, unknown>).futureStudyField).toBe('keep');
    expect((doc.drawings[0] as unknown as Record<string, unknown>).futureDrawingField).toBe(7);
    const outPoint = doc.drawings[0]!.points[0] as unknown as Record<string, unknown>;
    expect(outPoint.futurePointField).toBe(true);
    expect((doc.reports[0] as unknown as Record<string, unknown>).futureReportField).toBe('keep');
    const outSource = doc.reports[0]!.source as unknown as Record<string, unknown>;
    expect(outSource.futureSourceField).toBe('keep');
    const outStyle = doc.drawings[0]!.style as unknown as Record<string, unknown>;
    expect(outStyle.futureStyleField).toBe('keep');
    expect(metrics).toEqual({ totalReturnPct: 1.5, maxDrawdownPct: -0.25, sharpe: 2 });
  });
});

describe('版本', () => {
  test('不认识的版本 → not-implemented(不迁移)', () => {
    const result = parseDocument({ ...populated(), schemaVersion: 99 });
    expect(result).toMatchObject({ ok: false, code: 'not-implemented' });
    if (result.ok) return;
    expect(result.message).toContain('99');
  });

  test('版本 3 是 not-implemented(不是"差不多能用")', () => {
    expect(parseDocument(valid({ schemaVersion: 3 }))).toMatchObject({
      ok: false,
      code: 'not-implemented',
    });
  });

  test('版本不是数字 → malformed-source(文件坏了,不是格式太新)', () => {
    expect(parseDocument(valid({ schemaVersion: '1' }))).toMatchObject({
      ok: false,
      code: 'malformed-source',
    });
  });

  test('版本缺失 → malformed-source', () => {
    const raw = valid();
    delete raw.schemaVersion;
    expect(parseDocument(raw)).toMatchObject({ ok: false, code: 'malformed-source' });
  });

  test('版本是 NaN → malformed-source(JSON 里不可能,但函数是公开的)', () => {
    expect(parseDocument(valid({ schemaVersion: Number.NaN }))).toMatchObject({
      ok: false,
      code: 'malformed-source',
    });
  });
});

describe('输入不是对象', () => {
  test.each([null, undefined, 1, 'x', true, []])('%s → malformed-source', (raw) => {
    expect(parseDocument(raw)).toMatchObject({ ok: false, code: 'malformed-source' });
  });
});

describe('v1 → v2', () => {
  test('v1 文件里的派生 symbol 被丢掉，其余字段保留', () => {
    const result = parseDocument({ ...DEFAULT_CHART_DOCUMENT, schemaVersion: 1, symbol: 'BINANCE:ETHUSDT' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.schemaVersion).toBe(2);
    expect(result.doc).not.toHaveProperty('symbol');
    expect(result.doc.instrument).toEqual({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' });
  });

  test('workspaceInstruments 按 cell id 读成结构，坏条目跳过', () => {
    const result = parseDocument({
      ...DEFAULT_CHART_DOCUMENT,
      workspaceInstruments: {
        c1: { venue: 'tencent', market: 'stock', ticker: '600519', region: 'cn', type: 'equity' },
        bad: { ticker: 'NOPE' },
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.doc.workspaceInstruments).toEqual({
      c1: { venue: 'tencent', market: 'stock', ticker: '600519', region: 'cn', type: 'equity' },
    });
  });

  test('只给 instrument 也能读', () => {
    const result = parseDocument({ ...DEFAULT_CHART_DOCUMENT });
    expect(result.ok && result.doc.instrument).toEqual(DEFAULT_CHART_DOCUMENT.instrument);
  });
});

describe('必填字段与项形状', () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['instrument 不是对象', { instrument: 1 }],
    ['instrument.venue 缺失', { instrument: { ticker: 'BTC/USDT' } }],
    ['instrument.ticker 空串', { instrument: { venue: 'binance', ticker: '' } }],
    ['instrument.market 非字符串', { instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 1 } }],
    ['timeframe 缺失', { timeframe: undefined }],
    ['timeframe 非字符串', { timeframe: 60 }],
    ['revision 非数字', { revision: '0' }],
    ['revision 负数', { revision: -1 }],
    ['revision 小数', { revision: 0.5 }],
    ['view 不是对象', { view: [] }],
    ['view.from 不是有限数', { view: { from: 'a', to: 0 } }],
    ['view.to 无穷', { view: { from: 0, to: Number.POSITIVE_INFINITY } }],
    ['studies 不是数组', { studies: {} }],
    ['study 不是对象', { studies: [1] }],
    ['study.id 缺失', { studies: [{ language: 'pine', visible: true, title: 't', source: 's' }] }],
    ['study.language 非字符串', { studies: [{ id: 'i', language: 1, visible: true, title: 't', source: 's' }] }],
    ['study.visible 非布尔', { studies: [{ id: 'i', language: 'pine', visible: 'yes', title: 't', source: 's' }] }],
    ['study.source 非字符串', { studies: [{ id: 'i', language: 'pine', visible: true, title: 't', source: 1 }] }],
    ['study.inputs 非对象', { studies: [{ id: 'i', language: 'pine', visible: true, title: 't', source: 's', inputs: 3 }] }],
    ['drawings 不是数组', { drawings: null }],
    ['drawing 不是对象', { drawings: ['x'] }],
    ['drawing.id 缺失', { drawings: [{ type: 'trendline', points: [] }] }],
    ['drawing.type 缺失', { drawings: [{ id: 'd', points: [] }] }],
    ['drawing.points 不是数组', { drawings: [{ id: 'd', type: 't', points: {} }] }],
    ['point 不是对象', { drawings: [{ id: 'd', type: 't', points: [1] }] }],
    ['point.time 非有限数', { drawings: [{ id: 'd', type: 't', points: [{ time: 'x', price: 1 }] }] }],
    ['point.price 非有限数', { drawings: [{ id: 'd', type: 't', points: [{ time: 1, price: null }] }] }],
    ['drawing.style 非对象', { drawings: [{ id: 'd', type: 't', points: [], style: 1 }] }],
    ['drawing.style.color 非字符串', { drawings: [{ id: 'd', type: 't', points: [], style: { color: 1 } }] }],
    ['drawing.label 非字符串', { drawings: [{ id: 'd', type: 't', points: [], label: 1 }] }],
    ['reports 不是数组', { reports: 'x' }],
    ['report 不是对象', { reports: [1] }],
    ['report.id 缺失', { reports: [{ name: 'n', scriptHash: 'h', source: { file: 'f', rows: 1, from: 0, to: 1 }, metrics: {} }] }],
    ['report.scriptHash 非字符串', { reports: [{ id: 'r', name: 'n', scriptHash: 1, source: { file: 'f', rows: 1, from: 0, to: 1 }, metrics: {} }] }],
    ['report.source 缺失', { reports: [{ id: 'r', name: 'n', scriptHash: 'h', metrics: {} }] }],
    ['report.source.file 非字符串', { reports: [{ id: 'r', name: 'n', scriptHash: 'h', source: { file: 1, rows: 1, from: 0, to: 1 }, metrics: {} }] }],
    ['report.source.rows 负数', { reports: [{ id: 'r', name: 'n', scriptHash: 'h', source: { file: 'f', rows: -1, from: 0, to: 1 }, metrics: {} }] }],
    ['report.source.to 非有限数', { reports: [{ id: 'r', name: 'n', scriptHash: 'h', source: { file: 'f', rows: 1, from: 0, to: 'x' }, metrics: {} }] }],
    ['report.metrics 非对象', { reports: [{ id: 'r', name: 'n', scriptHash: 'h', source: { file: 'f', rows: 1, from: 0, to: 1 }, metrics: [] }] }],
    ['report.metrics 值非数字', { reports: [{ id: 'r', name: 'n', scriptHash: 'h', source: { file: 'f', rows: 1, from: 0, to: 1 }, metrics: { sharpe: 'x' } }] }],
    ['report.metrics 值无穷', { reports: [{ id: 'r', name: 'n', scriptHash: 'h', source: { file: 'f', rows: 1, from: 0, to: 1 }, metrics: { sharpe: Number.POSITIVE_INFINITY } }] }],
  ];

  test.each(cases)('%s → malformed-source', (_label, overrides) => {
    const result = parseDocument(valid(overrides));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('malformed-source');
    // 消息要指出是哪个字段:只回一句"格式不对"的话,坏文件就没法诊断。
    expect(result.message.length).toBeGreaterThan(0);
  });

  test('错误消息点名具体字段', () => {
    const result = parseDocument(valid({ studies: [{ language: 'pine', visible: true, title: 't', source: 's' }] }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('studies[0].id');
  });
});

describe('name 与 origin（多图/输入来源的元数据）', () => {
  test('合法时原样保留(含 upstream 与未知字段)', () => {
    const origin = {
      kind: 'file',
      sourceName: 'fabio.json',
      importedAt: 1,
      appliedRevision: 0,
      upstream: { kind: 'cloud', author: 'fabio', version: '3' },
      future: 'keep',
    };
    expect(ok(valid({ name: 'BTC Spot', origin }))).toMatchObject({ name: 'BTC Spot', origin });
  });

  test('name 不是字符串 → malformed-source', () => {
    const result = parseDocument(valid({ name: 7 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('malformed-source');
    expect(result.message).toContain('name');
  });

  test('origin.kind 不在枚举里 → malformed-source', () => {
    const result = parseDocument(valid({ origin: { kind: 'oss', importedAt: 1, appliedRevision: 0 } }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('origin.kind');
  });

  test('origin 缺 importedAt → malformed-source', () => {
    const result = parseDocument(valid({ origin: { kind: 'file', appliedRevision: 0 } }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('origin.importedAt');
  });

  test('origin 可以缺席(本地新建的图)', () => {
    expect(ok(DEFAULT_CHART_DOCUMENT).origin).toBeUndefined();
  });
});

describe('origin 的字段级校验', () => {
  test('字符串字段类型不对 → malformed-source 并点名', () => {
    const result = parseDocument(valid({
      origin: { kind: 'file', importedAt: 1, appliedRevision: 0, version: 7 },
    }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('origin.version');
  });

  test('upstream 的类型不对 → malformed-source', () => {
    const notObject = parseDocument(valid({
      origin: { kind: 'file', importedAt: 1, appliedRevision: 0, upstream: 7 },
    }));
    expect(notObject.ok).toBe(false);

    const wrongKind = parseDocument(valid({
      origin: { kind: 'file', importedAt: 1, appliedRevision: 0, upstream: { kind: 'file' } },
    }));
    expect(wrongKind.ok).toBe(false);
    if (wrongKind.ok) return;
    expect(wrongKind.message).toContain('upstream.kind');

    const badField = parseDocument(valid({
      origin: { kind: 'file', importedAt: 1, appliedRevision: 0, upstream: { kind: 'cloud', version: 7 } },
    }));
    expect(badField.ok).toBe(false);
  });
});
