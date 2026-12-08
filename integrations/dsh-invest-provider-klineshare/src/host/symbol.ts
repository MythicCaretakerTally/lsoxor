// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 沪深京个股：0/3/4/6/8 开头，北交所 92 段。 */
export const STOCK_SYMBOL = /^(?:[03468]\d{5}|92\d{4})\.(?:SS|SZ|BJ)$/u;
/** 场内基金：沪市 5 段、深市 15/16/18 段。 */
export const ETF_SYMBOL = /^(?:5\d{5}|1[5-9]\d{4})\.(?:SS|SZ)$/u;

export function isStockSymbol(ticker: string): boolean {
  return STOCK_SYMBOL.test(ticker);
}

export function isEtfSymbol(ticker: string): boolean {
  return ETF_SYMBOL.test(ticker);
}
