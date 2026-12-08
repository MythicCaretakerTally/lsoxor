// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端图表 provider 的注册面。
 *
 * 浏览器直连(Vela 自带的 `BINANCE` / `COINBASE` 一类)原本写死在图表页与
 * provider 表里。微内核之后,交易所插件在自己的 client 半通过 `ctx.invest.charts`
 * 注册 provider 与周期表;核心只保留读表的地方。
 *
 * 为什么是模块级单例:vchart 页可能在服务面建好之前就创建 controller,而注册表要
 * 在**当下**可读(与 `host-provider.ts` 的 `HOST_TIMEFRAMES` 同一个理由)。插件
 * 通过 `ctx.invest.charts` 拿到的是同一张表的门面 —— 不是第二份状态。
 *
 * @module dsh-invest/client/chart/provider-registry
 */

/** 一条客户端 provider 注册。 */
export interface ClientChartProvider {
  /** provider id(`binance`)。 */
  readonly id: string;
  /**
   * 浏览器直连的 Vela provider 工厂;不给表示只登记周期。
   *
   * 返回 `unknown` 而不是 `DataProvider`:这个模块不该把 `@luxalgo/vela` 的类型
   * 面拉进注册表(图表库只在真正建图时加载)。
   */
  readonly create?: () => unknown;
  /** 这个源支持的 Vela 周期;`host-provider.info()` 的兜底表读它。 */
  readonly timeframes?: readonly string[];
}

/** 注册面(`ctx.invest.charts`)。 */
export interface ChartProviderRegistry {
  /**
   * 注册一个 provider;同 id 重复注册抛错。
   * @param provider - 注册项。
   * @returns 撤销注册(身份检查)。
   */
  register(provider: ClientChartProvider): () => void;
  /** 当前全部注册(快照)。 */
  list(): readonly ClientChartProvider[];
  /** 按 id 查(大小写不敏感)。 */
  get(id: string): ClientChartProvider | undefined;
}

const entries = new Map<string, ClientChartProvider>();

/** 校验并登记;形状不对时抛一句可读的话。 */
function check(provider: ClientChartProvider): string {
  const id = provider.id.trim().toLowerCase();
  if (id === '') throw new Error('chart provider id 不能为空');
  if (entries.has(id)) throw new Error(`chart provider ${id} 已经注册`);
  return id;
}

/**
 * 注册一个客户端图表 provider。
 * @param provider - 注册项。
 * @returns 撤销注册。
 */
export function registerClientChartProvider(provider: ClientChartProvider): () => void {
  const id = check(provider);
  const entry: ClientChartProvider = { ...provider, id };
  entries.set(id, entry);
  return () => {
    if (entries.get(id) === entry) entries.delete(id);
  };
}

/**
 * 按 id 查注册项。
 * @param id - provider id(大小写不敏感)。
 * @returns 注册项或 undefined。
 */
export function clientChartProviderOf(id: string): ClientChartProvider | undefined {
  return entries.get(id.trim().toLowerCase());
}

/**
 * 当前全部注册。
 * @returns 快照。
 */
export function clientChartProviders(): readonly ClientChartProvider[] {
  return [...entries.values()];
}

/** `ctx.invest.charts` 的门面;与模块级注册表是同一份事实。 */
export const chartProviderRegistry: ChartProviderRegistry = {
  register: registerClientChartProvider,
  list: clientChartProviders,
  get: clientChartProviderOf,
};
