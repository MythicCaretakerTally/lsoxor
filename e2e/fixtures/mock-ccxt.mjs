/**
 * E2E 用的 mock ccxt:104 个交易所 id、公开行情、账户、订单生命周期都在本地。
 *
 * 只被 `DSH_INVEST_CCXT_MODULE` 指到时加载,生产路径永远走真 ccxt。目的只在让
 * 「点一遍界面」不依赖公网、API Key 或地区。
 */

const IDS = [
  'alpaca', 'apex', 'aster', 'backpack', 'bequant', 'bigone', 'binance', 'binancecoinm',
  'binanceus', 'binanceusdm', 'bingx', 'bit2c', 'bitbank', 'bitbns', 'bitfinex', 'bitflyer',
  'bitget', 'bithumb', 'bitopro', 'bitrue', 'bitso', 'bitstamp', 'bitteam', 'bittrade',
  'bitvavo', 'blockchaincom', 'blofin', 'btcbox', 'btcmarkets', 'btcturk', 'btse', 'bullish',
  'bybit', 'bybiteu', 'bybitid', 'bydfi', 'cex', 'coinbase', 'coinbaseexchange',
  'coinbaseinternational', 'coincheck', 'coinmate', 'coinone', 'coinsph', 'coinspot',
  'cryptocom', 'cryptomus', 'deepcoin', 'delta', 'deribit', 'derive', 'digifinex', 'dydx',
  'extended', 'fmfwio', 'foxbit', 'gate', 'gateeu', 'gemini', 'grvt', 'hashkey', 'hibachi',
  'hitbtc', 'hollaex', 'htx', 'hyperliquid', 'independentreserve', 'indodax', 'kraken',
  'krakenfutures', 'kucoin', 'kucoinfutures', 'latoken', 'lbank', 'lighter', 'luno', 'mercado',
  'mexc', 'modetrade', 'mudrex', 'myokx', 'nado', 'ndax', 'okx', 'okxus', 'onetrading', 'p2b',
  'pacifica', 'paradex', 'paymium', 'phemex', 'poloniex', 'polymarket', 'revolutx',
  'tokocrypto', 'toobit', 'upbit', 'weex', 'whitebit', 'woo', 'woofipro', 'xt', 'zaif', 'zebpay',
];

const TF_MS = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000,
};

const BASE_PRICE = { 'BTC/USDT': 60_000, 'ETH/USDT': 3_000, 'SOL/USDT': 150, 'DOGE/USDT': 0.12 };

/*
 * 成交后标记价上行的幅度。
 *
 * 真实交易所里成交价之后会随行情变动;固定价格下「买入 → 平仓」的收益恒为 0,
 * 收益那一屏就永远没有东西可断言。E2E 的 rsi 路径要证明「agent 赚到钱」这个
 * 环节,所以 mock 在买入成交后把标记价抬 10%(卖出不动)。这只影响本地替身,
 * 不改变生产路径。
 */
const FILL_MARK_RISE = 1.1;

/*
 * 每个「交易所 + Key」的现货账与标记价状态放在模块级。
 *
 * 执行器会在页面 resumed/重新 attach 时重建 ccxt 客户端；状态若挂在实例上，
 * 买入后的标记价上行会随旧实例一起丢掉，平仓又按原始价成交 —— 收益变成 0。
 * 模块级状态让同一 DSH 进程里重建的客户端看到同一本账。
 */
const SPOT_STATE = new Map();

function priceOf(symbol) {
  const base = symbol.toUpperCase();
  for (const [key, value] of Object.entries(BASE_PRICE)) {
    if (base.startsWith(key.split('/')[0] + '/')) return value;
  }
  return 100;
}

class MockExchange {
  constructor(id, config = {}) {
    this.id = id;
    this.config = config;
    this.has = {
      spot: true, swap: true, fetchOHLCV: true, sandbox: true, fetchBalance: true, fetchOrder: true,
      fetchOpenOrders: true, cancelOrder: true, fetchPositions: true,
      fetchFundingRate: true, createOrder: true, watchOrderBook: true,
    };
    this.timeframes = { '1m': 1, '5m': 1, '15m': 1, '30m': 1, '1h': 1, '4h': 1, '1d': 1 };
    this.requiredCredentials = { apiKey: true, secret: true };
    this.rateLimit = 100;
    this.precisionMode = 2;
    this.urls = { api: { public: `https://mock-${id}.ccxt.invalid/api` } };
    this.markets = undefined;
    this.orders = new Map();
    this.nextOrder = 1;
    /* 现货余额按成交变动:固定余额会让「买入后权益变了」这类故事无从断言。 */
    const stateKey = `${id}:${config.apiKey ?? ''}`;
    let state = SPOT_STATE.get(stateKey);
    if (state === undefined) {
      state = { balances: { USDT: 10_000 }, markRise: new Map() };
      SPOT_STATE.set(stateKey, state);
    }
    this.state = state;
  }

