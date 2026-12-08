/**
 * 存储层(声明 / 校验 / 自检)的单测。
 *
 * 测什么、不测什么:
 * - **测**契约里写下来的性质:键必须无歧义且字符集合法、可选字段缺席要**保持缺席**、
 *   `per-record` 的键约束、以及"校验器与类型不同步必须被抓到"这条自检本身;
 * - **不测**具体错误文案的所有形态,只测"该炸的地方炸了、消息里指得出哪个字段"——
 *   文案是给人看的,钉死它只会让每次改文案都改测试。
 */

import { describe, expect, it } from 'vitest';
import { epochMs } from '../../src/shared/market/time.ts';
import { instrumentId } from '../../src/shared/market/ids.ts';
import {
  INVEST_DOMAIN,
  INVEST_DOMAIN_NAME,
  RECORD_KEY_RE,
  UNIT_NAME_RE,
  assertDomainSpec,
  bool,
  deepEqual,
  defineInvestDomain,
  epoch,
  fill,
  fillKey,
  fromRecordKey,
  holdingKey,
  int,
  listOf,
  nonEmptyStr,
  num,
  oneOf,
  optionalOf,
  providerConfig,
  providerKey,
  record,
  recordKey,
  selfCheckDomain,
  str,
  table,
  toRecordKey,
  watchlistEntry,
  watchlistKey,
  type InvestDomainSpec,
  type InvestTableSpec,
  type Check,
} from '../../src/host/storage/index.ts';

/** 表名。`defineInvestDomain` 会把字面量收窄,于是这里能列出真实存在的表。 */
type TableName = keyof typeof INVEST_DOMAIN.tables;

/** 取一张表;不存在就抛(避免用非空断言掩盖失败)。 */
function tableOf(name: TableName): InvestTableSpec {
  return INVEST_DOMAIN.tables[name];
}

describe('校验器', () => {
  it('字符串:允许空串,拒绝非字符串', () => {
    expect(str('')).toBe('');
    expect(str('x')).toBe('x');
    expect(() => str(1)).toThrow('期望字符串');
  });

  it('非空字符串:空串要被单独拒绝', () => {
    expect(nonEmptyStr('x')).toBe('x');
    expect(() => nonEmptyStr('')).toThrow('期望非空字符串');
  });

  it('数:拒绝 NaN 与 Infinity —— 它们会静默污染后续所有区间判断', () => {
    expect(num(1.5)).toBe(1.5);
    expect(() => num(Number.NaN)).toThrow('期望有限数');
    expect(() => num(Number.POSITIVE_INFINITY)).toThrow('期望有限数');
    expect(() => num('1')).toThrow('期望有限数');
  });

  it('非负整数:数量与序号不接受小数或负数', () => {
    expect(int(0)).toBe(0);
    expect(() => int(1.5)).toThrow('期望非负整数');
    expect(() => int(-1)).toThrow('期望非负整数');
  });

  it('布尔', () => {
    expect(bool(true)).toBe(true);
    expect(() => bool('true')).toThrow('期望布尔');
  });

  it('时间戳走共享的 epochMs,存储与业务用同一个定义', () => {
    expect(epoch(1_000)).toBe(1_000);
    expect(() => epoch(Number.NaN)).toThrow('期望有限数');
  });

  it('枚举:未知取值必须炸,不许落进默认分支', () => {
    const side = oneOf(['buy', 'sell']);
    expect(side('buy')).toBe('buy');
    expect(() => side('hold')).toThrow('buy | sell');
  });

  it('可选:只认 undefined,null 不是"空"', () => {
    const maybe = optionalOf(nonEmptyStr);
    expect(maybe(undefined)).toBeUndefined();
    expect(maybe('x')).toBe('x');
    expect(() => maybe(null)).toThrow('期望字符串');
  });

  it('数组:逐元素校验', () => {
    const list = listOf(num);
    expect(list([1, 2])).toEqual([1, 2]);
    expect(() => list('1')).toThrow('期望数组');
    expect(() => list([1, 'x'])).toThrow('期望有限数');
  });

  it('对象:未知键被丢掉,报错要指名是哪个字段', () => {
    interface Row { readonly a: string; readonly b?: number }
    const row = record<Row>({ a: nonEmptyStr, b: optionalOf(num) });
    expect(row({ a: 'x', b: 1, extra: 'dropped' })).toEqual({ a: 'x', b: 1 });
    expect(() => row('x')).toThrow('期望对象');
    expect(() => row({})).toThrow('字段 a');
    // 字段校验器抛非 Error 时,消息仍要指出是哪个字段(否则排查会退化成一堆 undefined)。
    const hostile = record<{ a: string }>({ a: () => { throw 'boom'; } });
    expect(() => hostile({ a: 'x' })).toThrow('字段 a: boom');
  });

  it('可选字段缺席时必须保持缺席 —— 否则"解析一遍"会改变对象形状', () => {
    interface Row { readonly a: string; readonly b?: number }
    const row = record<Row>({ a: nonEmptyStr, b: optionalOf(num) });
    const parsed = row({ a: 'x' });
    expect(Object.keys(parsed)).toEqual(['a']);
    expect(deepEqual(parsed, { a: 'x' })).toBe(true);
  });
});

