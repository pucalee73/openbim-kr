import { describe, expect, it } from 'vitest';
import { snapToLines, type SnapLine } from '../../src/geometry/lineSnap';
import { edgeOsnaps, modelOsnaps } from '../../src/geometry/osnap';

const half: SnapLine = { seg: [[1000, 0, 1], [-1000, 0]] }; // 위쪽 반원, 반지름 1000
const base = { toScreen: (p: readonly [number, number]) => ({ x: p[0] / 10, y: -p[1] / 10 }), increment: 0 };
const at = (x: number, y: number) => ({ at: [x, y] as const, mouse: { x: x / 10, y: -y / 10 } });

describe('오브젝트 스냅', () => {
  it('변의 점들', () => {
    expect(edgeOsnaps([[0, 0], [1000, 0]])).toEqual([{ p: [500, 0], kind: 'mid' }]);
    const k = edgeOsnaps(half.seg);
    expect(k.filter((o) => o.kind === 'quad')).toHaveLength(3);
    expect(k.some((o) => o.kind === 'mid')).toBe(false);
  });
  it('선 원의 사분점은 가장 높은 점', () => {
    const q = modelOsnaps({ owner: 'x', pts: [[0, 0, 1000], [707.107, 0, 1707.107], [1000, 0, 2000]].map((p) => p as [number, number, number]) as never });
    expect(q.length).toBeGreaterThan(0);
    const arch = modelOsnaps({ owner: 'x', pts: [[0, 500, 2000], [1000, 500, 3000], [2000, 500, 2000]] });
    const top = arch.filter((o) => o.kind === 'quad').sort((a, b) => b.p[2] - a.p[2])[0]!;
    expect(top.p[0]).toBeCloseTo(1000, 3);
    expect(top.p[2]).toBeCloseTo(3000, 3);
  });
  it('접점이 근처점보다 먼저. 멀어지면 근처점', () => {
    // (2000, 0)에서 그은 접선은 60° 자리에 닿는다
    const T = [500, 866.03] as const;
    const on = (deg: number) => [1000 * Math.cos((deg * Math.PI) / 180), 1000 * Math.sin((deg * Math.PI) / 180)] as const;
    const snap = (deg: number, tangent: boolean) => snapToLines({ ...base, ...at(...on(deg)), lines: [half], anchor: [2000, 0], points: true, tangent })!;
    for (const deg of [60, 53, 68]) {
      const s = snap(deg, true);
      expect(s.kind).toBe('tan');
      expect(s.p[0]).toBeCloseTo(T[0], 1);
      expect(s.p[1]).toBeCloseTo(T[1], 1);
    }
    expect(snap(60, false).kind).toBe('near');
    expect(snap(40, true).kind).toBe('near');
    expect(snap(89, true).kind).toBe('quad');
  });
  it('중간점', () => {
    const l: SnapLine = { seg: [[0, 0], [2000, 0]] };
    expect(snapToLines({ ...base, ...at(1050, 20), lines: [l], points: true })).toMatchObject({ kind: 'mid', p: [1000, 0] });
    expect(snapToLines({ ...base, ...at(1300, 20), lines: [l], points: true })!.kind).toBe('near');
    expect(snapToLines({ ...base, ...at(1050, 20), lines: [l] })!.kind).toBe('near');
  });
  it('Ortho로 방향이 고정되면 교점이 중간점보다 먼저 (선이 기울지 않게)', () => {
    const l: SnapLine = { seg: [[-1000, -960], [1000, 1040]] };
    const s = snapToLines({ ...base, ...at(0, 20), lines: [l], anchor: [-2000, 0], ortho: 0, points: true })!;
    expect(s.kind).toBe('cross');
    expect(s.p[1]).toBeCloseTo(0, 6);
  });
});
