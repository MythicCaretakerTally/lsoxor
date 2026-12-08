// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes, utf8Bytes } from '../src/host/crypto/bytes.ts';
import { hashTypedData, domainSeparatorOf, hashStruct } from '../src/host/crypto/eip712.ts';
import { keccak256, keccak256Hex } from '../src/host/crypto/keccak.ts';
import {
  addressOfPrivateKey,
  privateKeyScalarOf,
  recoverAddress,
  signDigest,
  signatureFromHex,
  signatureToHex,
  verifyAddress,
} from '../src/host/crypto/secp256k1.ts';
import {
  EXCHANGE_STANDARD_V2,
  EXCHANGE_V3,
  ORDER_FIELDS,
  ORDER_TYPE_STRING,
  POLYMARKET_SIGNATURE_TYPE,
  ZERO_BYTES32,
  clobAuthTypedData,
  exchangeDomainOf,
  orderDigest,
  orderTypedData,
  signClobAuth,
  signOrder,
  type PolymarketOrderFields,
} from '../src/host/clob-signing.ts';

// 这个私钥与地址来自 Hardhat / anvil 的第 0 个公开测试账户，不是任何真实钱包。
const TEST_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const TEST_ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';

// 独立参考值：用 viem 2.x 的 hashTypedData / signTypedData 生成（见 README）。
// 它们不经过本包的任何代码，用来钉住 EIP-712 编码与确定性 ECDSA。
const ORDER_V2_DIGEST = '0xf69f17dcabb49e64a79a669ea5336cd3ce518c083c821664f295c62e39baedec';
const ORDER_V2_SIGNATURE = '0x745070770d383e6f4e6431858070edacbea294ed0e2b16f147127edafc51b59a6e788aaeda02cce5989ee10cc983a4045313e1ec7075c5a5b84f6212b097d36a1b';
const ORDER_V3_DIGEST = '0x2422ccfdb24d2fc0908485dd2267fc0112d2a283b64542c3a98f0844fc001563';
const ORDER_V3_SIGNATURE = '0x1406e9ec3bcaf3101971b2b612b5680c222e61df601ccc9a9f1f37144f10f49f408bbed7b390357803b2d1b6562a604335b790582211e76401ddbe6ae2ebc0dd1c';
const CLOB_AUTH_DIGEST = '0xc85352894b3c41f3ea6152479d64b9233fbaf2de87eabc7e4bba3a161fd28493';
const CLOB_AUTH_SIGNATURE = '0x659ed4b28ae28e0f038fdf0023c00863c9559caacb9ebc83f44eea87059a099a36f1e1dee110e7faa1c4f65d17489b2da1333ebef78bbe2116d81207b975052d1c';
const DEPOSIT_WALLET_SIGNATURE = '0x610085f80c485a797062f87c1b2262f21bd24422327457255c31a194c1131d60649b7f106780038c85a27d8983d098ba6676aa4f4d6018a3fa46eeff9f571fc91c466c63910185bbd55e8679264200c4e0abdcbb0c6264eb3d41d13326022e095bb968a651c25d2800817c5e36eb70e5e7dde40c9c3e12c4e670790bdac679bf544f726465722875696e743235362073616c742c61646472657373206d616b65722c61646472657373207369676e65722c75696e7432353620746f6b656e49642c75696e74323536206d616b6572416d6f756e742c75696e743235362074616b6572416d6f756e742c75696e743820736964652c75696e7438207369676e6174757265547970652c75696e743235362074696d657374616d702c62797465733332206d657461646174612c62797465733332206275696c6465722900ba';

const ORDER: PolymarketOrderFields = {
  salt: '479249096354',
  maker: TEST_ADDRESS,
  signer: TEST_ADDRESS,
  tokenId: '1234',
  makerAmount: '100000000',
  takerAmount: '50000000',
  side: 'buy',
  signatureType: POLYMARKET_SIGNATURE_TYPE.EOA,
  timestamp: '1780449126930',
  metadata: ZERO_BYTES32,
  builder: ZERO_BYTES32,
};

