import { describe, expect, it } from 'vitest';
import { offsetCurve, filletLoop } from '../../src/geometry/sketch2d';
import { circleLoop } from '../../src/geometry/sketch2d';
import { edgeSeg, allEdges, findEdge, type Curves, type EdgeRef } from '../../src/geometry/sketchEdges';
import { tempDims, setArcRadius, type TempDim } from '../../src/geometry/tempDims';
import { arcInfo, bulgeOf, type Loop } from '../../src/model/profile';

const rect: Loop = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
const loop = (l: Loop): Curves => ({ loops: [l], opens: [] });
const E = (ei: number, set: 'loops' | 'opens' = 'loops', i = 0): EdgeRef => ({ set, i, ei });
const by = (ds: TempDim[], role: string) => ds.filter((d) => d.role === role);
const pts = (l: Loop) => l.map((v) => [v[0], v[1]]);
/** 네 모서리를 R로 둥글린 직사각형 */
const rounded = (R: number): Loop => {
  let l: Loop = rect;
  for (const p of rect) {
    const vi = l.findIndex((v) => v[0] === p[0] && v[1] === p[1]);
    const r = filletLoop(l, vi, R);
    if (!r.ok) throw new Error(r.reason);
    l = r.loop;
  }
  return l;
};
/** 모든 호가 이웃 직선에 접하고 반지름이 같은가 */
const radii = (l: Loop) => l.flatMap((v, i) => (bulgeOf(v) ? [arcInfo(v, l[(i + 1) % l.length]!, bulgeOf(v)).radius] : []));

