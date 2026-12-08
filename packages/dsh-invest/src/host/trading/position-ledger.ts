/**
 * `position.csv`：每个采样时刻的持仓快照 + 一行 Cash。
 *
 * 这里**不存权益序列**：权益由读侧用现货市值 / 期货保证金+浮盈恢复。
 * CSV 里的 `收盘价/市值/总资产` 是写入那一刻的计算结果，给人复核用；读侧仍可
 * 用行情缓存重算，避免把某一刻的快照当成整条曲线的事实。
 *
 * @module dsh-invest/host/trading/position-ledger
 */

import type { HoldingView } from '../../shared/trading/index.ts';
import { instrumentKeyOf } from '../../shared/trading/types.ts';
import type { FileStore } from './file-store.ts';
import { csvNumber, csvPercent, csvTime, encodeCsv, parseCsv, parseCsvTime, type CsvRow } from './csv.ts';

/** CSV 表头，顺序就是字段顺序。 */
export const POSITION_HEADERS = [
  '日期', '品种', '标的', 'venue', '市场', '多空', '数量', '可用数量', '收盘价/结算价', '市值/价值',
  '盈亏/逐笔浮盈', '开仓均价', '持仓均价（期货）', '保证金', '当日盈亏', '今手数',
  '盈亏占比', '总资产', '仓位占比', '现金口径',
] as const;

/** 台账里的持仓:除了 HoldingView,还带 CSV 读回的保证金。 */
export interface LedgerPosition extends HoldingView {
  readonly margin?: number;
}

/** 一次持仓快照。 */
export interface PositionSnapshot {
  readonly at: number;
  readonly cash: number;
  readonly positions: readonly LedgerPosition[];
  /** 账户级建议杠杆；逐仓位的 leverage 优先。 */
  readonly leverage?: number;
  /** 账户权益(执行器给的总资产);有它时 total 以它为准。 */
  readonly equity?: number;
}

/** 读侧恢复出的一行权益。 */
export interface EquityRecord {
  readonly at: number;
  readonly equity: number;
  readonly cash: number;
  readonly positionsValue: number;
}

/** 读侧接口。 */
export interface PositionLedger {
  /** 建表头(不存在时);重复调用安全。 */
  initialize(): Promise<void>;
  /** 追加一次快照:每个持仓一行 + 一行 Cash。 */
  append(snapshot: PositionSnapshot): Promise<number>;
  /** 读回快照(按时间升序;同一时刻以后写的为准)。 */
  readSnapshots(): Promise<readonly PositionSnapshot[]>;
  /** 读回「按 CSV 里记录的价格」算出的权益点,供兼容旧读取面。 */
  readEquity(): Promise<readonly EquityRecord[]>;
  /** 快照数(用于 checkpoint 的 lastSeq)。 */
  lastSeq(): Promise<number>;
}

/** 品种分类:当前交易面只覆盖加密货币。 */
function assetClassOf(_ticker: string): string {
  return '加密货币';
}

/** 内部 `BTC/USDT` → 台账 `BTCUSDT`。 */
export function compactInstrument(ticker: string): string {
  return ticker.replace('/', '');
}

/** 台账 `BTCUSDT` → 内部 `BTC/USDT`;没有可识别报价后缀时原样返回。 */
export function expandInstrument(symbol: string): string {
  if (symbol.includes('/')) return symbol;
  const match = /^(.*?)(USDT|USDC|BUSD|USD)$/.exec(symbol);
  return match === null || match[1] === '' ? symbol : `${match[1]}/${match[2]}`;
}

/** 从 CSV 字段读数字;`-`/空/非有限数都是 undefined。 */
function numberOf(value: string | undefined): number | undefined {
  if (value === undefined || value === '' || value === '-') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 错误码。 */
function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined;
}

/**
 * 造一个 position.csv 台账。
 * @param options - 文件存储与相对路径。
 * @returns 台账。
 */
