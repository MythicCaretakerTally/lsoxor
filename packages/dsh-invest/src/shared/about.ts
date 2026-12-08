// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 关于面的静态事实:版本、仓库地址、许可证 —— 双半共享。
 *
 * 版本号由 esbuild 的 `define` 从 package.json 注入(`__PLUGIN_VERSION__`)。测试与
 * 没有构建定义的运行环境读到的回退值是共享模型里的 `INVEST_IDENTITY.version` ——
 * 两者目前同源,但**构建产物里的那个才是权威**:改 package.json 的版本号时,
 * 这里不需要跟着改。
 *
 * @module dsh-invest/shared/about
 */

import { INVEST_IDENTITY } from './stages.ts';

declare const __PLUGIN_VERSION__: string | undefined;
declare const __BUILD_STAMP__: string | undefined;

/** 本产物的版本;未注入时回退到共享模型里的版本。 */
export const PLUGIN_VERSION: string = typeof __PLUGIN_VERSION__ === 'string' ? __PLUGIN_VERSION__ : INVEST_IDENTITY.version;

/** 构建时间戳;未注入时回退为「未知」。 */
export const BUILD_STAMP: string = typeof __BUILD_STAMP__ === 'string' ? __BUILD_STAMP__ : '未知';

/** GitHub 仓库(owner/name)。 */
export const UPDATE_REPO = 'LinXueyuanStdio/dsh-invest';

/** 项目主页(package.json 的 homepage 同值)。 */
export const PLUGIN_HOME = `https://github.com/${UPDATE_REPO}#readme`;

/** GitHub 仓库页。 */
export const PLUGIN_GITHUB = `https://github.com/${UPDATE_REPO}`;

/** 更新日志(仓库里包内那一份)。 */
export const PLUGIN_CHANGELOG = `https://github.com/${UPDATE_REPO}/blob/main/packages/dsh-invest/CHANGELOG.md`;

/** 发布页(「打开发布页」链接;检查更新本身走插件管理器)。 */
export const PLUGIN_RELEASES = `https://github.com/${UPDATE_REPO}/releases`;

/** 问题反馈。 */
export const PLUGIN_ISSUES = `https://github.com/${UPDATE_REPO}/issues`;

/** 许可证原文。 */
export const PLUGIN_LICENSE_URL = `https://github.com/${UPDATE_REPO}/blob/main/packages/dsh-invest/LICENSE`;

/** 作者。 */
export const PLUGIN_AUTHOR = { name: '兮尘', url: 'https://github.com/LinXueyuanStdio' } as const;

/** 许可证标识。 */
export const PLUGIN_LICENSE = 'MIT';