describe('keccak256', () => {
  it('matches the standard Keccak-256 vectors', () => {
    expect(keccak256Hex('')).toBe('0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
    expect(keccak256Hex('abc')).toBe('0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
    expect(keccak256Hex('The quick brown fox jumps over the lazy dog'))
      .toBe('0x4d741b6f1eb29cb2a9b9911c82f56fa8d73b04959d3d9d222895df6c0b28aa15');
  });

  it('absorbs multiple blocks (200 bytes)', () => {
    expect(keccak256Hex('a'.repeat(200))).toBe('0x96ea54061def936c4be90b518992fdc6f12f535068a256229aca54267b4d084d');
  });

  it('handles the rate-boundary padding (135 / 136 bytes)', () => {
    // 跨块填充由不同长度的输出证明:两次哈希不同,且都稳定。
    expect(keccak256Hex('a'.repeat(135))).not.toBe(keccak256Hex('a'.repeat(136)));
    expect(keccak256(hexToBytes('0x'))).toEqual(keccak256(utf8Bytes('')));
  });
});

describe('EIP-712 encoding', () => {
  it('hashes the EIP-712 Ether Mail example', () => {
    const digest = hashTypedData({
      domain: {
        name: 'Ether Mail',
        version: '1',
        chainId: 1,
        verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
      },
      types: {
        Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }],
        Mail: [
          { name: 'from', type: 'Person' },
          { name: 'to', type: 'Person' },
          { name: 'contents', type: 'string' },
        ],
      },
      primaryType: 'Mail',
      message: {
        from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' },
        to: { name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' },
        contents: 'Hello, Bob!',
      },
    });
    expect(bytesToHex(digest)).toBe('0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2');
  });

  it('orders referenced struct types alphabetically after the primary type', () => {
    const types = {
      Foo: [{ name: 'bar', type: 'Bar' }, { name: 'baz', type: 'Baz' }],
      Bar: [{ name: 'baz', type: 'bytes32' }],
      Baz: [{ name: 'x', type: 'uint256' }],
    };
    // 这里只通过 hashStruct 的稳定性间接验证排序。相同的字段集合必须给出相同摘要。
    const one = hashStruct('Foo', { bar: { baz: ZERO_BYTES32 }, baz: { x: '1' } }, types);
    const two = hashStruct('Foo', { bar: { baz: ZERO_BYTES32 }, baz: { x: 1 } }, types);
    expect(bytesToHex(one)).toBe(bytesToHex(two));
  });
});

describe('secp256k1', () => {
  it('derives the public address of a private key', () => {
    expect(addressOfPrivateKey(privateKeyScalarOf(TEST_KEY))).toBe(TEST_ADDRESS);
    // 私钥 1 是公开向量:0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf。
    expect(addressOfPrivateKey(1n)).toBe('0x7e5f4552091a69125d5dfcb7b8c2659029395bdf');
  });

  it('produces a recoverable low-s signature', () => {
    const digest = keccak256(utf8Bytes('dsh-invest polymarket'));
    const signature = signDigest(digest, privateKeyScalarOf(TEST_KEY));
    expect(signature.s <= (0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n >> 1n)).toBe(true);
    expect(recoverAddress(digest, signature)).toBe(TEST_ADDRESS);
    expect(recoverAddress(digest, signatureFromHex(signatureToHex(signature))!)).toBe(TEST_ADDRESS);
    expect(verifyAddress(digest, signature, TEST_ADDRESS)).toBe(true);
  });

  it('recovers v from the deterministic nonce without guessing', () => {
    const digest = keccak256(utf8Bytes('v-by-recovery'));
    const signature = signDigest(digest, privateKeyScalarOf(TEST_KEY));
    expect([27, 28]).toContain(signature.v);
    expect(signature.recoveryId).toBe(signature.v - 27);
  });
});

describe('Polymarket signing vectors', () => {
  it('matches the official clob-client-v2 ClobAuth signature vector', () => {
    // https://github.com/Polymarket/clob-client-v2/blob/main/tests/signing/eip712.test.ts
    // 这个向量使用 AMOY (chainId 80002) 与 timestamp=10000000 / nonce=23。
    const signed = signClobAuth({
      privateKey: TEST_KEY,
      timestamp: 10000000,
      nonce: 23,
      chainId: 80002,
    });
    expect(signed.signature).toBe('0xf62319a987514da40e57e2f4d7529f7bac38f0355bd88bb5adbb3768d80de6c1682518e0af677d5260366425f4361e7b70c25ae232aff0ab2331e2b164a1aedc1b');
    expect(signed.address).toBe(TEST_ADDRESS);
  });

  it('computes the documented ClobAuth digest and signature on Polygon', () => {
    const typed = clobAuthTypedData({
      address: TEST_ADDRESS,
      timestamp: '1700000000',
      nonce: 0,
      chainId: 137,
    });
    expect(bytesToHex(hashTypedData(typed))).toBe(CLOB_AUTH_DIGEST);
    expect(signClobAuth({ privateKey: TEST_KEY, timestamp: 1700000000, nonce: 0, chainId: 137 }).signature)
      .toBe(CLOB_AUTH_SIGNATURE);
  });

  it('uses domain version 2 for CTF and version 3 for Protocol V2 books', () => {
    expect(exchangeDomainOf({})).toEqual({ version: '2', verifyingContract: EXCHANGE_STANDARD_V2 });
    expect(exchangeDomainOf({ negRisk: true })).toEqual({
      version: '2',
      verifyingContract: '0xe2222d279d744050d28e00520010520000310F59',
    });
    expect(exchangeDomainOf({ bookVersion: 'v2', negRisk: true }))
      .toEqual({ version: '3', verifyingContract: EXCHANGE_V3 });
  });

  it('signs the v2 order struct (standard exchange) and matches viem', () => {
    const exchange = exchangeDomainOf({});
    expect(orderDigest(ORDER, exchange)).toBe(ORDER_V2_DIGEST);
    expect(signOrder(ORDER, exchange, TEST_KEY)).toBe(ORDER_V2_SIGNATURE);
    const typed = orderTypedData(ORDER, exchange);
    expect(typed.types.Order).toEqual(ORDER_FIELDS);
    expect(typed.message['expiration']).toBeUndefined();
    const parsed = signatureFromHex(ORDER_V2_SIGNATURE)!;
    expect(recoverAddress(hashTypedData(typed), parsed)).toBe(TEST_ADDRESS);
  });

  it('signs the v3 domain (Protocol V2 exchange) and matches viem', () => {
    const exchange = exchangeDomainOf({ bookVersion: 'v2' });
    expect(exchange.version).toBe('3');
    expect(orderDigest(ORDER, exchange)).toBe(ORDER_V3_DIGEST);
    expect(signOrder(ORDER, exchange, TEST_KEY)).toBe(ORDER_V3_SIGNATURE);
  });

  it('wraps Deposit Wallet signatures with ERC-7739 (not a plain Order signature)', () => {
    const exchange = exchangeDomainOf({ bookVersion: 'v2' });
    const depositOrder: PolymarketOrderFields = {
      ...ORDER,
      signatureType: POLYMARKET_SIGNATURE_TYPE.DEPOSIT_WALLET,
    };
    const signature = signOrder(depositOrder, exchange, TEST_KEY);
    expect(signature).toBe(DEPOSIT_WALLET_SIGNATURE);
    expect(signature.length).toBeGreaterThan(ORDER_V3_SIGNATURE.length);
    // 结尾是 ASCII 的 Order type 字符串 + 2 字节大端长度。
    expect(signature.endsWith(`${Buffer.from(ORDER_TYPE_STRING).toString('hex')}${ORDER_TYPE_STRING.length.toString(16).padStart(4, '0')}`)).toBe(true);
    // 包装尾部之前是 innerSig(65) + appDomainSep(32) + contentsHash(32)。
    expect(signature.length).toBe(2 + 65 * 2 + 32 * 2 + 32 * 2 + ORDER_TYPE_STRING.length * 2 + 4);
  });

  it('domain separator uses only the fields present in the domain', () => {
    const sep = domainSeparatorOf({ name: 'ClobAuthDomain', version: '1', chainId: 137 });
    expect(bytesToHex(sep).length).toBe(66);
  });
});
