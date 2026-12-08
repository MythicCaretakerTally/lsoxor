// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 美股符号：剥 `FINNHUB:` 前缀，统一大写。 */

const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

export function finnhubSymbolOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const colon = trimmed.indexOf(':');
  const body = (colon < 0 ? trimmed : trimmed.slice(colon + 1)).trim().toUpperCase();
  return SYMBOL.test(body) ? body : undefined;
}

export function finnhubAccepts(ticker: string): boolean {
  return finnhubSymbolOf(ticker) !== undefined;
}

/** 外汇代码：`OANDA:EUR_USD`，裸 `EUR_USD` 补 OANDA 前缀。 */
export function forexSymbolOf(raw: string): string | undefined {
  const value = raw.trim().toUpperCase();
  if (value === '') return undefined;
  const parts = value.split(':');
  if (parts.length === 2) {
    const [exchange, pair] = parts;
    if (!/^[A-Z][A-Z0-9._-]{0,15}$/.test(exchange!) || !/^[A-Z]{3}_[A-Z]{3}$/.test(pair!)) return undefined;
    return `${exchange}:${pair}`;
  }
  if (!/^[A-Z]{3}_[A-Z]{3}$/.test(value)) return undefined;
  return `OANDA:${value}`;
}

export function forexAccepts(ticker: string): boolean {
  return forexSymbolOf(ticker) !== undefined;
}

/** 加密代码：`BINANCE:BTCUSDT`，裸 `BTCUSDT` 补 BINANCE 前缀。 */
export function cryptoSymbolOf(raw: string): string | undefined {
  const value = raw.trim().toUpperCase();
  if (value === '') return undefined;
  const parts = value.split(':');
  if (parts.length === 2) {
    const [exchange, pair] = parts;
    if (!/^[A-Z][A-Z0-9._-]{0,15}$/.test(exchange!) || !/^[A-Z0-9]{2,24}$/.test(pair!)) return undefined;
    return `${exchange}:${pair}`;
  }
  if (!/^[A-Z0-9]{2,24}$/.test(value)) return undefined;
  return `BINANCE:${value}`;
}

export function cryptoAccepts(ticker: string): boolean {
  return cryptoSymbolOf(ticker) !== undefined;
}

/** 指数代码可以带 `^`（Finnhub 的 `^GSPC`）。 */
export function indexSymbolOf(raw: string): string | undefined {
  const value = raw.trim().toUpperCase();
  if (!/^\^?[A-Z][A-Z0-9.-]{0,9}$/.test(value)) return undefined;
  return value;
}
