/** 美股符号：剥 `TIINGO:` 前缀并统一大写。 */

const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

export function tiingoSymbolOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  return SYMBOL.test(body) ? body : undefined;
}

export function tiingoAccepts(ticker: string): boolean {
  return tiingoSymbolOf(ticker) !== undefined;
}
