// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 期货 / 贵金属的 K 线身份表。
 *
 * 数据集（`sina:futures` / `sina:metals`）给的是报价，id 是页面认的那一个
 * （`au` / `gc` / `t`……）。K 线端点要的是**另一个**代码：
 *
 *  · 内盘（中金所 / 上期所 / 大商所 / 郑商所）走 `InnerFuturesNewService`，
 *    代码是 `AU0` / `T0` 这种「品种 + 主力连续」；
 *  · 外盘（纽约金、布伦特、A50、恒指期货……）走 `GlobalFuturesService`，
 *    代码是 `GC` / `OIL` / `CHA50CFD`。
 *
 * 两边都不是行情端点里的 `nf_` / `hf_` 前缀写法，所以不能靠字符串裁剪推出来
 * —— 一张显式的表，配一条「不在这张表里就不归这个 venue」的判据。
 *
 * @module dsh-invest-provider-sina/shared/futures
 */

/** 期货日线属于哪条上游服务。 */
export type SinaFuturesService = 'inner' | 'global';

/** 一个 id 的 K 线身份。 */
export interface SinaFuturesHistorySymbol {
  readonly service: SinaFuturesService;
  /** 上游 `symbol=` 的写法（不带 `nf_` / `hf_` 前缀）。 */
  readonly symbol: string;
  /** 标的搜索里的一行描述（上游没有可枚举的目录，名字只能在这里给）。 */
  readonly name: string;
  /** 标的搜索的资产类页签：商品归大宗商品，股指/国债归期货。 */
  readonly type: 'commodity' | 'futures';
}

/**
 * 行情页的 id → K 线代码。
 *
 * id 来自 `SINA_FUTURES_ASSETS` / `SINA_METALS_ASSETS`（查表不区分大小写，
 * 所以 `hsiF` / `nkF` 在这里写成小写键）；两张表的重复 id（`au` / `ag` / `gc` /
 * `si`）指向同一个代码，所以只写一份。
 *
 * 刻意**不含** `518880` / `161226`：那是场内 ETF，K 线归腾讯/东财的股票 venue，
 * 塞进期货 venue 会让一只基金以「期货」的身份出现在标的目录里。
 */
