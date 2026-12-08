// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket 凭据解析、L1 头与「用私钥派生 L2 API 三元组」的流程。
 *
 * - L1 = EIP-712 `ClobAuth`（`signClobAuth` 产出真实签名，非 stub）。
 * - L2 = HMAC-SHA256（`clob-http.ts`），请求时每次现签。
 * - 已有 API 三元组就直接用；没有但有钱包私钥时先 `GET /auth/derive-api-key`，
 *   该随机数没有 key 时再 `POST /auth/api-key`。两条接口都只认证地址、不动资金。
 *
 * 证据：https://docs.polymarket.com/getting-started/api.md#authentication
 *
 * @module dsh-invest-provider-polymarket/host/clob-auth
 */

import {
  POLYMARKET_SIGNATURE_TYPE,
  signClobAuth,
  type PolymarketSignatureType,
} from './clob-signing.ts';
import {
  CLOB_PATHS,
  clobErrorMessage,
  clobRequest,
  type ClobFetch,
  type ClobHttpResult,
  type ClobL2Credentials,
} from './clob-http.ts';
import { executionError } from './execution-error.ts';
import { normalizeAddress } from './crypto/eip712.ts';
import { privateKeyScalarOf, addressOfPrivateKey } from './crypto/secp256k1.ts';

/** `ProviderCredentials.read` 的原始值（可能来自记录或环境变量）。 */
export interface PolymarketCredentialValues {
  readonly privateKey?: string;
  readonly address?: string;
  readonly funderAddress?: string;
  readonly signatureType?: string;
  readonly apiKey?: string;
  readonly apiSecret?: string;
  readonly passphrase?: string;
}

/** 解析后的身份与（可选的）已有 API 三元组。 */
export interface PolymarketIdentity {
  readonly privateKey?: string;
  /** 私钥对应的 EOA（或用户明确提供的 signer 地址）。 */
  readonly signerAddress: string;
  /** 持有资金与仓位的地址（EOA 就是 signer；Proxy/Safe/Deposit Wallet 是另一个）。 */
  readonly funderAddress: string;
  readonly signatureType: PolymarketSignatureType;
  readonly canSign: boolean;
  readonly apiKey?: string;
  readonly apiSecret?: string;
  readonly passphrase?: string;
}

/** 解析结果；错误时给一句不含秘密的原因。 */
export type PolymarketIdentityResult =
  | { readonly ok: true; readonly identity: PolymarketIdentity }
  | { readonly ok: false; readonly message: string };

