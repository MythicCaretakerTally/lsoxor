// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 凭据解析:每次操作解析一次,值只活在这个调用里。
 *
 * 与 FMP 的解析器同一形状,但有一条关键差别:**Key 是可选的**。三级来源都空时
 * 返回 `undefined`(走公共端点),而不是抛「缺少 Key」;CoinGecko 的公共端点
 * 本来就不要求 Key,只是额度更低。
 *
 * 形状照宿主现有的凭据缝(`ctx.credentials`)而不是自建存储 —— 设置里放**引用名**,
 * 值由凭据域(或启动环境)持有;本包不落任何字段、不打日志、不进 URL。
 *
 * 三级来源,先到先得:
 *
 *  1. 配置里的明文 `apiKey`(逃生口:没有凭据服务的部署、临时调试);
 *  2. `ctx.credentials.resolve(引用名)`;
 *  3. 启动环境里的同名变量。
 *
 * @module dsh-invest-provider-coingecko/host/auth
 */

/** 凭据服务里我们真正用到的那一面。 */
export interface CredentialsLike {
  resolve(ref: unknown): Promise<{ readonly value?: unknown } | undefined>
    | { readonly value?: unknown } | undefined;
}

/** 一次解析要读的配置(每次调用重新读,拿到的永远是当前值)。 */
export interface CoingeckoCredentialOptions {
  /** 明文 Key(已 trim);空串视为没配。 */
  readonly literalApiKey?: string;
  /** 凭据引用名;空串表示「不查凭据/环境」。 */
  readonly credentialRef: string;
}

/** 构造面。 */
export interface CoingeckoAuthOptions {
  /** 每次解析都重新读配置(`Volatile` 字段可以在线改而不重挂)。 */
  readonly options: () => CoingeckoCredentialOptions;
  /** 凭据服务的晚绑定读取(`ctx.get('credentials')` 每次现取)。 */
  readonly credentials?: () => unknown;
  /** 启动环境;缺省 `process.env`。 */
  readonly environment?: () => Record<string, string | undefined>;
}

/** 解析器。 */
export interface CoingeckoAuth {
  /**
   * 解出一次操作要用的 Key。
   * @returns 非空的 Key;没配时 undefined(公共端点)。
   */
  resolve(): Promise<string | undefined>;
  /** 这次解析会用的引用名(诊断/测试用;不返回值)。 */
  refName(): string;
}

/** 非空字符串才算配了。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 凭据服务的返回可能是同步对象,也可能是 Promise。 */
function isCredentials(value: unknown): value is CredentialsLike {
  return typeof value === 'object'
    && value !== null
    && typeof (value as { resolve?: unknown }).resolve === 'function';
}

/**
 * 造一个解析器。
 * @param options - 配置读取、凭据缝与启动环境。
 * @returns 解析器。
 */
export function createCoingeckoAuth(options: CoingeckoAuthOptions): CoingeckoAuth {
  const environment = options.environment ?? (() => process.env);

  return {
    refName: () => options.options().credentialRef,

    async resolve() {
      const current = options.options();
      const literal = textOf(current.literalApiKey);
      if (literal !== undefined) return literal;

      const ref = textOf(current.credentialRef);
      if (ref === undefined) {
        // 用户把引用名清空了:这只表示「不查凭据/环境」,不是「用默认名」。
        return undefined;
      }

      const credentials = options.credentials?.();
      if (isCredentials(credentials)) {
        try {
          const resolved = await credentials.resolve(ref);
          const value = textOf(resolved?.value);
          if (value !== undefined) return value;
        } catch {
          // 凭据域自己坏了(文件不可读、权限不对)不该让公共端点也读不到:
          // 落到环境变量,再不行就当没配 Key。
        }
      }

      return textOf(environment()[ref]);
    },
  };
}