export const SINA_FUTURES_SYMBOLS: Readonly<Record<string, SinaFuturesHistorySymbol>> = Object.freeze({
  // 股指期货：外盘三个 + 中金所四个
  a50: { service: 'global', symbol: 'CHA50CFD', name: '富时中国 A50 期货', type: 'futures' },
  hsif: { service: 'global', symbol: 'HSI', name: '恒生指数期货', type: 'futures' },
  ym: { service: 'global', symbol: 'YM', name: '道琼斯期货', type: 'futures' },
  nkf: { service: 'global', symbol: 'NK', name: '日经 225 期货', type: 'futures' },
  if: { service: 'inner', symbol: 'IF0', name: '沪深 300 股指主连', type: 'futures' },
  ic: { service: 'inner', symbol: 'IC0', name: '中证 500 股指主连', type: 'futures' },
  ih: { service: 'inner', symbol: 'IH0', name: '上证 50 股指主连', type: 'futures' },
  im: { service: 'inner', symbol: 'IM0', name: '中证 1000 股指主连', type: 'futures' },
  // 中金所国债
  t: { service: 'inner', symbol: 'T0', name: '10 年期国债主连', type: 'futures' },
  tf: { service: 'inner', symbol: 'TF0', name: '5 年期国债主连', type: 'futures' },
  ts: { service: 'inner', symbol: 'TS0', name: '2 年期国债主连', type: 'futures' },
  tl: { service: 'inner', symbol: 'TL0', name: '30 年期国债主连', type: 'futures' },
  // 国内商品主连
  au: { service: 'inner', symbol: 'AU0', name: '沪金主连', type: 'commodity' },
  ag: { service: 'inner', symbol: 'AG0', name: '沪银主连', type: 'commodity' },
  cu: { service: 'inner', symbol: 'CU0', name: '沪铜主连', type: 'commodity' },
  rb: { service: 'inner', symbol: 'RB0', name: '螺纹钢主连', type: 'commodity' },
  i: { service: 'inner', symbol: 'I0', name: '铁矿石主连', type: 'commodity' },
  sc: { service: 'inner', symbol: 'SC0', name: '原油主连', type: 'commodity' },
  ru: { service: 'inner', symbol: 'RU0', name: '橡胶主连', type: 'commodity' },
  m: { service: 'inner', symbol: 'M0', name: '豆粕主连', type: 'commodity' },
  // 大商所其余主连
  p: { service: 'inner', symbol: 'P0', name: '棕榈油主连', type: 'commodity' },
  y: { service: 'inner', symbol: 'Y0', name: '豆油主连', type: 'commodity' },
  c: { service: 'inner', symbol: 'C0', name: '玉米主连', type: 'commodity' },
  cs: { service: 'inner', symbol: 'CS0', name: '玉米淀粉主连', type: 'commodity' },
  a: { service: 'inner', symbol: 'A0', name: '豆一主连', type: 'commodity' },
  b: { service: 'inner', symbol: 'B0', name: '豆二主连', type: 'commodity' },
  j: { service: 'inner', symbol: 'J0', name: '焦炭主连', type: 'commodity' },
  jm: { service: 'inner', symbol: 'JM0', name: '焦煤主连', type: 'commodity' },
  eg: { service: 'inner', symbol: 'EG0', name: '乙二醇主连', type: 'commodity' },
  pp: { service: 'inner', symbol: 'PP0', name: '聚丙烯主连', type: 'commodity' },
  l: { service: 'inner', symbol: 'L0', name: '塑料主连', type: 'commodity' },
  v: { service: 'inner', symbol: 'V0', name: 'PVC 主连', type: 'commodity' },
  jd: { service: 'inner', symbol: 'JD0', name: '鸡蛋主连', type: 'commodity' },
  lh: { service: 'inner', symbol: 'LH0', name: '生猪主连', type: 'commodity' },
  eb: { service: 'inner', symbol: 'EB0', name: '苯乙烯主连', type: 'commodity' },
  pg: { service: 'inner', symbol: 'PG0', name: '液化石油气主连', type: 'commodity' },
  // 郑商所主连
  ta: { service: 'inner', symbol: 'TA0', name: 'PTA 主连', type: 'commodity' },
  ma: { service: 'inner', symbol: 'MA0', name: '甲醇主连', type: 'commodity' },
  sr: { service: 'inner', symbol: 'SR0', name: '白糖主连', type: 'commodity' },
  cf: { service: 'inner', symbol: 'CF0', name: '棉花主连', type: 'commodity' },
  oi: { service: 'inner', symbol: 'OI0', name: '菜油主连', type: 'commodity' },
  rm: { service: 'inner', symbol: 'RM0', name: '菜粕主连', type: 'commodity' },
  pk: { service: 'inner', symbol: 'PK0', name: '花生主连', type: 'commodity' },
  ap: { service: 'inner', symbol: 'AP0', name: '苹果主连', type: 'commodity' },
  fg: { service: 'inner', symbol: 'FG0', name: '玻璃主连', type: 'commodity' },
  sa: { service: 'inner', symbol: 'SA0', name: '纯碱主连', type: 'commodity' },
  ur: { service: 'inner', symbol: 'UR0', name: '尿素主连', type: 'commodity' },
  pf: { service: 'inner', symbol: 'PF0', name: '短纤主连', type: 'commodity' },
  sm: { service: 'inner', symbol: 'SM0', name: '锰硅主连', type: 'commodity' },
  sf: { service: 'inner', symbol: 'SF0', name: '硅铁主连', type: 'commodity' },
  // 广期所主连（`si` 已被纽约白银占用）
  gsi: { service: 'inner', symbol: 'SI0', name: '工业硅主连', type: 'commodity' },
  lc: { service: 'inner', symbol: 'LC0', name: '碳酸锂主连', type: 'commodity' },
  ps: { service: 'inner', symbol: 'PS0', name: '多晶硅主连', type: 'commodity' },
  // 外盘商品与贵金属
  gc: { service: 'global', symbol: 'GC', name: '纽约黄金', type: 'commodity' },
  si: { service: 'global', symbol: 'SI', name: '纽约白银', type: 'commodity' },
  cl: { service: 'global', symbol: 'CL', name: 'WTI 原油', type: 'commodity' },
  oil: { service: 'global', symbol: 'OIL', name: '布伦特原油', type: 'commodity' },
  xau: { service: 'global', symbol: 'XAU', name: '伦敦金', type: 'commodity' },
  xag: { service: 'global', symbol: 'XAG', name: '伦敦银', type: 'commodity' },
});

/**
 * id → K 线身份。
 * @param id - 行情载荷里的稳定 id（大小写不敏感）。
 * @returns 身份；不是这张表里的品种时 undefined。
 */
export function sinaFuturesHistoryOf(id: string): SinaFuturesHistorySymbol | undefined {
  return SINA_FUTURES_SYMBOLS[id.trim().toLowerCase()];
}

/** 这个 ticker 是否归 `sina.futures` 管；manifest 的符号语法用它。 */
export function sinaFuturesAccepts(ticker: string): boolean {
  return sinaFuturesHistoryOf(ticker) !== undefined;
}
