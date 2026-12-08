/**
 * 用户身份：一次 e2e 运行模拟的是「谁」。
 *
 * 只放会改变断言的差异（界面语言、时区、装包来源），具体轨迹仍写在套件里。
 * 目前只有国内用户一个身份：中文界面、北京时间、依赖从国内镜像装。
 *
 * @module e2e/support/personas
 */

/** 浏览器上下文参数，`test.use()` 直接吃。 */
export interface PersonaBrowser {
  readonly locale: string;
  readonly timezoneId: string;
}

/** 国内用户。 */
export const DOMESTIC = {
  id: 'domestic',
  label: '国内用户',
  browser: { locale: 'zh-CN', timezoneId: 'Asia/Shanghai' } satisfies PersonaBrowser,
  registry: 'https://registry.npmmirror.com',
} as const;
