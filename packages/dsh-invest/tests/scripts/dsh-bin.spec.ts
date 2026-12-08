// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { dshWebPattern, resolveDshBin } from '../../scripts/dsh-bin.mjs';

describe('dsh 可执行文件解析', () => {
  it('默认是 PATH 上的 dsh', () => {
    expect(resolveDshBin({})).toBe('dsh');
  });

  it('DSH_BIN 为空/空白时回默认', () => {
    expect(resolveDshBin({ DSH_BIN: '' })).toBe('dsh');
    expect(resolveDshBin({ DSH_BIN: '   ' })).toBe('dsh');
    expect(resolveDshBin({ DSH_BIN: 42 })).toBe('dsh');
  });

  it('DSH_BIN 可以指向任意可执行文件（绝对路径也行）', () => {
    expect(resolveDshBin({ DSH_BIN: '/opt/dsh-0.2.2/lib/bin.js' })).toBe('/opt/dsh-0.2.2/lib/bin.js');
    expect(resolveDshBin({ DSH_BIN: ' dsh-next ' })).toBe('dsh-next');
  });

  it('pgrep 模式只取 basename，并始终带 web 子命令', () => {
    expect(dshWebPattern('/opt/dsh-0.2.2/lib/bin.js')).toBe('bin.js web');
    expect(dshWebPattern('C:\\tools\\dsh.cmd')).toBe('dsh.cmd web');
    expect(dshWebPattern()).toBe('dsh web');
  });
});