function clean(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * `signatureType` 文本 → 联合。接受数字与常见名字。
 * @param raw - 凭据值（缺省 = 0 EOA）。
 * @returns 类型；认不出时 undefined。
 */
export function parseSignatureType(raw: string | undefined): PolymarketSignatureType | undefined {
  if (raw === undefined) return 0;
  const text = raw.trim().toLowerCase();
  if (text === '' || text === '0' || text === 'eoa') return POLYMARKET_SIGNATURE_TYPE.EOA;
  if (text === '1' || text === 'proxy' || text === 'poly_proxy') return POLYMARKET_SIGNATURE_TYPE.PROXY;
  if (text === '2' || text === 'safe' || text === 'gnosis' || text === 'poly_gnosis_safe') {
    return POLYMARKET_SIGNATURE_TYPE.SAFE;
  }
  if (text === '3' || text === 'deposit' || text === 'deposit_wallet' || text === 'poly_1271') {
    return POLYMARKET_SIGNATURE_TYPE.DEPOSIT_WALLET;
  }
  return undefined;
}

/**
 * 解析一份凭据记录（不读盘、不触网）。
 * @param values - 原始字段。
 * @returns 身份或一条可读的缺项说明。
 */
export function parsePolymarketIdentity(
  values: PolymarketCredentialValues | undefined,
): PolymarketIdentityResult {
  const privateKey = clean(values?.privateKey);
  const rawAddress = clean(values?.address);
  const rawFunder = clean(values?.funderAddress);
  const signatureType = parseSignatureType(clean(values?.signatureType));
  if (signatureType === undefined) {
    return { ok: false, message: 'signatureType must be 0 (EOA), 1 (Proxy), 2 (Safe), or 3 (Deposit Wallet)' };
  }

  let derivedAddress: string | undefined;
  if (privateKey !== undefined) {
    try {
      derivedAddress = addressOfPrivateKey(privateKeyScalarOf(privateKey));
    } catch {
      return { ok: false, message: 'privateKey is not a valid 32-byte secp256k1 hex key' };
    }
  }
  let signerAddress: string | undefined;
  if (rawAddress !== undefined) {
    try {
      signerAddress = normalizeAddress(rawAddress);
    } catch {
      return { ok: false, message: 'address is not a valid 20-byte Ethereum address' };
    }
    if (derivedAddress !== undefined && derivedAddress !== signerAddress) {
      return { ok: false, message: 'address does not match the private key' };
    }
  } else {
    signerAddress = derivedAddress;
  }
  if (signerAddress === undefined) {
    return { ok: false, message: 'privateKey (or address for read-only access) is required' };
  }

  let funderAddress: string | undefined;
  if (rawFunder !== undefined) {
    try {
      funderAddress = normalizeAddress(rawFunder);
    } catch {
      return { ok: false, message: 'funderAddress is not a valid 20-byte Ethereum address' };
    }
  }

  if (signatureType === POLYMARKET_SIGNATURE_TYPE.EOA) {
    if (funderAddress !== undefined && funderAddress !== signerAddress) {
      return { ok: false, message: 'EOA signature type requires funderAddress to equal the signer address' };
    }
    funderAddress = signerAddress;
  } else if (funderAddress === undefined) {
    return {
      ok: false,
      message: `funderAddress is required for signature type ${String(signatureType)}`,
    };
  }

  const apiKey = clean(values?.apiKey);
  const apiSecret = clean(values?.apiSecret);
  const passphrase = clean(values?.passphrase);
  const apiPresent = [apiKey, apiSecret, passphrase].filter((value) => value !== undefined).length;
  if (apiPresent > 0 && apiPresent < 3) {
    const missing = [
      apiKey === undefined ? 'apiKey' : undefined,
      apiSecret === undefined ? 'apiSecret' : undefined,
      passphrase === undefined ? 'passphrase' : undefined,
    ].filter((name): name is string => name !== undefined);
    return { ok: false, message: `CLOB API credentials are incomplete: missing ${missing.join(', ')}` };
  }

  return {
    ok: true,
    identity: {
      ...(privateKey === undefined ? {} : { privateKey }),
      signerAddress,
      funderAddress,
      signatureType,
      canSign: privateKey !== undefined,
      ...(apiKey === undefined ? {} : { apiKey }),
      ...(apiSecret === undefined ? {} : { apiSecret }),
      ...(passphrase === undefined ? {} : { passphrase }),
    },
  };
}

/**
 * L1 请求头（`POLY_ADDRESS` / `POLY_SIGNATURE` / `POLY_TIMESTAMP` / `POLY_NONCE`）。
 * @param input - 私钥、时间（秒）、nonce 与 chain。
 * @returns 四个头。
 */
export function buildL1Headers(input: {
  readonly privateKey: string;
  readonly address?: string;
  readonly timestamp: number;
  readonly nonce?: number;
  readonly chainId?: number;
}): Record<string, string> {
  const nonce = input.nonce ?? 0;
  const signed = signClobAuth({
    privateKey: input.privateKey,
    ...(input.address === undefined ? {} : { address: input.address }),
    timestamp: input.timestamp,
    nonce,
    ...(input.chainId === undefined ? {} : { chainId: input.chainId }),
  });
  return {
    POLY_ADDRESS: signed.address,
    POLY_SIGNATURE: signed.signature,
    POLY_TIMESTAMP: String(Math.trunc(input.timestamp)),
    POLY_NONCE: String(nonce),
  };
}

/** 响应里的 API 三元组。 */
export interface ClobApiCredentials {
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly passphrase: string;
}

/**
 * 解析 `ApiKeyResponse`（`apiKey` / `secret` / `passphrase`）。
 * @param body - 已解析的 JSON。
 * @returns 三元组；字段缺失时 undefined。
 */
export function apiCredentialsOf(body: unknown): ClobApiCredentials | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const row = body as Record<string, unknown>;
  const apiKey = clean(row['apiKey']);
  const apiSecret = clean(row['secret']);
  const passphrase = clean(row['passphrase']);
  if (apiKey === undefined || apiSecret === undefined || passphrase === undefined) return undefined;
  return { apiKey, apiSecret, passphrase };
}

