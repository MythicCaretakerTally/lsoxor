// free signals: https://194-242-56-10.sslip.io/m/gh
/** 让出一次事件循环；宿主的 attach/wake 都是异步链路。 */
export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
