// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * TradingView 自选列表解析:BOM/CRLF、引号、注释、未知交易所与坏行。
 *
 * 前缀只有一个真源：调用方给的 `/sources` 投影（id / aliases）。这里不传任何
 * 「缺省交易所表」——缺省表会让宿主没有的源也能「导入成功」，结果只是几行永远空白的
 * 价格。拿不到源时解析器返回 `sourcesUnavailable`，一行都不猜。
 *
 * `skipped` 的语义在这里钉死:空行、`#` 注释与表头不计数(它们不携带标的),
 * 其余每种「这一行没变成新标的」都算一次 —— 未知交易所、坏行、重复行。
 * `rejected` 同时给出每一行的原因，界面上「Added N; skipped M」之外还能告诉用户
 * 哪些前缀没被识别。
 */

import { describe, expect, it } from 'vitest';
import { parseTradingViewList, type TradingViewVenue } from '../../src/client/tradingview.ts';

/** `/sources` 投影的替身：id 与 aliases 是唯一的前缀真源。 */
const SOURCES: readonly TradingViewVenue[] = [
  { id: 'binance' },
  { id: 'coinbase' },
  { id: 'hyperliquid' },
  { id: 'fx' },
  // A 股的交易所前缀是 tencent 源声明的别名；不是客户端写死的映射。
  { id: 'tencent', aliases: ['SSE', 'SZSE', 'BSE'] },
];

