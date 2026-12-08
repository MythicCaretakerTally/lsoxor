// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 打开消息页的唯一入口：首页 Bell 与图表顶栏都调它。
 *
 * 页面栈在核心 `apply` 里；这里只留一个由它登记的打开器，避免子插件/图表
 * 扩展各自去拼页面 kind 与 params。
 *
 * @module dsh-invest/client/outbox/open
 */

let opener: (() => boolean) | undefined;

/**
 * 登记打开器（核心 apply 调用）；返回撤销。
 * @param next - 打开页面栈消息页。
 * @returns 撤销器。
 */
export function setOutboxPageOpener(next: (() => boolean) | undefined): () => void {
  opener = next;
  return () => {
    if (opener === next) opener = undefined;
  };
}

/**
 * 压一页消息页到宿主页面栈。
 * @returns 页面栈接受了这次打开时为 true。
 */
export function openOutbox(): boolean {
  return opener?.() === true;
}
