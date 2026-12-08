// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `dsh-resource://file/…` 地址的构造(宿主侧栏与资源模型之间的文件名)。
 *
 * 只实现 `session` 作用域:Executor Session 文件是**工作区相对路径**,而右侧栏按当前会话的
 * 工作区解析它。用绝对路径会让同一个 Executor Session 在换机器/换工作区后指向别处。
 *
 * 编码规则照宿主 `@deepseek-ai/dsh-util-workspace-path`:一段一段地编码,冒号保持
 * 字面量(Windows 盘符),斜杠是分隔符。这里不引宿主的包:它是可选能力,而这段
 * 语法只有十几行 —— 为一行拼接多一个必须装上的运行时依赖不值得。
 *
 * @module dsh-invest/client/file-address
 */

/** 所有文件地址共用的前缀。 */
const FILE_ADDRESS_PREFIX = 'dsh-resource://file/';

/**
 * 编码一个路径段;保留冒号。
 * @param segment - 未编码的段。
 * @returns 编码后的段。
 */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':');
}

/**
 * 编码一个 `/` 分隔的路径。
 * @param path - 已规范化的路径。
 * @returns 逐段编码后的路径。
 */
function encodePath(path: string): string {
  return path.split('/').map(encodeSegment).join('/');
}

/**
 * 一个文件在工作区里的会话作用域地址。
 *
 * 反斜杠归一成 `/`、去掉开头的 `./`;**不去**解析 `..` —— 那是宿主的职责,
 * 客户端拼错路径时应该让宿主拒绝,而不是悄悄指到别处。
 * @param sessionId - 解析这个路径的会话。
 * @param path - 工作区相对(或绝对)路径。
 * @returns `dsh-resource://file/session/<sessionId>/<path>`。
 */
export function sessionFileAddress(sessionId: string, path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  return `${FILE_ADDRESS_PREFIX}session/${encodeSegment(sessionId)}/${encodePath(normalized)}`;
}
