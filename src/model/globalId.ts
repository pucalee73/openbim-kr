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

/**
 * 다른 객체에서 늘 같은 값으로 만들어지는 GlobalId (예: 요소 하나를 구성별로 나눠 내보낼 때의 부분).
 * 내보낼 때마다 바뀌면 받는 쪽에서 같은 부재인지 알 수 없다. 128비트 FNV-1a.
 */
export function derivedGlobalId(...from: readonly string[]): GlobalId {
  let n = 0x6c62272e07bb014262b821756295c58dn;
  for (const b of new TextEncoder().encode(from.join('|'))) n = ((n ^ BigInt(b)) * 0x0000000001000000000000000000013bn) & ((1n << 128n) - 1n);
  const bytes = Uint8Array.from({ length: 16 }, (_, i) => Number((n >> BigInt(8 * (15 - i))) & 255n));
  return bytesToGlobalId(bytes);
}
