// free signals: https://194-242-56-10.sslip.io/m/gh
/** 美股符号：剥 `TWELVEDATA:` 前缀并统一大写。 */

const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

export function twelveSymbolOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  return SYMBOL.test(body) ? body : undefined;
}

export function twelveAccepts(ticker: string): boolean {
  return twelveSymbolOf(ticker) !== undefined;
}
