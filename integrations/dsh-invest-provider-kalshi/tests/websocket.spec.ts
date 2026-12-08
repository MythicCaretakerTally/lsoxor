// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { FrameReader, encodeClientFrame } from '../src/host/websocket.ts';

/** 造一个未 mask 的服务端帧（测试解析用）。 */
function serverFrame(opcode: number, payload: Uint8Array, fin = true): Buffer {
  const body = Buffer.from(payload);
  let header: Buffer;
  if (body.length < 126) {
    header = Buffer.from([0, body.length]);
  } else if (body.length <= 0xffff) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  header[0] = (fin ? 0x80 : 0) | opcode;
  return Buffer.concat([header, body]);
}

describe('最小 WebSocket 帧编解码', () => {
  it('FrameReader 拆出完整帧并支持分块到达', () => {
    const reader = new FrameReader();
    const frame = serverFrame(1, Buffer.from('hello'));
    expect(reader.push(frame.subarray(0, 1))).toEqual([]);
    expect(reader.push(frame.subarray(1, 3))).toEqual([]);
    const frames = reader.push(frame.subarray(3));
    expect(frames).toHaveLength(1);
    expect(frames[0]!.fin).toBe(true);
    expect(frames[0]!.opcode).toBe(1);
    expect(frames[0]!.payload.toString('utf8')).toBe('hello');
  });

  it('encodeClientFrame 发 masked 帧，FrameReader 能还原；长度 >125 用 16 位扩展', () => {
    const payload = 'x'.repeat(300);
    const encoded = encodeClientFrame(1, payload);
    // 客户端帧的 MASK 位必须为 1。
    expect((encoded[1]! & 0x80) !== 0).toBe(true);
    expect(encoded[1]! & 0x7f).toBe(126);
    const frames = new FrameReader().push(encoded);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.payload.toString('utf8')).toBe(payload);
    expect(frames[0]!.opcode).toBe(1);
  });

  it('超过 65535 字节用 64 位长度，且解码往返', () => {
    const payload = Buffer.alloc(70_000, 0x61);
    const encoded = encodeClientFrame(2, payload);
    expect(encoded[1]! & 0x7f).toBe(127);
    const frames = new FrameReader().push(encoded);
    expect(frames[0]!.opcode).toBe(2);
    expect(frames[0]!.payload.length).toBe(payload.length);
    expect(frames[0]!.payload[0]).toBe(0x61);
  });

  it('一次 push 多个帧按顺序返回，未完成帧留在缓冲里', () => {
    const reader = new FrameReader();
    const first = serverFrame(1, Buffer.from('a'));
    const second = serverFrame(1, Buffer.from('b'));
    const combined = Buffer.concat([first, second.subarray(0, 2)]);
    const got = reader.push(combined);
    expect(got.map((frame) => frame.payload.toString())).toEqual(['a']);
    const rest = reader.push(second.subarray(2));
    expect(rest.map((frame) => frame.payload.toString())).toEqual(['b']);
  });
});