describe('parseTradingViewList', () => {
  it('按 /sources 的 id/aliases 映射成宿主能报价的结构化标的', () => {
    const text = [
      'BINANCE:BTCUSDT',
      'COINBASE:ETH-USD',
      'HYPERLIQUID:BTC',
      'FX:EURUSD',
    ].join('\n');
    expect(parseTradingViewList(text, SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'coinbase', ticker: 'ETH-USD' }, { venue: 'hyperliquid', ticker: 'BTC' }, { venue: 'fx', ticker: 'EURUSD' }],
      skipped: 0,
    });
  });

  it('交易所大小写不敏感,ticker 统一大写', () => {
    expect(parseTradingViewList('binance:btcusdt\nCoinbase:eth-usd\nFx:eurusd', SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'coinbase', ticker: 'ETH-USD' }, { venue: 'fx', ticker: 'EURUSD' }],
      skipped: 0,
    });
  });

  it('兼容 UTF-8 BOM 与 CRLF', () => {
    expect(parseTradingViewList('\uFEFFBINANCE:BTCUSDT\r\nCOINBASE:ETH-USD\r\n', SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'coinbase', ticker: 'ETH-USD' }],
      skipped: 0,
    });
  });

  it('兼容单独 CR 的旧换行', () => {
    expect(parseTradingViewList('BINANCE:BTCUSDT\rHYPERLIQUID:BTC', SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'hyperliquid', ticker: 'BTC' }],
      skipped: 0,
    });
  });

  it('空输入与纯空白不抛错', () => {
    expect(parseTradingViewList('', SOURCES)).toMatchObject({ items: [], skipped: 0 });
    expect(parseTradingViewList('\n\r\n \t \n', SOURCES)).toMatchObject({ items: [], skipped: 0 });
  });

  it('空行、# 注释与表头都不算跳过', () => {
    const text = [
      '',
      '### My crypto list',
      '# 导出于 2026-10-19',
      '  # 缩进的注释也是注释',
      'BINANCE:BTCUSDT',
      '',
      '### Majors',
      'COINBASE:ETH-USD',
      '',
    ].join('\n');
    expect(parseTradingViewList(text, SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'coinbase', ticker: 'ETH-USD' }],
      skipped: 0,
    });
  });

  it('去掉整行的引号,也接受带名字的 CSV 行', () => {
    const text = [
      '"BINANCE:BTCUSDT"',
      "'COINBASE:ETH-USD'",
      '"HYPERLIQUID:BTC",BTC',
      'FX:EURUSD,Euro',
    ].join('\n');
    expect(parseTradingViewList(text, SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'coinbase', ticker: 'ETH-USD' }, { venue: 'hyperliquid', ticker: 'BTC' }, { venue: 'fx', ticker: 'EURUSD' }],
      skipped: 0,
    });
  });

  it('CSV 表头(首列 Symbol)被忽略,不计入跳过', () => {
    expect(parseTradingViewList('Symbol,Name\n"BINANCE:BTCUSDT",Bitcoin', SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }],
      skipped: 0,
    });
  });

  it('保留文件里的顺序', () => {
    expect(parseTradingViewList('FX:EURUSD\nBINANCE:BTCUSDT\nCOINBASE:ETH-USD', SOURCES)).toMatchObject({
      items: [{ venue: 'fx', ticker: 'EURUSD' }, { venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'coinbase', ticker: 'ETH-USD' }],
      skipped: 0,
    });
  });

  it('重复行只留第一条,多出来的每次计一次跳过', () => {
    expect(parseTradingViewList('BINANCE:BTCUSDT\nbinance:btcusdt\nBINANCE:BTCUSDT', SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }],
      skipped: 2,
      rejected: [
        { line: 2, cell: 'binance:btcusdt', reason: 'duplicate' },
        { line: 3, cell: 'BINANCE:BTCUSDT', reason: 'duplicate' },
      ],
    });
  });

  it('表外新 provider 只要在 /sources 里声明 id 就能用', () => {
    // NASDAQ 不在任何客户端表里；能解析是因为源自己声明了它。
    expect(parseTradingViewList('NASDAQ:AAPL\nFMP:MSFT', [
      { id: 'nasdaq' },
      { id: 'fmp', aliases: ['FMP'] },
    ])).toMatchObject({
      items: [{ venue: 'nasdaq', ticker: 'AAPL' }, { venue: 'fmp', ticker: 'MSFT' }],
      skipped: 0,
    });
  });

  it('alias 与 id 一样能把前缀解析到规范 venue', () => {
    expect(parseTradingViewList('SSE:600519\nSZSE:000001\nBSE:430047', SOURCES)).toMatchObject({
      items: [{ venue: 'tencent', ticker: '600519' }, { venue: 'tencent', ticker: '000001' }, { venue: 'tencent', ticker: '430047' }],
      skipped: 0,
    });
  });

  it('真实 workbench /sources：sse/szse/tencent 同前缀时按 ticker 分流', () => {
    // 这是 workbench 的实际形状：sse/szse 用 id 占了 SSE/SZSE，tencent 用 aliases
    // 声明同一组前缀。ETF 代码必须归交易所自己的源，其余归 tencent。
    expect(parseTradingViewList(
      'SSE:510050\nSSE:600519\nSZSE:159915\nSZSE:000001\nBSE:430047',
      [
        { id: 'binance' },
        { id: 'sse' },
        { id: 'szse' },
        { id: 'tencent', aliases: ['SSE', 'SZSE', 'BSE'] },
      ],
    )).toMatchObject({
      items: [{ venue: 'sse', ticker: '510050' }, { venue: 'tencent', ticker: '600519' }, { venue: 'szse', ticker: '159915' }, { venue: 'tencent', ticker: '000001' }, { venue: 'tencent', ticker: '430047' }],
      skipped: 0,
    });
  });

  it('未知前缀被拒绝,原因与前缀都可读', () => {
    expect(parseTradingViewList('UNKNOWN:AAPL', [{ id: 'nasdaq' }])).toMatchObject({
      items: [],
      skipped: 1,
      rejected: [{ line: 1, cell: 'UNKNOWN:AAPL', reason: 'unknown-venue', prefix: 'UNKNOWN' }],
    });
  });

  it('没有 /sources 时不猜:返回 sourcesUnavailable,一行都不解析', () => {
    expect(parseTradingViewList('BINANCE:BTCUSDT\nNASDAQ:AAPL')).toMatchObject({
      items: [],
      skipped: 2,
      sourcesUnavailable: true,
    });
  });

  it('坏行逐行计一次跳过', () => {
    const text = [
      'BINANCE', // 没有交易所前缀
      ':BTCUSDT', // 交易所为空
      'BINANCE:', // ticker 为空
      'BINANCE:BTC USDT', // ticker 里有空格
      'BINANCE:BTC:USDT', // 第二个冒号
      'UNKNOWN:BTCUSDT', // 未知交易所
      '"BINANCE:BTCUSDT', // 引号没闭合
      '  BINANCE : BTCUSDT  ', // 空格只是格式,不是坏行
    ].join('\n');
    const parsed = parseTradingViewList(text, SOURCES);
    expect(parsed.items).toMatchObject([{ venue: 'binance', ticker: 'BTCUSDT' }]);
    expect(parsed.skipped).toBe(7);
    expect(parsed.rejected?.map((one) => one.reason)).toMatchObject([
      'missing-venue',
      'missing-venue',
      'bad-ticker',
      'bad-ticker',
      'bad-ticker',
      'unknown-venue',
      'unreadable',
    ]);
  });

  it('单元格里的首尾空白被吃掉', () => {
    expect(parseTradingViewList('  BINANCE : BTCUSDT  \n\tCOINBASE:ETH-USD\t', SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'coinbase', ticker: 'ETH-USD' }],
      skipped: 0,
    });
  });

  it('TSV 的第二列不参与解析', () => {
    expect(parseTradingViewList('BINANCE:BTCUSDT\tBitcoin\nFX:EURUSD\tEuro', SOURCES)).toMatchObject({
      items: [{ venue: 'binance', ticker: 'BTCUSDT' }, { venue: 'fx', ticker: 'EURUSD' }],
      skipped: 0,
    });
  });
});
