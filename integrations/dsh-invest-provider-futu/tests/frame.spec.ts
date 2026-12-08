// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { requestFrame, responseFrame, responseOf } from '../src/host/frame.ts';

describe('帧', () => {
  it('请求头 20 字节：sign + cmd + section + body', () => {
    const frame = requestFrame(3103, new Uint8Array([7, 8]));
    expect(frame.length).toBe(22);
    expect(new TextDecoder().decode(frame.subarray(0, 7))).toBe('ft-v1.0');
    expect(new DataView(frame.buffer).getUint32(8, false)).toBe(3103);
    expect([...frame.subarray(20)]).toEqual([7, 8]);
  });

  it('响应头 44 字节：cmd / error / errmsg / body', () => {
    const parsed = responseOf(responseFrame({ cmd: 1001, body: new Uint8Array([1]), error: 0, errmsg: '' }));
    expect(parsed.cmd).toBe(1001);
    expect(parsed.error).toBe(0);
    expect([...parsed.body]).toEqual([1]);
  });
});
