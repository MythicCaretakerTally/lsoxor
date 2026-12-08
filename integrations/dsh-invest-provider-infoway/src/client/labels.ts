/**
 * 设置页的文案。
 *
 * 跟随宿主页面语言(`<html lang>`),不依赖语言服务:slot 在没有 `locale` 注册时
 * 也能画出字,而不是一串 key。
 *
 * @module dsh-invest-provider-infoway/client/labels
 */

/** 文案:跟随宿主页面语言(`<html lang>`);不依赖语言服务,假体启动时也有字。 */
export function labels(): {
  readonly title: string;
  readonly apiKey: string;
  readonly apiKeyHint: string;
  readonly apiKeyConfigured: string;
  readonly apiKeyMissing: string;
  readonly env: string;
  readonly envHint: string;
  readonly interval: string;
  readonly intervalHint: string;
  readonly ttl: string;
  readonly ttlHint: string;
  readonly save: string;
  readonly saving: string;
  readonly saveFailed: string;
  readonly readOnly: string;
  readonly unavailable: string;
  readonly overridden: string;
  readonly reset: string;
  readonly invalid: string;
} {
  const zh = typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('zh');
  return zh
    ? {
      title: 'Infoway 设置',
      apiKey: 'API Key',
      apiKeyHint: '保存在官方凭据域;留空保存表示不改。',
      apiKeyConfigured: '已配置',
      apiKeyMissing: '未配置',
      env: '凭据引用名',
      envHint: '默认 INFOWAY_API_KEY;值仍由凭据域 / .env / 启动环境持有。',
      interval: '请求间隔(毫秒)',
      intervalHint: '免费档建议 1100,可完全避开 429;付费档保持 120。',
      ttl: '目录缓存(分钟)',
      ttlHint: '默认 360。设为 0 表示每次打开都重新拉目录。',
      save: '保存',
      saving: '保存中…',
      saveFailed: '保存没被接受,稍后重试。',
      readOnly: '当前部署不接受写入。',
      unavailable: '宿主还没有提供设置。',
      overridden: '已覆盖',
      reset: '重置',
      invalid: '不是有效值',
    }
    : {
      title: 'Infoway settings',
      apiKey: 'API key',
      apiKeyHint: 'Stored in the official credential store; saving an empty value keeps the current key.',
      apiKeyConfigured: 'Configured',
      apiKeyMissing: 'Not configured',
      env: 'Credential reference',
      envHint: 'Defaults to INFOWAY_API_KEY; the value still lives in the credential store, .env or the launch environment.',
      interval: 'Request interval (ms)',
      intervalHint: 'Use 1100 on the free plan to avoid HTTP 429 entirely; paid keys can stay at 120.',
      ttl: 'Catalog cache (minutes)',
      ttlHint: 'Defaults to 360; 0 means the catalog is fetched on every open.',
      save: 'Save',
      saving: 'Saving…',
      saveFailed: 'The save was not accepted; try again.',
      readOnly: 'This deployment does not accept writes.',
      unavailable: 'The host does not serve settings yet.',
      overridden: 'Overridden',
      reset: 'Reset',
      invalid: 'Invalid value',
    };
}
