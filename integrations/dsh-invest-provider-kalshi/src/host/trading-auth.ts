// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Kalshi 请求签名。
 *
 * 签名原文是 `timestamp + METHOD + path`，其中 timestamp 是 **毫秒**，path 带
 * `/trade-api/v2`（WS 是 `/trade-api/ws/v2`）且 **不含 query string**。
 * RSA 密钥用 RSA-PSS / SHA-256 / MGF1-SHA-256 / salt = digest length；
 * Ed25519 直接签原文。两种都可以来自 PKCS#1 或 PKCS#8 PEM。
 *
 * 这里抛出的错误只说哪一步失败，永远不带私钥、PEM 或签名内容 —— 它们会进日志
 * 或 UI 的错误消息。
 *
 * @module dsh-invest-provider-kalshi/host/trading-auth
 */

import { constants, createPrivateKey, sign as cryptoSign, type KeyObject } from 'node:crypto';

/** 交易凭据（`keyId` 明文，`privateKey` 是 PEM 私钥）。 */
export interface KalshiCredentials {
  readonly keyId: string;
  readonly privateKey: string;
}

/** 生成一次签名头所需的输入。 */
export interface KalshiAuthInput {
  readonly credentials: KalshiCredentials;
  readonly method: string;
  /** 带 `/trade-api/...` 的 path；query string 会被忽略。 */
  readonly path: string;
  /** Unix 毫秒；必须是当前时刻（Kalshi 接受 ±30 秒）。 */
  readonly timestampMs: number;
}

/** Kalshi 接受的时间偏差（毫秒）。 */
export const AUTH_MAX_SKEW_MS = 30_000;

/** 签名头的名字。 */
export const AUTH_HEADERS = {
  key: 'KALSHI-ACCESS-KEY',
  timestamp: 'KALSHI-ACCESS-TIMESTAMP',
  signature: 'KALSHI-ACCESS-SIGNATURE',
} as const;

/**
 * 环境变量里常见把 PEM 写成一行、用字面量 `\n` 分隔；磁盘/凭据域里是真换行。
 * 两种都还原成正常 PEM 行。
 * @param text - 原始私钥文本。
 * @returns 规范化后的 PEM。
 */
export function normalizePem(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return trimmed.includes('\n') ? trimmed : trimmed.replaceAll('\\n', '\n');
}

/**
 * 载入私钥；不支持的类型按无效密钥处理（消息不含私钥内容）。
 * @param privateKeyPem - PEM 文本。
 * @returns Node 的私钥对象。
 */
export function loadKalshiPrivateKey(privateKeyPem: string): KeyObject {
  const pem = normalizePem(privateKeyPem);
  if (pem === '') throw new Error('kalshi-private-key-missing');
  try {
    return createPrivateKey({ key: pem, format: 'pem' });
  } catch {
    throw new Error('kalshi-private-key-invalid: 无法解析 PEM 私钥（需要 PKCS#1 或 PKCS#8）');
  }
}

/**
 * 对签名原文签名。
 *
 * 私钥类型由密钥对象自己决定；不在 RSA / Ed25519 范围内的一律拒绝，而不是猜一个
 * 算法再得到一个 401。
 * @param privateKeyPem - PEM 私钥。
 * @param text - 待签名的原文。
 * @returns base64 签名。
 */
export function signKalshiText(privateKeyPem: string, text: string): string {
  const key = loadKalshiPrivateKey(privateKeyPem);
  const data = Buffer.from(text, 'utf8');
  try {
    if (key.asymmetricKeyType === 'ed25519') {
      return cryptoSign(null, data, key).toString('base64');
    }
    if (key.asymmetricKeyType === 'rsa' || key.asymmetricKeyType === 'rsa-pss') {
      return cryptoSign('sha256', data, {
        key,
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
      }).toString('base64');
    }
  } catch {
    throw new Error('kalshi-sign-failed: 私钥无法完成签名');
  }
  throw new Error('kalshi-private-key-unsupported: 只支持 RSA-PSS 与 Ed25519 私钥');
}

/**
 * 去掉 query string 的 path；签名和发送都只认这一份。
 * @param path - 可能带 query 的 path。
 * @returns 不带 query 的 path。
 */
export function signingPathOf(path: string): string {
  const at = path.indexOf('?');
  return at === -1 ? path : path.slice(0, at);
}

/**
 * 待签名原文：`<timestampMs><METHOD><pathWithoutQuery>`。
 * @param input - 方法、path 与时间戳。
 * @returns 原文（不含凭据）。
 */
export function signingTextOf(input: Pick<KalshiAuthInput, 'method' | 'path' | 'timestampMs'>): string {
  return `${String(Math.trunc(input.timestampMs))}${input.method.toUpperCase()}${signingPathOf(input.path)}`;
}

/**
 * 一次请求的 `KALSHI-ACCESS-*` 头。
 * @param input - 凭据、方法、path 与毫秒时间戳。
 * @returns 三个请求头；私钥不进返回值。
 */
export function authHeadersOf(input: KalshiAuthInput): Record<string, string> {
  const keyId = input.credentials.keyId.trim();
  if (keyId === '') throw new Error('kalshi-credentials-incomplete: keyId 为空');
  if (!Number.isFinite(input.timestampMs) || input.timestampMs <= 0) {
    throw new Error('kalshi-timestamp-invalid');
  }
  const signature = signKalshiText(input.credentials.privateKey, signingTextOf(input));
  return {
    [AUTH_HEADERS.key]: keyId,
    [AUTH_HEADERS.timestamp]: String(Math.trunc(input.timestampMs)),
    [AUTH_HEADERS.signature]: signature,
  };
}

/**
 * 时间戳是否还在 Kalshi 接受的窗口（±30s）里。只用于诊断与测试。
 * @param timestampMs - 签名时用的毫秒时间戳。
 * @param nowMs - 当前时刻。
 * @returns 在窗口内为 true。
 */
export function isFreshTimestamp(timestampMs: number, nowMs: number): boolean {
  return Number.isFinite(timestampMs) && Math.abs(nowMs - timestampMs) <= AUTH_MAX_SKEW_MS;
}