  async loadMarkets() {
    /*
     * Polymarket 的永续站以 pUSD 结算、价格按 USD 计(ccxt 的 settle 来自
     * `quote_asset`)。通用 mock 的 spot/USDT 表在这里是错的:curated 的
     * `ccxt.polymarket` 声明 `linear-pusd`,市场表不带 settle 就一行都匹配不上。
     */
    if (this.id === 'polymarket') {
      this.markets = {
        'SP500/USD:PUSD': {
          symbol: 'SP500/USD:PUSD', base: 'SP500', quote: 'USD', settle: 'PUSD',
          spot: false, contract: true, swap: true, linear: true, active: true,
          precision: { price: 1 }, limits: { amount: { min: 0.001 } },
        },
        'BTC/USD:PUSD': {
          symbol: 'BTC/USD:PUSD', base: 'BTC', quote: 'USD', settle: 'PUSD',
          spot: false, contract: true, swap: true, linear: true, active: true,
          precision: { price: 1 }, limits: { amount: { min: 0.001 } },
        },
      };
      return this.markets;
    }
    this.markets = {
      'BTC/USDT': { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true, active: true, precision: { price: 2 }, limits: { amount: { min: 0.0001 }, cost: { min: 10 } } },
      'ETH/USDT': { symbol: 'ETH/USDT', base: 'ETH', quote: 'USDT', spot: true, active: true, precision: { price: 2 }, limits: { amount: { min: 0.001 }, cost: { min: 10 } } },
      'SOL/USDT': { symbol: 'SOL/USDT', base: 'SOL', quote: 'USDT', spot: true, active: true, precision: { price: 2 } },
      'BTC/USDT:USDT': { symbol: 'BTC/USDT:USDT', base: 'BTC', quote: 'USDT', spot: false, contract: true, swap: true, active: true, precision: { price: 1 }, limits: { amount: { min: 0.001 } } },
      'ETH/USDT:USDT': { symbol: 'ETH/USDT:USDT', base: 'ETH', quote: 'USDT', spot: false, contract: true, swap: true, active: true, precision: { price: 2 } },
    };
    return this.markets;
  }

  setSandboxMode() {}

  amountToPrecision(_symbol, amount) { return String(amount); }
  priceToPrecision(_symbol, price) { return String(price); }

  /*
   * 从 `since` 开始生成一页（最多 500 根），而不是永远只给「现在往前 500 根」。
   *
   * 湖的下载要从 2019 年补到现在：只回最近一页的话，历史窗口全是空页，覆盖永远
   * 推进不到过去 —— E2E 里表现为「下载全部历史」一直重试。`since` 缺省时保持
   * 原来的形状（最近一页，图表故事依赖它）。
   */
  async fetchOHLCV(symbol, timeframe = '1h', since, limit = 200) {
    const step = TF_MS[timeframe] ?? 3_600_000;
    const page = Math.min(Number(limit) || 200, 500);
    const end = Math.floor(Date.now() / step) * step;
    /*
     * 和 ccxt 一致：给了 `since` 就从 `since` 取第一页，不能为了凑满一页把窗口
     * 往左挪。旧实现取 min(since, end - (page-1)*step)，湖补最后一截 tail 时
     * 收到的是 tail 之前的一整页，尾缺口永远补不上（矩阵的 1h multi-timeframe
     * 卡在 97%）。没给 since 才回最近一页。
     */
    const start = since === undefined ? end - (page - 1) * step : Math.floor(since / step) * step;
    const available = Math.max(0, Math.floor((end - start) / step) + 1);
    const count = Math.min(page, available);
    const base = priceOf(symbol);
    const rows = [];
    for (let index = 0; index < count; index += 1) {
      const time = start + index * step;
      const wave = Math.sin(index / 7) * 0.01;
      const open = base * (1 + wave);
      const close = base * (1 + Math.sin((index + 1) / 7) * 0.01);
      rows.push([time, open, Math.max(open, close) * 1.002, Math.min(open, close) * 0.998, close, 10 + index]);
    }
    return rows;
  }

  async fetchTicker(symbol) {
    const last = priceOf(symbol) * (this.state.markRise.get(symbol) ?? 1);
    return { symbol, last, close: last };
  }

  /**
   * 盘口：给「标的详情 → 盘口」用。固定按现价上下 0.1%/0.2%… 造五档，
   * `timestamp` 用当前时间，所以断言可以只认档位顺序/相对关系。
   */
  /**
   * 盘口推送：明盘口 tab 走的是 mux 的 `orderbook` 通道，不再是 HTTP detail depth。
   * 只回一帧，之后挂住（真实 `watchOrderBook` 也是长等待，不会每次立刻 resolve）。
   */
  async watchOrderBook(symbol, limit) {
    if (this.bookWatched === true) return new Promise(() => {});
    this.bookWatched = true;
    return this.fetchOrderBook(symbol, limit ?? 5);
  }