function l1Failure(result: ClobHttpResult, what: string): never {
  const message = clobErrorMessage(result.body, result.text, result.status);
  if (result.status === 401 || result.status === 403) {
    throw executionError('unauthorized', `${what}: HTTP ${String(result.status)} ${message}`);
  }
  throw executionError('venue-error', `${what}: HTTP ${String(result.status)} ${message}`);
}

/** 解析好的 API 三元组 + 来源。 */
export interface ResolvedClobAuth extends ClobApiCredentials {
  readonly source: 'provided' | 'derived' | 'created';
}

/**
 * 用 L1 头请求 API 三元组：先 derive，再（可选）create。
 * @param identity - 已解析身份（必须能签名）。
 * @param options - 出站面、origin、时钟与 chain。
 * @returns 三元组与来源。
 */
export async function deriveOrCreateApiCredentials(
  identity: PolymarketIdentity,
  options: {
    readonly fetch: ClobFetch;
    readonly baseUrl: string;
    readonly now: () => number;
    readonly chainId?: number;
    readonly nonce?: number;
    readonly allowCreate?: boolean;
  },
): Promise<ResolvedClobAuth> {
  if (!identity.canSign || identity.privateKey === undefined) {
    throw executionError('unauthorized', 'polymarket-private-key-missing: cannot derive L2 credentials');
  }
  const timestamp = Math.floor(options.now() / 1000);
  const headers = buildL1Headers({
    privateKey: identity.privateKey,
    address: identity.signerAddress,
    timestamp,
    nonce: options.nonce ?? 0,
    ...(options.chainId === undefined ? {} : { chainId: options.chainId }),
  });
  const attempt = async (
    method: 'GET' | 'POST',
    path: string,
  ): Promise<ClobHttpResult> => clobRequest(options.fetch, options.baseUrl, {
    method,
    path,
    headers,
    now: options.now,
  });

  // derive 对「这个 nonce 还没有 key」的官方响应是 400（不是 404）。
  const derived = await attempt('GET', CLOB_PATHS.authDeriveApiKey);
  if (derived.status === 200) {
    const credentials = apiCredentialsOf(derived.body);
    if (credentials === undefined) throw executionError('venue-error', 'polymarket-api-key-response-invalid');
    return { ...credentials, source: 'derived' };
  }
  if (derived.status !== 400 && derived.status !== 404) l1Failure(derived, 'polymarket-derive-api-key');

  if (options.allowCreate === false) {
    throw executionError(
      'unauthorized',
      `polymarket-api-key-not-found: derive failed (HTTP ${String(derived.status)}); create CLOB API credentials with L1 first`,
    );
  }
  const created = await attempt('POST', CLOB_PATHS.authApiKey);
  if (created.status === 200) {
    const credentials = apiCredentialsOf(created.body);
    if (credentials === undefined) throw executionError('venue-error', 'polymarket-api-key-response-invalid');
    return { ...credentials, source: 'created' };
  }
  l1Failure(created, 'polymarket-create-api-key');
}

/**
 * 拿一份可用于 L2 的认证：已有三元组优先，否则用私钥派生/创建。
 * @param identity - 已解析身份。
 * @param options - 出站面与时钟。
 * @returns API 三元组。
 */
export async function resolveClobAuth(
  identity: PolymarketIdentity,
  options: {
    readonly fetch: ClobFetch;
    readonly baseUrl: string;
    readonly now: () => number;
    readonly chainId?: number;
    readonly nonce?: number;
  },
): Promise<ResolvedClobAuth> {
  if (identity.apiKey !== undefined && identity.apiSecret !== undefined && identity.passphrase !== undefined) {
    return {
      apiKey: identity.apiKey,
      apiSecret: identity.apiSecret,
      passphrase: identity.passphrase,
      source: 'provided',
    };
  }
  return deriveOrCreateApiCredentials(identity, options);
}

/**
 * identity → L2 凭据（带 `address`，直接喂给 `buildL2Headers`）。
 * @param identity - 已解析身份。
 * @param auth - 解析好的 API 三元组。
 * @returns L2 凭据。
 */
export function l2CredentialsOf(identity: PolymarketIdentity, auth: ClobApiCredentials): ClobL2Credentials {
  return {
    address: identity.signerAddress,
    apiKey: auth.apiKey,
    apiSecret: auth.apiSecret,
    passphrase: auth.passphrase,
  };
}
