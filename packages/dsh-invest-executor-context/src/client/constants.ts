// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 稳定 id 与排序。
 *
 * 页签 id 是**跨 bundle 的身份**:插件重挂、语言切换时都用它去重,改一个字
 * 的表现是「旧页签还在、新页签又多一个」。
 * @module dsh-invest-executor-context/client/constants
 */

/** 交易详情扩展区块 id(`<plugin>:<local>`)。 */
export const TAB_ID = 'executor-context:trade-dynamics';

/** 扩展区块排在内置账本之后。 */
export const TAB_ORDER = 15;

/** 唯一页签:上下文(动作目录 / 调用痕迹)。 */
export const ACTIONS_TAB_ID = 'executor-context:actions';

/** 轨迹之后、交易详情之前。 */
export const ACTIONS_TAB_ORDER = 17;