describe('임시 치수', () => {
  it('직사각형의 아래 변: 자기 길이, 이어진 두 변. 마주 보는 변까지는 이어진 변과 같아 빼기', () => {
    const d = tempDims(loop(rect), E(0));
    expect(d.map((x) => [x.role, x.value])).toEqual([['own', 4000], ['next', 3000], ['next', 3000]]);
    expect(d[0]!.side).toEqual([0, -1]); // 루프 바깥
  });
  it('자기 길이: 오른쪽 변이 통째로 움직여 직사각형 그대로', () => {
    const d = tempDims(loop(rect), E(0))[0]!;
    expect(pts(d.set(5000)!.loops[0]!)).toEqual([[0, 0], [5000, 0], [5000, 3000], [0, 3000]]);
    // 거꾸로 그린 위 변도 오른쪽이 움직인다
    expect(pts(tempDims(loop(rect), E(2))[0]!.set(3500)!.loops[0]!)).toEqual([[0, 0], [3500, 0], [3500, 3000], [0, 3000]]);
    expect(d.set(0)).toBeNull();
  });
  it('이어진 선의 길이: 고른 선이 움직인다', () => {
    for (const d of by(tempDims(loop(rect), E(0)), 'next')) expect(pts(d.set(3500)!.loops[0]!)).toEqual([[0, -500], [4000, -500], [4000, 3000], [0, 3000]]);
  });
  it('사다리꼴: 비스듬한 이웃은 방향을 유지하고 입력한 길이가 된다', () => {
    const c = loop([[0, 0], [4000, 0], [3000, 3000], [1000, 3000]]);
    const d = by(tempDims(c, E(0)), 'next')[0]!;
    const r = d.set(4000)!;
    const s = edgeSeg(r, E(1))!;
    expect(Math.hypot(s[1]![0] - s[0]![0], s[1]![1] - s[0]![1])).toBeCloseTo(4000, 1);
    expect((s[1]![0] - s[0]![0]) / (s[1]![1] - s[0]![1])).toBeCloseTo(-1 / 3, 4);
    expect(s[0]![1]).toBeCloseTo(edgeSeg(r, E(0))![0]![1], 2);
    // 직각이 아니므로 마주 보는 변까지의 간격도 따로 뜬다
    expect(by(tempDims(c, E(0)), 'gap').map((x) => x.value)).toEqual([3000]);
  });
  it('간격: 양쪽의 가장 가까운 나란한 선. 고른 선이 움직이고 옆 선은 그대로', () => {
    const c: Curves = { loops: [], opens: [[[0, 0], [3000, 0]], [[500, 800], [2000, 800]], [[0, 2000], [3000, 2000]], [[0, -600], [3000, -600]], [[5000, 100], [6000, 100]]] };
    const g = by(tempDims(c, E(0, 'opens')), 'gap').map((d) => [d.value, d.b[1]]).sort((a, b) => a[0]! - b[0]!);
    expect(g).toEqual([[600, -600], [800, 800]]); // 겹치는 구간이 없는 선(5000~)은 제외
    const up = by(tempDims(c, E(0, 'opens')), 'gap').find((d) => d.value === 800)!;
    const r = up.set(300)!;
    expect(pts(r.opens[0]!)).toEqual([[0, 500], [3000, 500]]);
    expect(pts(r.opens[1]!)).toEqual([[500, 800], [2000, 800]]);
  });
  it('모델 모서리와 끝없는 선(회전축·레벨)까지의 간격', () => {
    const c: Curves = { loops: [], opens: [[[1000, 0], [1000, 500]]] };
    const d = by(tempDims(c, E(0, 'opens'), [{ seg: [[0, 9000], [0, 9001]], infinite: true }, { seg: [[1700, -100], [1700, 900]] }]), 'gap');
    expect(d.map((x) => x.value).sort((a, b) => a - b)).toEqual([700, 1000]);
    expect(pts(d.find((x) => x.value === 1000)!.set(1200)!.opens[0]!)).toEqual([[1200, 0], [1200, 500]]);
  });
  it('열린 선: 이어지지 않은 끝이 움직인다', () => {
    const c: Curves = { loops: [], opens: [[[0, 0], [1000, 0], [1000, 700]]] };
    expect(pts(tempDims(c, E(0, 'opens'))[0]!.set(1500)!.opens[0]!)).toEqual([[-500, 0], [1000, 0], [1000, 700]]);
  });
  it('둥근 직사각형: 길이·이웃 변을 바꿔도 모서리 호는 접한 채 R 그대로', () => {
    const c = loop(rounded(300));
    const e = findEdge(c, [300, 0], [3700, 0])!;
    const ds = tempDims(c, e);
    expect(ds.map((d) => [d.role, d.kind, Math.round(d.value)])).toEqual([['own', 'length', 3400], ['next', 'radius', 300], ['next', 'radius', 300], ['gap', 'gap', 3000]]);
    for (const r of [ds[0]!.set(4400)!, ds[3]!.set(3500)!]) {
      for (const R of radii(r.loops[0]!)) expect(R).toBeCloseTo(300, 2);
      expect(r.loops[0]!.length).toBe(8);
    }
    expect(findEdge(ds[0]!.set(4400)!, [300, 0], [4700, 0])).toBeTruthy();
    expect(findEdge(ds[3]!.set(3500)!, [300, -500], [3700, -500])).toBeTruthy();
  });
  it('모깎기 호의 반지름: 두 선에 접한 채 바뀌고, 이어진 선보다 크면 null', () => {
    const c = loop(rounded(300));
    const e = allEdges(c).find((x) => bulgeOf(edgeSeg(c, x)![0]!))!;
    const r = setArcRadius(c, e, 500)!;
    const l = r.loops[0]!;
    expect(radii(l).map((x) => Math.round(x)).sort()).toEqual([300, 300, 300, 500]);
    expect(findEdge(r, [500, 0], [0, 500])).toBeTruthy();
    expect(setArcRadius(c, e, 3000)).toBeNull();
  });
  it('원: 반지름 하나만 뜨고 원 전체가 바뀐다', () => {
    const c = loop(circleLoop([1000, 1000], 500));
    const ds = tempDims(c, E(0));
    expect(ds.map((d) => [d.kind, Math.round(d.value)])).toEqual([['radius', 500]]);
    expect(radii(ds[0]!.set(800)!.loops[0]!).map((x) => Math.round(x))).toEqual([800, 800]);
  });
});

describe('선 단위 간격띄우기', () => {
  it('직선 하나, 호 하나, 꺾인 열린 선', () => {
    expect(offsetCurve([[0, 0], [1000, 0]], 100, false)).toEqual([[0, -100], [1000, -100]]);
    const arc = offsetCurve([[1000, 0, Math.tan(Math.PI / 8)] as any, [0, 1000]], 100, false)!; // 반시계 1/4 호
    expect(pts(arc)).toEqual([[1100, 0], [0, 1100]]);
    expect(pts(offsetCurve([[0, 0], [1000, 0], [1000, 1000]], 100, false)!)).toEqual([[0, -100], [1100, -100], [1100, 1000]]);
    expect(offsetCurve([[1000, 0, Math.tan(Math.PI / 8)] as any, [0, 1000]], -1000, false)).toBeNull();
  });
});
