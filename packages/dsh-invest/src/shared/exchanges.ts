// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易所适配器的**可过 wire 的形状**。
 *
 * `ctx.execution 切面` 的完整适配器带 `probe()` / `cards()` / `venue()`,那些函数
 * 只活在 host 进程里。设置页需要的是同一份目录的**投影**:交易所 id、模式、凭据字段、
 * 能力目录。两边共用这里的一份类型,避免「插件注册的字段名」与「界面渲染的字段名」
 * 各写一遍然后漂移。
 *
 * @module dsh-invest/shared/exchanges
 */

/** 交易所支持的凭据字段(不同交易所的字段名可以不同)。 */
export interface ExchangeCredentialField {
  readonly key: string;
  readonly label: string;
  readonly secret?: boolean;
  readonly required?: boolean;
  readonly placeholder?: string;
  /** 启动环境里的默认值引用名；界面据此提示「未保存也能从环境读到」。 */
  readonly env?: string;
  /**
   * 需要多行输入（例如 PEM 私钥）。
   *
   * `<input>` 的 value 会把换行直接剥掉，PEM 就再也解析不出来；所以这类字段
   * 必须渲染成 textarea。不要凭 secret 猜：单行的密钥同样标了 secret。
   */
  readonly multiline?: boolean;
}

/** 一项能力在目录里的静态描述。 */
export interface ExchangeCapabilityDescriptor {
  /** 稳定 id;连接卡里保存的结果按它对齐。 */
  readonly id: string;
  /** 展示名。核心交易所用字典翻译;插件交易所直接用这里的字符串。 */
  readonly label: string;
  /**
   * 数据能力还是账户能力。
   *
   * 数据能力决定数据源卡,账户能力决定账户卡;这也让「只看行情的 Key」可以在
   * 没有账户能力时仍然合法。
   */
  readonly kind: 'data' | 'account';
  /** 稳定市场标识,用于账户卡/数据源卡 id 后缀。 */
  readonly market: string;
}

/** 一个交易所的可过 wire 描述。 */
export interface ExchangeDescriptor {
  readonly id: string;
  readonly label: string;
  readonly modes: readonly ('live' | 'testnet')[];
  /** 这个交易所会创建哪些执行器;交易账户页据此隐藏「手工连接」。 */
  readonly executorIds: readonly string[];
  readonly credentialFields: readonly ExchangeCredentialField[];
  readonly capabilities: readonly ExchangeCapabilityDescriptor[];
  /**
   * 这条连接对应的**全局 provider 配置** id（按模式）。
   *
   * 只用于「连接成功后要不要把这把 Key 设为数据 Key」的提示；provider 没注册
   * 全局卡片时缺省，提示就不出现。不是凭据解析路径 —— 执行器仍按自己的存储读。
   */
  readonly dataProviderIds?: Readonly<Partial<Record<'live' | 'testnet', string>>>;
}

/**
 * 把适配器的市场 id 折成界面字典的两档;不认识的原样显示。
 * @param market - 适配器市场 id。
 * @returns `spot` / `perp`,或 undefined。
 */
export function exchangeMarketKind(market: string): 'spot' | 'perp' | undefined {
  if (market === 'spot') return 'spot';
  if (market === 'perp' || market === 'futures' || market === 'future') return 'perp';
  return undefined;
}
