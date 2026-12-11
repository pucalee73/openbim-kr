// IFC GlobalId: 128비트 UUID를 IFC 전용 64진수 22자로 압축한 식별자.
// 모든 객체는 생성 순간 GlobalId를 받고 평생 유지한다. 순번 ID는 쓰지 않는다.

const IFC_BASE64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

export type GlobalId = string & { readonly __brand: 'GlobalId' };

/** UUID v4 기반 새 GlobalId */
export function newGlobalId(): GlobalId {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // 버전 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 변형
  return bytesToGlobalId(bytes);
}

export function bytesToGlobalId(bytes: Uint8Array): GlobalId {
  if (bytes.length !== 16) throw new Error('GlobalId는 16바이트에서 만들어야 합니다');
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = '';
  for (let i = 0; i < 22; i++) {
    s = IFC_BASE64[Number(n & 63n)] + s;
    n >>= 6n;
  }
  return s as GlobalId;
}

/** 형식 검사: 22자, IFC 64진수 문자, 첫 글자는 0–3 (128비트 범위) */
export function isGlobalId(value: string): value is GlobalId {
  return /^[0-3][0-9A-Za-z_$]{21}$/.test(value);
}