export function createPositionLedger(options: { readonly store: FileStore; readonly path: string }): PositionLedger {
  const { store, path } = options;
  let queue: Promise<unknown> = Promise.resolve();
  let cached: readonly PositionSnapshot[] | undefined;

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task);
    queue = next.then(() => undefined, () => undefined);
    return next;
  };

  async function text(): Promise<string | undefined> {
    try {
      return await store.readText(path);
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    }
  }

  /**
   * 一个持仓对权益的贡献。
   *
   * 现货是市值;期货账户的 cash 是**钱包余额**(已包含保证金),所以权益只加
   * 浮盈,保证金只用于展示和仓位占比,不能再加一次。
   * @param position - 台账持仓。
   * @param fallbackLeverage - 运行时的账户杠杆。
   * @returns 价格/市值/浮盈/保证金/权益贡献。
   */
  function valueOf(position: LedgerPosition, fallbackLeverage?: number): { price: number; value: number; pnl: number; margin?: number; equity: number } {
    const price = Number.isFinite(position.markPrice) ? position.markPrice : position.avgPrice;
    const value = position.qty * price;
    const pnl = (price - position.avgPrice) * position.qty;
    const leverage = position.leverage ?? fallbackLeverage;
    const margin = position.margin ?? (leverage !== undefined && leverage > 0 ? Math.abs(value) / leverage : undefined);
    return { price, value, pnl, ...(margin === undefined ? {} : { margin }), equity: margin === undefined ? value : margin + pnl };
  }

  /** 运行时快照的 cash 是钱包余额;写 CSV 前换成可用现金(钱包 - 保证金)。 */
  function freeCashOf(snapshot: PositionSnapshot): number {
    const contributions = snapshot.positions.reduce((sum, position) => sum + valueOf(position, snapshot.leverage).equity, 0);
    if (snapshot.equity !== undefined) return snapshot.equity - contributions;
    const margins = snapshot.positions.reduce((sum, position) => {
      const margin = valueOf(position, snapshot.leverage).margin;
      return sum + (margin === undefined ? 0 : Math.abs(margin));
    }, 0);
    return snapshot.cash - margins;
  }

  /**
   * 两个快照的**持仓**是否一样。
   *
   * 不比较 cash、mark、保证金:这三个都会随行情/手续费变,但仓位没变。仓位不变时
   * 曲线应该用行情 + 持仓重算,台账最多保留两帧,后续只更新第二帧的 cash,不再
   * 追加行。
   */
  function samePositions(left: PositionSnapshot, right: PositionSnapshot): boolean {
    if (left.positions.length !== right.positions.length) return false;
    const key = (position: LedgerPosition): string => [
      instrumentKeyOf(position.instrument),
      String(position.qty),
      String(position.avgPrice),
    ].join('|');
    const leftKeys = left.positions.map(key).sort();
    const rightKeys = right.positions.map(key).sort();
    return leftKeys.every((value, index) => value === rightKeys[index]);
  }

  function rowsOf(snapshot: PositionSnapshot): CsvRow[] {
    const contributions = snapshot.positions.reduce((sum, position) => sum + valueOf(position, snapshot.leverage).equity, 0);
    // 快照自己带 equity(执行器总资产)时以它为准;否则 cash 已是可用现金。
    const total = snapshot.equity ?? snapshot.cash + contributions;
    const freeCash = total - contributions;
    const time = csvTime(snapshot.at);
    const rows: CsvRow[] = snapshot.positions.map((position) => {
      const { price, value, pnl, margin } = valueOf(position, snapshot.leverage);
      const exposure = margin ?? Math.abs(value);
      return [
        time,
        assetClassOf(position.instrument.ticker),
        compactInstrument(position.instrument.ticker),
        position.instrument.venue,
        position.instrument.market ?? '-',
        position.qty > 0 ? '多' : position.qty < 0 ? '空' : '-',
        csvNumber(position.qty),
        csvNumber(Math.abs(position.qty)),
        csvNumber(price),
        csvNumber(value),
        csvNumber(pnl),
        csvNumber(position.avgPrice),
        margin !== undefined ? csvNumber(position.avgPrice) : '-',
        margin === undefined ? '-' : csvNumber(margin),
        '-',
        csvNumber(Math.abs(position.qty)),
        total === 0 ? '-' : csvPercent((pnl / total) * 100),
        csvNumber(total),
        total === 0 ? '-' : csvPercent((exposure / total) * 100),
        '可用',
      ];
    });
    // Cash 行让「总资产」在每一行都可复核,也让人能直接从文件里看出账本结构。
    rows.push([
      time, '', 'Cash', '', '', '', '', '', '', csvNumber(freeCash), '', '', '', '', '', '', '', csvNumber(total), '0%', '可用',
    ]);
    return rows;
  }

  async function readNow(): Promise<readonly PositionSnapshot[]> {
        if (cached !== undefined) return cached;
        const byAt = new Map<number, PositionSnapshot>();
        const content = await text();
        if (content === undefined || content.trim() === '') {
          cached = [];
          return cached;
        }
        const rows = parseCsv(content);
        if (rows.length === 0) {
          cached = [];
          return cached;
        }
        const header = rows[0]!;
        if (header.length < 19 || header[2] !== '标的' || !header.includes('总资产')) {
          throw new Error('journal corrupt: position.csv header');
        }
        const index = (name: string): number => header.indexOf(name);
        const atIndex = index('日期');
        const symbolIndex = index('标的');
        const venueIndex = index('venue');
        const marketIndex = index('市场');
        const qtyIndex = index('数量');
        const priceIndex = index('收盘价/结算价');
        const avgIndex = index('开仓均价');
        const cashIndex = index('市值/价值');
        const marginIndex = index('保证金');
        const totalIndex = index('总资产');
        const basisIndex = index('现金口径');
        if ([atIndex, symbolIndex, venueIndex, marketIndex, qtyIndex, priceIndex, avgIndex, cashIndex, totalIndex].some((value) => value < 0)) {
          throw new Error('journal corrupt: position.csv column');
        }
        for (const row of rows.slice(1)) {
          const at = parseCsvTime(row[atIndex] ?? '');
          if (at === undefined) continue;
          const symbol = row[symbolIndex] ?? '';
          const qty = numberOf(row[qtyIndex]);
          if (symbol === 'Cash') {
            const cash = numberOf(row[cashIndex]) ?? 0;
            const current = byAt.get(at);
            byAt.set(at, { at, cash, positions: current?.positions ?? [] });
            continue;
          }
          if (symbol === '' || qty === undefined) continue;
          const price = numberOf(row[priceIndex]) ?? 0;
          const avgPrice = numberOf(row[avgIndex]) ?? price;
          const margin = numberOf(row[marginIndex]);
          const current = byAt.get(at) ?? { at, cash: 0, positions: [] };
          byAt.set(at, {
            at,
            cash: current.cash,
            positions: [...current.positions, {
              instrument: { venue: row[venueIndex] ?? '', ticker: expandInstrument(symbol), ...((row[marketIndex] ?? '') === '-' || (row[marketIndex] ?? '') === '' ? {} : { market: row[marketIndex] }) },
              qty,
              avgPrice,
              markPrice: price,
              notional: qty * price,
              ...(margin === undefined ? {} : { margin }),
            }],
          });
        }
        /*
         * 旧头(没有「现金口径」)的 Cash 是钱包余额,含保证金;新头明确写「可用」。
         * 旧文件读进来时把保证金从 cash 扣掉,历史曲线不会因为版本切换跳一下。
         */
        if (basisIndex < 0) {
          for (const [at, snapshot] of byAt) {
            const margins = snapshot.positions.reduce((sum, position) => {
              const margin = valueOf(position, snapshot.leverage).margin;
              return sum + (margin === undefined ? 0 : Math.abs(margin));
            }, 0);
            if (margins > 0) byAt.set(at, { ...snapshot, cash: snapshot.cash - margins });
          }
        }
        cached = [...byAt.values()].sort((left, right) => left.at - right.at);
        return cached;
  }

  return {
    initialize() {
      return enqueue(async () => {
        if (await text() !== undefined) return;
        await store.append(path, encodeCsv([POSITION_HEADERS]));
      });
    },

    append(snapshot) {
      return enqueue(async () => {
        /*
         * 同一段持仓最多保留两帧(两帧才有一段可回填的区间);第三帧起只更新
         * 第二帧的 cash/equity,不追加行。行情变了但仓位没变时,曲线由 host 用
         * 行情 + 这份持仓重算,不需要每次都写台账。
         */
        const snapshots = await readNow();
        const incoming: PositionSnapshot = { ...snapshot, cash: freeCashOf(snapshot) };
        const groups: PositionSnapshot[] = [];
        let duplicates = 0;
        const merge = (entry: PositionSnapshot): void => {
          const last = groups.at(-1)!;
          groups[groups.length - 1] = {
            ...last,
            at: Math.max(last.at + 1, entry.at),
            cash: entry.cash,
            // 仓位没变但 mark 变了:更新最后一行,让没有行情缓存时至少有当前价。
            positions: entry.positions,
            ...(entry.equity === undefined ? {} : { equity: entry.equity }),
          };
        };
        for (const entry of snapshots) {
          const last = groups.at(-1);
          if (last !== undefined && samePositions(last, entry)) {
            duplicates += 1;
            if (duplicates === 2) groups.push(entry);
            else merge(entry);
          } else {
            groups.push(entry);
            duplicates = 1;
          }
        }
        const last = groups.at(-1);
        const stamped = incoming.at === last?.at
          ? { ...incoming, at: incoming.at + 1 }
          : incoming;
        if (last !== undefined && samePositions(last, stamped)) {
          if (duplicates < 2) groups.push(stamped);
          else merge(stamped);
        } else {
          groups.push(stamped);
        }
        const rows = groups.flatMap((entry) => rowsOf(entry));
        await store.replace(path, encodeCsv([POSITION_HEADERS, ...rows]));
        cached = undefined;
        return groups.length;
      });
    },

    readSnapshots() {
      return enqueue(async () => readNow());
    },

    readEquity() {
      return enqueue(async () => {
        const snapshots = await readNow();
        return snapshots.map((snapshot) => {
          const equity = snapshot.cash + snapshot.positions.reduce((sum, position) => sum + valueOf(position, snapshot.leverage).equity, 0);
          return { at: snapshot.at, cash: snapshot.cash, positionsValue: equity - snapshot.cash, equity };
        });
      });
    },

    lastSeq() {
      return enqueue(async () => (await readNow()).length);
    },
  };
}
