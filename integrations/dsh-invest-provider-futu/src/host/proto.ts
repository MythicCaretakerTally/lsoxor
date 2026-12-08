// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 最小 protobuf 编解码（只覆盖本包用到的消息）。
 *
 * 不引 protobufjs：包内不许有运行期依赖。字段号来自 `docs/protocol.md`，
 * 由 `futu-api@10.12.7208` 的 `.proto` 转录。
 */

const WIRE_VARINT = 0;
const WIRE_64BIT = 1;
const WIRE_LEN = 2;

export interface Field {
  readonly field: number;
  readonly wire: number;
  readonly value: number | Uint8Array;
  /** 逐笔序号可能超出安全整数范围，保留原始编码供去重。 */
  readonly raw?: Uint8Array;
}

function varintOf(value: number | bigint): number[] {
  // int32 负数按 64 位二补数编码（-1 是 10 个 0xFF），与 protobuf 的 int32 线格式一致。
  let left = BigInt.asUintN(64, typeof value === 'bigint' ? value : BigInt(Math.floor(value)));
  const out: number[] = [];
  do {
    const byte = Number(left & 0x7fn);
    left >>= 7n;
    out.push(left > 0n ? byte + 128 : byte);
  } while (left > 0n);
  return out;
}

export class Writer {
  private readonly parts: number[] = [];

  tag(field: number, wire: number): this {
    this.parts.push(...varintOf((field << 3) | wire));
    return this;
  }

  int(field: number, value: number | bigint): this {
    this.tag(field, WIRE_VARINT);
    this.parts.push(...varintOf(value));
    return this;
  }

  bytes(field: number, value: Uint8Array): this {
    this.tag(field, WIRE_LEN);
    this.parts.push(...varintOf(value.length), ...value);
    return this;
  }

  string(field: number, value: string): this {
    return this.bytes(field, new TextEncoder().encode(value));
  }

  double(field: number, value: number): this {
    this.tag(field, WIRE_64BIT);
    const buffer = new ArrayBuffer(8);
    new DataView(buffer).setFloat64(0, value, true);
    this.parts.push(...new Uint8Array(buffer));
    return this;
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

function readVarint(bytes: Uint8Array, at: number): { value: number; next: number } {
  let value = 0;
  let shift = 1;
  let index = at;
  for (;;) {
    const byte = bytes[index++];
    if (byte === undefined) throw new Error('protobuf 截断（varint）');
    if (index - at > 10 || (index - at === 10 && byte > 1)) throw new Error('protobuf varint 溢出');
    value += (byte & 0x7f) * shift;
    if ((byte & 0x80) === 0) return { value, next: index };
    shift *= 128;
  }
}

/** uint64 字段可能超过 JS 安全整数；按原始字节或已读数值还原成 bigint。 */
function bigVarintOf(bytes: Uint8Array): bigint {
  let value = 0n;
  let shift = 0n;
  for (const byte of bytes) {
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return value;
    shift += 7n;
  }
  throw new Error('protobuf 截断（varint）');
}

/** 把一段消息拆成字段列表（重复字段就是多条）。 */
export function fieldsOf(bytes: Uint8Array): Field[] {
  const out: Field[] = [];
  let at = 0;
  while (at < bytes.length) {
    const tag = readVarint(bytes, at);
    at = tag.next;
    const field = Math.floor(tag.value / 8);
    const wire = tag.value % 8;
    if (wire === WIRE_VARINT) {
      const read = readVarint(bytes, at);
      out.push({ field, wire, value: read.value, ...(Number.isSafeInteger(read.value) ? {} : { raw: bytes.subarray(at, read.next) }) });
      at = read.next;
    } else if (wire === WIRE_LEN) {
      const length = readVarint(bytes, at);
      at = length.next;
      if (length.value > bytes.length - at) throw new Error('protobuf 截断（bytes）');
      out.push({ field, wire, value: bytes.subarray(at, at + length.value) });
      at += length.value;
    } else if (wire === WIRE_64BIT) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + at, 8);
      out.push({ field, wire, value: view.getFloat64(0, true) });
      at += 8;
    } else {
      throw new Error(`不支持的 protobuf wire type ${wire}`);
    }
  }
  return out;
}

export function numberField(fields: readonly Field[], field: number): number | undefined {
  const one = fields.find((entry) => entry.field === field && entry.wire === WIRE_VARINT);
  if (one?.raw && one.raw.length === 10) return Number(BigInt.asIntN(64, bigVarintOf(one.raw)));
  return typeof one?.value === 'number' ? one.value : undefined;
}

/** uint64 字段：保留完整精度（orderID / accID / connID 都会超过 2^53）。 */
export function uint64Field(fields: readonly Field[], field: number): bigint | undefined {
  const one = fields.find((entry) => entry.field === field && entry.wire === WIRE_VARINT);
  if (one === undefined) return undefined;
  if (one.raw !== undefined) return bigVarintOf(one.raw);
  if (typeof one.value === 'number') return BigInt(one.value);
  return undefined;
}

export function doubleField(fields: readonly Field[], field: number): number | undefined {
  const one = fields.find((entry) => entry.field === field && entry.wire === WIRE_64BIT);
  return typeof one?.value === 'number' ? one.value : undefined;
}

export function bytesField(fields: readonly Field[], field: number): Uint8Array | undefined {
  const one = fields.find((entry) => entry.field === field && entry.wire === WIRE_LEN);
  return one?.value instanceof Uint8Array ? one.value : undefined;
}

export function allBytesOf(fields: readonly Field[], field: number): Uint8Array[] {
  return fields.filter((entry) => entry.field === field && entry.wire === WIRE_LEN)
    .map((entry) => entry.value as Uint8Array);
}

export function textOf(bytes: Uint8Array | undefined): string | undefined {
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
}
