// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `dsh-resource://file/…` 地址的编码规则。
 *
 * 这些断言钉的是**宿主解析时**看得见的东西:段编码、冒号保留、反斜杠归一。
 * 错一段的表现是侧栏打开一个不存在的文件。
 */
import { describe, expect, test } from 'vitest';
import { sessionFileAddress } from '../../src/client/file-address.ts';

describe('sessionFileAddress', () => {
  test('encodes each segment and keeps slashes', () => {
    expect(sessionFileAddress('s1', 'strategies/btc breakout/sessions/r1/session.log'))
      .toBe('dsh-resource://file/session/s1/strategies/btc%20breakout/sessions/r1/session.log');
  });

  test('normalizes backslashes and leading ./', () => {
    expect(sessionFileAddress('s1', '.\\strategies\\main\\sessions\\r1'))
      .toBe('dsh-resource://file/session/s1/strategies/main/sessions/r1');
    expect(sessionFileAddress('s1', './strategies/main')).toBe('dsh-resource://file/session/s1/strategies/main');
  });

  test('keeps Windows drive colons literal and encodes the session id', () => {
    expect(sessionFileAddress('a b', 'C:/work/session.log'))
      .toBe('dsh-resource://file/session/a%20b/C:/work/session.log');
  });
});
