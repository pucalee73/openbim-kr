import { describe, expect, it } from 'vitest';
import { readAngle, readPair } from '../../src/ui/coords';

const near = (s: string) => { const p = readPair(s); return p && [p.latitude, p.longitude].map((v) => Math.round(v * 1e4) / 1e4); };

describe('위도와 경도 읽기', () => {
  it('지도에서 복사한 짝', () => {
    for (const s of ['37.5665, 126.9780', '37.5665,126.978', '(37.5665, 126.978)', '126.978, 37.5665', '37.5665 126.978', '37.5665N 126.978E']) expect(near(s)).toEqual([37.5665, 126.978]);
    expect(near(`37°33'59.4"N 126°58'40.8"E`)).toEqual([37.5665, 126.978]);
    expect(near('북위 37도 33분 59.4초, 동경 126도 58분 40.8초')).toEqual([37.5665, 126.978]);
    expect(near('33.87°S, 151.21°E')).toEqual([-33.87, 151.21]);
  });
  it('하나만 있거나 말이 안 되는 것은 짝이 아니다', () => {
    for (const s of ['37.5665', '37 33 59', '95, 200', '서울', '', '37.5, 127.0, 3', '37N, 38N']) expect(readPair(s)).toBeNull();
  });
  it('하나씩', () => {
    expect(readAngle('37.5', 'lat')).toBe(37.5);
    expect(readAngle('37 30', 'lat')).toBe(37.5);
    expect(readAngle('-33.5', 'lat')).toBe(-33.5);
    expect(readAngle('126.9', 'lat')).toBeNull();
    expect(readAngle('126.9', 'lon')).toBe(126.9);
    expect(readAngle('37 75', 'lat')).toBeNull();
    expect(readAngle('37.5E', 'lat')).toBeNull();
  });
});
