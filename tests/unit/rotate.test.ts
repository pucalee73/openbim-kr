import { describe, expect, it } from 'vitest';
import { snapDirection } from '../../src/geometry/directionSnap';
import { transformEdges } from '../../src/geometry/sketchEdges';
import { formKeyPoints, solidForm, transformForm } from '../../src/model/forms';
import { transformPoint, transformProfile, type PlaneTransform } from '../../src/model/profile';
import type { InPlaceForm, Profile } from '../../src/model/types';

const turn = (angle: number, c: readonly [number, number] = [0, 0]): PlaneTransform => ({ kind: 'rotate', c, angle });
const deg = (d: number) => (d * Math.PI) / 180;

describe('회전 변환', () => {
  it('90° 배수는 딱 떨어진다', () => {
    expect(transformPoint([1000, 0], turn(90))).toEqual([0, 1000]);
    expect(transformPoint([1500, 200], turn(-90, [1000, 200]))).toEqual([1000, -300]);
    expect(transformPoint([1500, 200], turn(180, [1000, 200]))).toEqual([500, 200]);
  });
  it('프로파일: 호 중간점도 함께 돌고 방향은 반시계 그대로', () => {
    const p: Profile = { outer: [[0, 0], [2000, 0], [2000, 1000], [0, 1000]], arcs: [{ edge: 1, mid: [2500, 500] }] };
    const r = transformProfile(p, turn(90));
    expect(r.outer).toContainEqual([0, 2000]);
    expect(r.arcs?.[0]?.mid[0]).toBeCloseTo(-500, 6);
    expect(r.arcs?.[0]?.mid[1]).toBeCloseTo(2500, 6);
  });
  it('스케치 변 하나를 돌리면 이어진 변이 따라온다', () => {
    const r = transformEdges({ loops: [], opens: [[[0, 0], [1000, 0], [1000, 1000]]] }, [{ set: 'opens', i: 0, ei: 0 }], turn(90, [0, 0]))!;
    expect(r.opens[0]!.map((v) => [v[0], v[1]])).toEqual([[0, 0], [0, 1000], [1000, 1000]]);
  });

  const sq: Profile = { outer: [[-50, -20], [50, -20], [50, 20], [-50, 20]] };
  const forms: [string, InPlaceForm][] = [
    ['회전(수직면)', { id: 'a', kind: 'revolve', plane: { line: [[1000, 0], [1001, 0]] }, axis: [[0, 0], [0, 1000]], startAngle: 0, endAngle: 270, profile: { outer: [[200, 0], [500, 0], [500, 800], [200, 800]] } } as any],
    ['회전(수평면)', { id: 'a', kind: 'revolve', plane: { z: 100 }, axis: [[0, 0], [1000, 0]], startAngle: 0, endAngle: 90, profile: { outer: [[0, 200], [500, 200], [500, 400], [0, 400]] } } as any],
    ['스윕(수직면)', { id: 'a', kind: 'sweep', plane: { line: [[0, 0], [1, 0]] }, path: { points: [[0, 0], [0, 2000], [1500, 2000]] }, profile: sq } as any],
    ['3D 스윕(수직으로 시작)', { id: 'a', kind: 'sweep3d', path: { points: [[0, 0, 0], [0, 0, 900], [3000, 0, 2400], [3000, 2000, 2400]] }, profile: sq } as any],
    ['3D 스윕(비스듬히 시작)', { id: 'a', kind: 'sweep3d', path: { points: [[0, 0, 0], [3000, 0, 1500], [3000, 2000, 1500]] }, profile: sq } as any],
  ];
  for (const [name, f] of forms) {
    it(`${name}: 돌린 형상의 점 = 형상의 점을 돌린 것`, () => {
      for (const a of [30, 90, -137.5]) {
        const T = turn(a, [700, -300]);
        const want = formKeyPoints(solidForm(f)).map((p) => [...transformPoint([p[0], p[1]], T), p[2]]);
        const got = formKeyPoints(solidForm(transformForm(f, T)));
        // 저장 순서가 바뀔 수 있어 가장 가까운 점으로 견준다
        for (const w of want) expect(Math.min(...got.map((g) => Math.hypot(g[0] - w[0]!, g[1] - w[1]!, g[2] - w[2]!)))).toBeLessThan(0.05);
      }
    });
  }
});

describe('방향 스냅', () => {
  const slanted = { seg: [[0, 0], [Math.cos(deg(20)) * 1000, Math.sin(deg(20)) * 1000]] as const };
  const go = (raw: number, anchor: readonly [number, number] = [0, 500], tangent: readonly [number, number] | null = null) => snapDirection({ anchor, raw: deg(raw), lines: [slanted], tangent, tol: deg(3) });
  it('평행·직각 ±3° 안이면 맞춘다', () => {
    expect(go(22)).toMatchObject({ kind: 'parallel' });
    expect(go(22)!.ang).toBeCloseTo(deg(20), 9);
    expect(go(-158)!.ang).toBeCloseTo(deg(-160), 9);
    expect(go(108.5)).toMatchObject({ kind: 'perp' });
    expect(go(108.5)!.ang).toBeCloseTo(deg(110), 9);
    expect(go(-71)!.ang).toBeCloseTo(deg(-70), 9);
    expect(go(25)).toBeNull();
  });
  it('선 끝에서 이어 그리면 연장, 그 선 위로 되돌아가는 방향은 빼기', () => {
    const end = [Math.cos(deg(20)) * 1000, Math.sin(deg(20)) * 1000] as const;
    expect(go(21, end)).toMatchObject({ kind: 'extend' });
    expect(go(-159, end)).toBeNull();
    expect(go(111, end)).toMatchObject({ kind: 'perp' });
  });
  it('앞 호의 접선', () => {
    expect(go(46, [0, 500], [1, 1])).toMatchObject({ kind: 'tangent' });
  });
});
