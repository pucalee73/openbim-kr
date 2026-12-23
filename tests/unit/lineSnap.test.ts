import { describe, expect, it } from 'vitest';
import { snapToLines, type SnapLine } from '../../src/geometry/lineSnap';
import type { Point2 } from '../../src/model/types';

// 1 px = 10 mm
const toScreen = (p: Point2) => ({ x: p[0] / 10, y: -p[1] / 10 });
const run = (lines: SnapLine[], at: Point2, o: { anchor?: Point2; ortho?: number; increment?: number; skipAnchorLine?: boolean } = {}) => {
  const r = snapToLines({ lines, at, mouse: toScreen(at), toScreen, ...o });
  return r && { kind: r.kind, p: r.p.map((v) => Math.round(v * 100) / 100) };
};
const H: SnapLine = { seg: [[0, 0], [1005, 0]] };
const D: SnapLine = { seg: [[0, 0], [3000, 3000]] };
const LEVEL: SnapLine = { seg: [[0, 3000], [1000, 3000]], infinite: true, name: '2층' };

describe('선 스냅', () => {
  it('근처점: 8 px 안, 스냅 증분, 선 끝을 넘지 않음', () => {
    expect(run([H], [503, 70])).toEqual({ kind: 'near', p: [503, 0] });
    expect(run([H], [503, 70], { increment: 10 })).toEqual({ kind: 'near', p: [500, 0] });
    expect(run([H], [1040, 20], { increment: 10 })).toEqual({ kind: 'near', p: [1005, 0] });
    expect(run([H], [503, 90])).toBeNull();
    expect(run([H, { seg: [[0, 60], [1000, 60]] }], [500, 50])!.p).toEqual([500, 60]);
  });

  it('직각: 기준점에서 내린 발 근처면 발에, 멀면 근처점. 선 밖의 발은 안 됨', () => {
    expect(run([D], [1040, 980], { anchor: [2000, 0] })).toEqual({ kind: 'perp', p: [1000, 1000] });
    expect(run([D], [2000, 2010], { anchor: [2000, 0] })!.kind).toBe('near');
    expect(run([H], [1000, 10], { anchor: [2000, 500] })!.kind).toBe('near');
  });

  it('Ortho 방향이 고정되면 그 방향과의 교차점만, 만나지 않으면 없음', () => {
    expect(run([D], [1030, 1000], { anchor: [0, 1000], ortho: 0 })).toEqual({ kind: 'cross', p: [1000, 1000] });
    expect(run([H], [500, 30], { anchor: [0, 40], ortho: 0 })).toBeNull();
    // 앞 점이 놓인 선은 뺀다
    expect(run([H], [500, 30], { anchor: [200, 0], skipAnchorLine: true })).toBeNull();
    expect(run([H], [500, 30], { anchor: [200, 0] })!.kind).toBe('near');
  });

  it('레벨 면(끝없는 선): 높이는 레벨에, 가로는 기준점에서 증분', () => {
    expect(run([LEVEL], [5030, 2950], { anchor: [5003, 0] })).toEqual({ kind: 'perp', p: [5003, 3000] });
    expect(run([LEVEL], [-9007, 2950], { anchor: [5003, 0], increment: 10 })).toEqual({ kind: 'near', p: [-9007, 3000] });
  });

  it('호: 반지름 위의 점, 직각은 중심 방향, 호가 없는 쪽은 안 됨', () => {
    const arc: SnapLine = { seg: [[1000, 0, 1], [-1000, 0]] }; // 위쪽 반원
    expect(run([arc], [30, 1050])!.p[1]).toBeCloseTo(999.5, 0);
    expect(run([arc], [30, 1050], { anchor: [0, 3000] })).toEqual({ kind: 'perp', p: [0, 1000] });
    expect(run([arc], [0, -1000])).toBeNull();
    expect(run([arc], [820, 600], { anchor: [0, 600], ortho: 0 })).toEqual({ kind: 'cross', p: [800, 600] });
  });
});
