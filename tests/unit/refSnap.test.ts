// 참조 평면 스냅 (결정사항 2026-12-27 (11))
import { describe, expect, it } from 'vitest';
import type { SnapLine } from '../../src/geometry/lineSnap';
import { refCrossings, snapAlong, snapBody, traceOf } from '../../src/geometry/refSnap';
import { planeFrame, type Vec3 } from '../../src/geometry/workPlane';
import type { Point2 } from '../../src/model/types';

const line = (a: Point2, b: Point2, name = 'r'): SnapLine => ({ seg: [[a[0], a[1]], [b[0], b[1]]], name });
const box: Point2[] = [[-400, -150], [400, -150], [400, 150], [-400, 150]];
const V = line([1000, 0], [1000, 5000]);
const H = line([0, 3000], [6000, 3000]);

describe('물체를 참조 평면에', () => {
  const at = (raw: Point2, lines: SnapLine[], increment = 10) => snapBody({ raw, points: box, lines, near: 50, increment });
  it('가까운 옆면이 붙고, 나머지 방향은 간격에 맞춘다', () => {
    expect(at([1430, 1234], [V])!.at).toEqual([1400, 1230]); // 왼쪽 면
    expect(at([571, 1234], [V])!.at).toEqual([600, 1230]); // 오른쪽 면
    expect(at([1030, 1234], [V])!.at).toEqual([1000, 1230]); // 가운데
    expect(at([1200, 1234], [V])).toBeNull();
  });
  it('두 평면이 만나는 구석에서는 양쪽에', () => {
    const s = at([1420, 2830], [V, H])!;
    s.at.forEach((v, i) => expect(v).toBeCloseTo([1400, 2850][i]!, 6));
    expect(s.lines).toHaveLength(2);
  });
  it('그은 길이를 벗어난 곳에서는 붙지 않는다', () => {
    expect(at([1430, 5100], [V])).not.toBeNull(); // 물체가 아직 걸친다
    expect(at([1430, 6000], [V])).toBeNull();
  });
  it('비스듬한 평면에는 모서리가 닿는다', () => {
    const d = line([0, 0], [4000, 4000]);
    const s = snapBody({ raw: [2400, 1808], points: box, lines: [d], near: 60, increment: 0 })!;
    const off = box.map(([x, y]) => (s.at[1] + y - s.at[0] - x) / Math.SQRT2);
    expect(Math.max(...off)).toBeCloseTo(0, 6);
  });
});

describe('선', () => {
  it('평면도에서는 수직면만, 옆에서 보면 수평면도 선이 된다', () => {
    const up: Vec3[] = [[0, 0, 0], [0, 0, 3000], [4000, 0, 0], [4000, 0, 3000]];
    const flat: Vec3[] = [[0, 0, 2000], [0, 5000, 2000], [4000, 0, 2000], [4000, 5000, 2000]];
    const tilt: Vec3[] = [[0, 0, 0], [0, 5000, 0], [3000, 0, 3000], [3000, 5000, 3000]];
    const plan = planeFrame({ z: 0 });
    const side = planeFrame({ line: [[0, 0], [1000, 0]] });
    expect(traceOf(up, plan, 'a')!.seg.map((p) => p[0]).sort()).toEqual([0, 4000]);
    expect([traceOf(flat, plan, 'a'), traceOf(tilt, plan, 'a'), traceOf(up, side, 'a')]).toEqual([null, null, null]);
    expect(traceOf(flat, side, 'a')!.seg.map((p) => p[1])).toEqual([2000, 2000]);
    expect(traceOf(tilt, side, 'a')!.seg.every((p) => Math.abs(p[0]! - p[1]!) < 1e-6)).toBe(true);
  });
  it('만나는 점은 두 선의 길이 안에서만', () => {
    expect(refCrossings([V, H])).toEqual([[1000, 3000]]);
    expect(refCrossings([V, line([2000, 3000], [6000, 3000])])).toEqual([]);
  });
  it('벽의 문·창은 옆이나 가운데를', () => {
    const o = { a: [0, 0] as Point2, b: [8000, 0] as Point2, width: 1200, lines: [V], near: 40 };
    expect([snapAlong({ ...o, s: 1620 })!.s, snapAlong({ ...o, s: 380 })!.s, snapAlong({ ...o, s: 1010 })!.s, snapAlong({ ...o, s: 1300 })]).toEqual([1600, 400, 1000, null]);
  });
});
