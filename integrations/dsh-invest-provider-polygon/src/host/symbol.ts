/** 美股符号：剥 `POLYGON:` 前缀，只收字母开头的美股写法。 */

const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

export function polygonSymbolOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  return SYMBOL.test(body) ? body : undefined;
}

export function polygonAccepts(ticker: string): boolean {
  return polygonSymbolOf(ticker) !== undefined;
}