describe('深比较', () => {
  it('同值/不同值', () => {
    expect(deepEqual(1, 1)).toBe(true);
    expect(deepEqual(1, 2)).toBe(false);
    expect(deepEqual('a', 'a')).toBe(true);
  });

  it('数组:长度与逐元素', () => {
    expect(deepEqual([1, 2], [1, 2])).toBe(true);
    expect(deepEqual([1], [1, 2])).toBe(false);
    expect(deepEqual([1], 1)).toBe(false);
    expect(deepEqual(1, [1])).toBe(false);
  });

  it('对象:键集合与值(嵌套也递归)', () => {
    expect(deepEqual({ a: 1, b: { c: 2 } }, { a: 1, b: { c: 2 } })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
    expect(deepEqual({ a: 1 }, [1])).toBe(false);
    // 键顺序无关 —— 一个对键顺序敏感的自检会自己制造假警报。
    expect(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
  });
});

describe('记录键', () => {
  it('复合键无歧义:分隔符出现在段里也不会撞键', () => {
    // 用 '@' 直接拼接的话,这两组会得到同一个字符串 —— 于是两条记录互相覆盖。
    expect(toRecordKey('a@b', 'c')).not.toBe(toRecordKey('a', 'b@c'));
    expect(fromRecordKey(toRecordKey('a@b', 'c'))).toEqual(['a@b', 'c']);
  });

  it('编码后的键一定落在 per-record 允许的字符集里', () => {
    for (const key of [
      watchlistKey(instrumentId('inst-1'), 'SSE'),
      holdingKey(instrumentId('inst-1'), 'HKEX'),
      fillKey('2026-01-02T03:04:05Z#1'),
      providerKey('builtin:public-quote'),
    ]) {
      expect(RECORD_KEY_RE.test(key)).toBe(true);
    }
  });

  it('键的字符集校验:非法键在写之前就被拒,而不是等后端拒绝', () => {
    expect(recordKey('a-b_c1')).toBe('a-b_c1');
    expect(() => recordKey('a/b')).toThrow('必须匹配');
    expect(() => recordKey('')).toThrow('期望非空字符串');
  });

  it('四类键互不相同,fill 与 provider 不会因为同名而共用一格', () => {
    const instrument = instrumentId('inst-1');
    const keys = new Set([
      watchlistKey(instrument, 'SSE'),
      holdingKey(instrument, 'SSE'),
      fillKey('inst-1'),
      providerKey('inst-1'),
    ]);
    expect(keys.size).toBe(4);
    // 同一标的在不同市场是两条自选。
    expect(watchlistKey(instrument, 'SSE')).not.toBe(watchlistKey(instrument, 'HKEX'));
  });
});

describe('domain 声明', () => {
  /** 一张最简表,给声明校验的用例复用(名字避开导出的 `table`,免得遮蔽)。 */
  function minimalTable(): InvestTableSpec {
    return { valueSchema: nonEmptyStr, probe: 'probe' };
  }

  /** 一份最简声明。 */
  function spec(patch: Partial<InvestDomainSpec> = {}): InvestDomainSpec {
    return { name: 'dsh_probe', version: 1, tables: { items: minimalTable() }, ...patch };
  }

  it('合法声明原样返回', () => {
    const declared = spec();
    expect(defineInvestDomain(declared)).toBe(declared);
  });

  it('domain 名必须匹配 UNIT_NAME_RE(它同时是文件名/SQL 标识符的一段)', () => {
    expect(UNIT_NAME_RE.test(INVEST_DOMAIN_NAME)).toBe(true);
    expect(() => defineInvestDomain(spec({ name: 'Dsh-Probe' }))).toThrow('必须匹配');
  });

  it('版本必须是非负整数', () => {
    expect(() => defineInvestDomain(spec({ version: 1.5 }))).toThrow('必须是非负整数');
    expect(() => defineInvestDomain(spec({ version: -1 }))).toThrow('必须是非负整数');
  });

  it('compatibleVersions 必须小于当前版本 —— 否则等于声明"当前版本也兼容自己"', () => {
    expect(defineInvestDomain(spec({ version: 3, compatibleVersions: [1, 2] })).version).toBe(3);
    expect(() => defineInvestDomain(spec({ version: 3, compatibleVersions: [3] }))).toThrow('小于 3');
    expect(() => defineInvestDomain(spec({ version: 3, compatibleVersions: [-1] }))).toThrow('小于 3');
  });

  it('枚举字段的非法取值必须炸', () => {
    const badLayout = { ...spec(), layout: 'spread' } as unknown as InvestDomainSpec;
    expect(() => defineInvestDomain(badLayout)).toThrow("'single' 或 'per-record'");
    const badPolicy = { ...spec(), invalidRecords: 'skip' } as unknown as InvestDomainSpec;
    expect(() => defineInvestDomain(badPolicy)).toThrow("'backup-and-skip'");
  });

  it('至少要有一张表:空 domain 一定是写错了', () => {
    expect(() => defineInvestDomain(spec({ tables: {} }))).toThrow('至少要声明一张表');
  });

  it('表名与 domain 名受同一条约束', () => {
    expect(() => defineInvestDomain(spec({ tables: { Items: minimalTable() } }))).toThrow('表名');
  });

  it('每张表必须声明 probe —— 没有它,字段被静默丢弃时无人发现', () => {
    const noProbe = { name: 'dsh_probe', version: 1, tables: { items: { valueSchema: nonEmptyStr } } } as unknown as InvestDomainSpec;
    expect(() => defineInvestDomain(noProbe)).toThrow('必须声明 probe');
  });

  it('table() 只是把校验器与 probe 装在一起', () => {
    const declared = table<'items', string>(nonEmptyStr, 'probe');
    expect(declared.valueSchema('x')).toBe('x');
    expect(declared.probe).toBe('probe');
  });
});

describe('往返自检', () => {
  it('核心的声明通过自检,四张表都在', () => {
    expect(selfCheckDomain(INVEST_DOMAIN)).toEqual([]);
    expect(assertDomainSpec(INVEST_DOMAIN)).toBeUndefined();
    expect(Object.keys(INVEST_DOMAIN.tables).sort()).toEqual([
      'fills', 'holdings', 'providers', 'watchlist',
    ]);
    expect(INVEST_DOMAIN.layout).toBe('per-record');
    expect(INVEST_DOMAIN.version).toBe(1);
    expect(INVEST_DOMAIN.name).toBe('dsh_invest');
  });

  it('每张表的 probe 都能原样往返一次', () => {
    for (const [name, entry] of Object.entries(INVEST_DOMAIN.tables)) {
      expect(deepEqual(entry.valueSchema(entry.probe), entry.probe), `表 ${name}`).toBe(true);
    }
  });

  it('校验器少一个字段时自检必须报出来 —— 这是它存在的全部理由', () => {
    // 故意写一个"漏掉 b"的校验器,而 probe 里 b 是有值的。
    interface Row { readonly a: string; readonly b: string }
    const leaky: Check<Row> = (raw) => ({ a: nonEmptyStr((raw as { a: unknown }).a), b: '' });
    const broken: InvestDomainSpec = {
      name: 'dsh_probe',
      version: 1,
      tables: { items: table<'items', Row>(leaky, { a: 'x', b: 'y' }) },
    };
    const problems = selfCheckDomain(broken);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("表 'items'");
    expect(() => assertDomainSpec(broken)).toThrow('自检失败');
  });
});

describe('记录形状', () => {
  it('四张表的记录都能从它们的 probe 原样校验通过', () => {
    expect(deepEqual(tableOf('watchlist').valueSchema(tableOf('watchlist').probe), tableOf('watchlist').probe)).toBe(true);
    expect(deepEqual(tableOf('fills').valueSchema(tableOf('fills').probe), tableOf('fills').probe)).toBe(true);
    expect(deepEqual(tableOf('holdings').valueSchema(tableOf('holdings').probe), tableOf('holdings').probe)).toBe(true);
    expect(deepEqual(tableOf('providers').valueSchema(tableOf('providers').probe), tableOf('providers').probe)).toBe(true);
  });

  it('自选:序号不允许负数,标的 id 不允许空', () => {
    const probe = tableOf('watchlist').probe as Record<string, unknown>;
    expect(() => watchlistEntry({ ...probe, order: -1 })).toThrow('字段 order');
    expect(() => watchlistEntry({ ...probe, instrumentId: '' })).toThrow('字段 instrumentId');
  });

  it('成交:买卖方向是封闭集合,备注允许空串', () => {
    const probe = tableOf('fills').probe as Record<string, unknown>;
    expect(() => fill({ ...probe, side: 'hold' })).toThrow('字段 side');
    expect(fill({ ...probe, note: '' })).toMatchObject({ note: '' });
  });

  it('持仓:流水代次必须是非负整数 —— 它是判断"要不要重算"的依据', () => {
    const probe = tableOf('holdings').probe as Record<string, unknown>;
    expect(() => tableOf('holdings').valueSchema({ ...probe, derivedFromRevision: 1.5 })).toThrow('derivedFromRevision');
  });

  it('数据源配置:可选字段缺席时保持缺席,带 `:` 的 id 由键编码承接', () => {
    const bare = { id: 'user:mine', kind: 'user-http', enabled: false };
    expect(providerConfig(bare)).toEqual(bare);
    expect(() => providerConfig({ ...bare, enabled: 'yes' })).toThrow('字段 enabled');
    expect(() => providerConfig({ ...bare, kind: 'broker-x' })).toThrow('字段 kind');
  });

  it('金额类记录都带币种 —— 跨币种换汇必须有一个落点', () => {
    const fillProbe = tableOf('fills').probe as Record<string, unknown>;
    expect(() => fill({ ...fillProbe, currency: '' })).toThrow('字段 currency');
    const holdingProbe = tableOf('holdings').probe as Record<string, unknown>;
    expect(() => tableOf('holdings').valueSchema({ ...holdingProbe, currency: '' })).toThrow('字段 currency');
  });

  it('时间字段走共享时间戳定义', () => {
    const probe = tableOf('watchlist').probe as Record<string, unknown>;
    expect(() => watchlistEntry({ ...probe, addedAt: 'now' })).toThrow('字段 addedAt');
    expect(watchlistEntry({ ...probe, addedAt: epochMs(1_700_000_000_000) })).toMatchObject({ addedAt: 1_700_000_000_000 });
  });
});
