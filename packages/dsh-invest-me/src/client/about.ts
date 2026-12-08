// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 关于页的静态事实:版本、构建时间与仓库链接。
 *
 * 版本/构建由 esbuild 在客户端产物里注入;测试与未构建环境读回退值。链接与
 * 核心的「设置 → 关于」指向同一个仓库,但更新日志/许可证用本包的路径。
 *
 * @module dsh-invest-me/client/about
 */

declare const __ME_VERSION__: string | undefined;
declare const __ME_BUILD__: string | undefined;

/** 本包版本。 */
export const ME_VERSION: string = typeof __ME_VERSION__ === 'string' ? __ME_VERSION__ : '0.1.0';

/** 构建时间戳。 */
export const ME_BUILD: string = typeof __ME_BUILD__ === 'string' ? __ME_BUILD__ : '—';

/** 仓库。 */
export const ME_REPO = 'LinXueyuanStdio/dsh-invest';

/** 项目主页。 */
export const ME_HOME = `https://github.com/${ME_REPO}#readme`;

/** GitHub。 */
export const ME_GITHUB = `https://github.com/${ME_REPO}`;

/** 本包更新日志。 */
export const ME_CHANGELOG = `https://github.com/${ME_REPO}/blob/main/packages/dsh-invest-me/CHANGELOG.md`;

/** 发布页。 */
export const ME_RELEASES = `https://github.com/${ME_REPO}/releases`;

/** 问题反馈。 */
export const ME_ISSUES = `https://github.com/${ME_REPO}/issues`;

/** 许可证原文。 */
export const ME_LICENSE_URL = `https://github.com/${ME_REPO}/blob/main/packages/dsh-invest-me/LICENSE`;

/** 许可证标识。 */
export const ME_LICENSE = 'MIT';

/** 作者。 */
export const ME_AUTHOR = { name: '兮尘', url: 'https://github.com/LinXueyuanStdio' } as const;

/** 设置文件位置(展示用;数据源设置仍由核心管理)。 */
export const ME_SETTINGS_FILE = '.dsh/invest/settings.json';