  async unwatchOrderBook() {}

  async fetchOrderBook(symbol, limit = 20) {
    const base = priceOf(symbol);
    const count = Math.max(1, Math.min(Number(limit) || 20, 20));
    const bids = [];
    const asks = [];
    for (let index = 0; index < count; index += 1) {
      const step = 0.001 * (index + 1);
      bids.push([Number((base * (1 - step)).toFixed(2)), 1 + index]);
      asks.push([Number((base * (1 + step)).toFixed(2)), 1 + index]);
    }
    return { symbol, bids, asks, timestamp: Date.now(), datetime: new Date().toISOString(), nonce: 1 };
  }

  async fetchBalance() {
    if (this.config.apiKey === undefined || this.config.apiKey === '') {
      throw new Error('AuthenticationError: apiKey is required');
    }
    /* 每次给一份拷贝:调用方就地改返回值不该改到替身自己的账。 */
    const total = { ...this.state.balances };
    return { total, free: { ...total }, used: { USDT: 0 } };
  }

  async createOrder(symbol, type, side, amount, price, params = {}) {
    /*
     * 真实 ccxt 会在下单前懒加载市场表；替身也必须这样。
     *
     * 执行器的客户端与发现阶段是两份实例：发现时 `loadMarkets` 过的市场表不会传到
     * 下单实例。不在这里补一次，`applyFill` 找不到 `market.spot`，成交后余额不变、
     * 标记价不动 —— 实盘会话的持仓与收益就永远是空的。
     */
    if (this.markets === undefined) await this.loadMarkets();
    const id = `mock-${this.nextOrder++}`;
    const filled = type === 'market' ? amount : 0;
    /* 市价成交用当前标记价（含买入后的上行），否则平仓永远按原始价成交、收益恒为 0。 */
    const mark = priceOf(symbol) * (this.state.markRise.get(symbol) ?? 1);
    const average = price ?? mark;
    const cost = filled * average;
    const fee = cost * 0.001;
    const order = {
      id, clientOrderId: params.clientOrderId ?? id, symbol, type, side,
      status: filled > 0 ? 'closed' : 'open', amount, filled,
      price: average, average, cost,
      fee: { cost: fee, currency: 'USDT' },
      timestamp: Date.now(),
    };
    this.orders.set(id, order);
    this.applyFill(symbol, side, filled, average, fee);
    return { ...order };
  }

  /**
   * 把一次现货成交记进余额,并让买入后的标记价上行。
   *
   * 只处理现货:永续的仓位由 `fetchPositions` 负责。卖出时不动标记价,
   * 这样「买入 → 平仓」的价差就是 mock 里唯一的收益来源。
   */
  applyFill(symbol, side, filled, price, fee) {
    if (!(filled > 0)) return;
    const market = this.markets?.[symbol];
    if (market?.spot !== true) return;
    const base = market.base;
    const quote = market.quote ?? 'USDT';
    const notional = filled * price;
    if (side === 'buy') {
      this.state.balances[quote] = (this.state.balances[quote] ?? 0) - notional - fee;
      this.state.balances[base] = (this.state.balances[base] ?? 0) + filled;
      this.state.markRise.set(symbol, FILL_MARK_RISE);
    } else {
      this.state.balances[quote] = (this.state.balances[quote] ?? 0) + notional - fee;
      this.state.balances[base] = (this.state.balances[base] ?? 0) - filled;
    }
  }

  async fetchOrder(id) {
    const found = this.orders.get(id);
    // 挂单在被撤/成交前必须保持 open;之前这里固定回 filled,导致 UI 永远没有挂单可撤。
    if (found === undefined) return { id, status: 'open', filled: 0, amount: 1, cost: 0 };
    return { ...found };
  }

  async fetchOpenOrders() {
    return [...this.orders.values()].filter((order) => order.status === 'open').map((order) => ({ ...order }));
  }

  async cancelOrder(id) {
    const found = this.orders.get(id);
    if (found !== undefined) found.status = 'canceled';
    return { ...(found ?? {}) };
  }

  async fetchPositions() {
    /*
     * 仓位从成交派生,不再塞一条固定的 BTC/USDT:USDT 多头。
     *
     * 那条固定仓位会让每条实盘故事一打开就显示 +200 的浮盈,既不来自 agent 的
     * 交易,也让「收益」那一步无法与下单建立因果。E2E 的收益路径只走现货。
     */
    return [];
  }

  async fetchFundingRate() {
    return { fundingRate: 0.0001, markPrice: 60_000, nextFundingTime: Date.now() + 8 * 3_600_000 };
  }
}

const table = { exchanges: IDS };
for (const id of IDS) {
  table[id] = class extends MockExchange {
    constructor(config) { super(id, config); }
  };
}

export default table;
export const exchanges = IDS;
