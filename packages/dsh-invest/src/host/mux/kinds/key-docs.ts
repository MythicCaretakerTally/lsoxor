// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 订阅 key 的契约文档，交给动作面做 `subscribe` 的参数说明。
 *
 * key 的形状由这里的归一函数决定（`normalizeMarketKey` / `normalizeDatasetKey`），
 * 文档必须跟着同一份枚举走，否则 agent 只能靠试错摸出 `symbol` 而不是 `ticker`、
 * `margin` 只能是 linear/inverse 这些细节。
 *
 * @module dsh-invest/host/mux/kinds/key-docs
 */

import type { SubscriptionKeyDoc } from 'dsh-invest-executor';
import { MARKET_FAMILIES } from '../../../shared/invest/identity.ts';
import { MARKET_KIND_INFOS, MARKET_KIND_IDS } from './market.ts';

const CONTRACT_SCHEMA = {
  type: 'object',
  description: '合约条款；perp / future / option 家族必填',
  required: ['settle', 'margin'],
  properties: {
    settle: { type: 'string', description: '结算币，例如 USDT / BTC / cash' },
    margin: { type: 'string', enum: ['linear', 'inverse'], description: '保证金模式，不是 isolated/cross' },
    expiry: { type: 'integer', description: '到期时刻（epoch 毫秒）；future / option 必填' },
    strike: { type: 'number', description: '行权价；option 必填' },
    right: { type: 'string', enum: ['call', 'put'], description: '看涨/看跌；option 必填' },
  },
};

/** 行情通道共用的 key：`venue + symbol + timeframe`，家族按 venue 补。 */
const MARKET_KEY_SCHEMA = {
  type: 'object',
  required: ['venue', 'symbol', 'timeframe'],
  properties: {
    venue: { type: 'string', description: '数据源 id，例如 binance' },
    symbol: { type: 'string', description: '交易所自己的代码（不是 ticker），例如 NVDAUSDT' },
    timeframe: { type: 'string', description: '周期，接受 N+单位（例如 1h / 15m / 1d / 1y）与 Vela 写法（例如 60 / D）；1m 是分钟、1M 是月，y 是年' },
    family: {
      type: 'string',
      enum: [...MARKET_FAMILIES],
      description: '市场家族；缺省时按 venue 声明的市场补，多市场 venue 必须显式给',
    },
    contract: CONTRACT_SCHEMA,
    session: { type: 'string', enum: ['regular', 'extended'], description: '股票时段' },
    depth: { type: 'integer', description: '盘口档数' },
    limit: { type: 'integer', description: '一次推多少条' },
  },
};

const MARKET_EXAMPLE = {
  venue: 'binance',
  symbol: 'NVDAUSDT',
  timeframe: '1h',
  family: 'perp',
  contract: { settle: 'USDT', margin: 'linear' },
};

const DATASET_KEY_SCHEMA = {
  type: 'object',
  required: ['dataset'],
  properties: {
    dataset: { type: 'string', description: '<plugin>:<local> 形状的 dataset id' },
    params: { type: 'object', description: 'dataset 自己的参数' },
    scene: { type: 'boolean', description: 'true 表示这是场景 id（允许平面段）' },
  },
};

const DATASET_EXAMPLE = { dataset: 'dsh-invest:session-signals', params: { sessionId: 'es_xxx' } };

/**
 * 会话自己的账户通道。key 可以只给 `accountId`（省略 = 全部账户）；帧与
 * `executor.snapshot` 同形（AccountView / OrderView / PositionView / FillView）。
 *
 * 要订阅交易所某条连接的私有流（能看见别的账户），才用 venue/credential/symbol
 * 那一套 key —— 那一条走 broker，不在会话账本上。
 */
const ACCOUNT_KEY_SCHEMA = {
  type: 'object',
  properties: {
    accountId: { type: 'string', description: '只订阅这个账户；省略 = 会话的全部账户' },
  },
};

const ACCOUNT_EXAMPLE = {};

/** 没有专门契约的通道：key 由宿主决定，这里不猜。 */
function openKey(kind: string): SubscriptionKeyDoc {
  return {
    kind,
    title: `${kind} 的 key 由宿主决定，先按通道说明传`,
    schema: { type: 'object' },
    example: {},
  };
}

/**
 * 全部通道的 key 文档。
 * @returns 与 `KIND_IDS` 对齐的文档；未知通道兜底成开放对象。
 */
export function subscriptionKeyDocs(): SubscriptionKeyDoc[] {
  const docs: SubscriptionKeyDoc[] = MARKET_KIND_IDS.map((kind) => ({
    kind,
    title: MARKET_KIND_INFOS.find((info) => info.id === kind)?.title.zh ?? kind,
    schema: MARKET_KEY_SCHEMA,
    example: MARKET_EXAMPLE,
  }));
  docs.push({
    kind: 'dataset',
    title: 'dataset 订阅（表格/信号/列表类）',
    schema: DATASET_KEY_SCHEMA,
    example: DATASET_EXAMPLE,
  });
  for (const kind of ['balance', 'orders', 'positions', 'myTrades']) {
    docs.push({
      kind,
      title: `会话自己的 ${kind}；帧与 executor.snapshot 同形`,
      schema: ACCOUNT_KEY_SCHEMA,
      example: ACCOUNT_EXAMPLE,
    });
  }
  for (const kind of ['catalog', 'watchlist', 'alerts', 'quotes', 'portfolios', 'detail', 'exec-view', 'exec-journal', 'exec-equity']) {
    docs.push(openKey(kind));
  }
  return docs;
}
