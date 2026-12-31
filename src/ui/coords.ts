// 위도와 경도 읽기: 소수(37.5665), 도분초(37°33'59.4"N, 북위 37도 33분 59초), 지도에서 복사한 짝(37.5665, 126.9780)
export interface LatLon {
  readonly latitude: number;
  readonly longitude: number;
}

function one(s: string): { v: number; axis: 'lat' | 'lon' | null } | null {
  const axis = /[NS]|북위|남위/i.test(s) ? 'lat' : /[EW]|동경|서경/i.test(s) ? 'lon' : null;
  const minus = /[SW]|남위|서경/i.test(s);
  const body = s.replace(/북위|남위|동경|서경|[NSEW]/gi, '').replace(/[°도º'′’분"″”초:]+/g, ' ').trim();
  const n = body.split(/\s+/);
  if (!n.length || n.length > 3 || !n.every((x, i) => (i ? /^\d+(\.\d+)?$/ : /^-?\d+(\.\d+)?$/).test(x))) return null;
  const [d, m = 0, sec = 0] = n.map(Number) as [number, number?, number?];
  if (m >= 60 || sec >= 60) return null;
  const v = Math.abs(d) + m / 60 + sec / 3600;
  return { v: minus || n[0]!.startsWith('-') ? -v : v, axis };
}

const inside = (lat: number, lon: number): LatLon | null => (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { latitude: lat, longitude: lon } : null);

/** 위도와 경도의 짝. 순서가 뒤바뀐 것(126.9, 37.5)도 알아본다. 짝이 아니면 null */
export function readPair(s: string): LatLon | null {
  const text = s.trim().replace(/^\(|\)$/g, '');
  // 쉼표가 있으면 쉼표로, 없으면 방위 글자 뒤나 소수 둘 사이에서
  const parts = text.includes(',') ? text.split(',') : /[NS]\s*(?=\S)/i.test(text) ? text.split(/(?<=[NS])\s*/i) : /^-?\d+\.\d+\s+-?\d+\.\d+$/.test(text) ? text.split(/\s+/) : [];
  if (parts.length !== 2) return null;
  const [a, b] = [one(parts[0]!), one(parts[1]!)];
  if (!a || !b || (a.axis && a.axis === b.axis)) return null;
  return a.axis === 'lon' || b.axis === 'lat' || Math.abs(a.v) > 90 ? inside(b.v, a.v) : inside(a.v, b.v);
}

/** 위도나 경도 하나. 읽을 수 없거나 범위를 벗어나면 null */
export function readAngle(s: string, axis: 'lat' | 'lon'): number | null {
  const r = one(s.trim());
  return r && (!r.axis || r.axis === axis) && Math.abs(r.v) <= (axis === 'lat' ? 90 : 180) ? r.v : null;
}
