// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { Writer, bytesField, doubleField, fieldsOf, numberField, textOf } from '../src/host/proto.ts';

describe('protobuf 最小编解码', () => {
  it('varint / string / double 往返', () => {
    const body = new Writer().int(1, 3103).string(2, 'AAPL').double(3, 1.5).finish();
    const fields = fieldsOf(body);
    expect(numberField(fields, 1)).toBe(3103);
    expect(textOf(bytesField(fields, 2))).toBe('AAPL');
    expect(doubleField(fields, 3)).toBeCloseTo(1.5);
  });

  it('嵌套消息按 bytes 取', () => {
    const inner = new Writer().int(1, 11).string(2, 'AAPL').finish();
    const outer = new Writer().bytes(3, inner).finish();
    const nested = fieldsOf(bytesField(fieldsOf(outer), 3)!);
    expect(numberField(nested, 1)).toBe(11);
    expect(textOf(bytesField(nested, 2))).toBe('AAPL');
  });
});
