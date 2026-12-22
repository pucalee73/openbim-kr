import { OcctKernel } from 'occt-wasm';
import { describe, expect, it } from 'vitest';
import { classifyCurve, commonPlane, edgeChain, edgesToCurves, edgePolyline, type ModelEdge } from '../../src/geometry/modelEdges';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import type { Vec3 } from '../../src/geometry/workPlane';
import { normalizeForms, type InPlaceFormInput } from '../../src/model/factory';
import { solidForm } from '../../src/model/forms';
import { loopArea } from '../../src/model/profile';
import type { Point2 } from '../../src/model/types';
import { extrusionModelEdges } from '../../src/ui/edgeLines';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const D = { profile: [[0, 0], [2000, 0], [2000, 2000], [0, 2000]] as Point2[], arcs: [{ edge: 1, mid: [3000, 1000] as Point2 }] };
const len = (e: { pts: readonly Vec3[] }) => {
  const p = edgePolyline({ owner: '', pts: e.pts });
  return p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i]![0], q[1] - p[i]![1], q[2] - p[i]![2]), 0);
};

describe('모서리 곡선', () => {
  it('점 다섯으로 직선·원호·그 밖을 가림', () => {
    const at = (f: (t: number) => Vec3) => classifyCurve([0, 0.25, 0.5, 0.75, 1].map(f));
    expect(at((t) => [t * 10, t * 20, 5])).toEqual([[0, 0, 5], [10, 20, 5]]);
    expect(at((t) => [100 * Math.cos(t), 0, 100 * Math.sin(t)])).toHaveLength(3);
    expect(at((t) => [100 * Math.cos(t), 50 * Math.sin(t), 0])).toBeNull(); // 타원
    expect(at((t) => [100 * Math.cos(t), 100 * Math.sin(t), t * 30])).toBeNull(); // 나선
  });

  it('커널 결과: 불리언·스윕·회전의 모서리 길이 합이 이론값', async () => {
    const k = await OcctKernel.init();
    const run = (...f: InPlaceFormInput[]) => buildSolid(k, { forms: normalizeForms(f).map(solidForm) }).curves;
    const total = (c: readonly (readonly Vec3[])[]) => c.reduce((s, pts) => s + len({ pts }), 0);
    // D자 − 네모 보이드: (위·아래 (2000·3 + π·1000) + 꺾인 수직 2) + 보이드 (위·아래 1600 + 수직 4)
    const a = run({ ...D, end: 3000 }, { void: true, profile: rect(200, 200, 600, 600), end: 3000 });
    expect(a.filter((c) => c.length === 3)).toHaveLength(2);
    expect(total(a) / (2 * (6000 + Math.PI * 1000) + 6000 + 2 * 1600 + 12000)).toBeCloseTo(1, 3);
    // ㄱ자 스윕 (단면 100×200): 마이터까지 모두 직선
    const s = run({ kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 0], [4000, 0], [4000, 3000]] }, profile: rect(-50, 0, 50, 200) });
    expect(s.every((c) => c.length === 2)).toBe(true);
    expect(total(s)).toBeCloseTo(4 * 7000 + 2 * 600 + 2 * 200, 1); // 윗면·아랫면의 마이터 대각선은 같은 평면이라 합쳐져 없음
    // 원기둥: 위·아래 원이 반원 둘씩, 이음매 없음
    const r = run({ kind: 'revolve', plane: { line: [[0, 0], [1, 0]] }, axis: [[0, 0], [0, 1]], profile: rect(0, 0, 500, 800) });
    expect(r).toHaveLength(4);
    expect(total(r) / (4 * Math.PI * 500)).toBeCloseTo(1, 3);
  }, 60_000);
});

describe('모서리 → 경로', () => {
  const edges = extrusionModelEdges('a', { loop: [[0, 0], [2000, 0, 1], [2000, 2000], [0, 2000]], holes: [], baseZ: 100, height: 3000 });
  const top = edges.filter((e) => e.pts.every((p) => p[2] === 3100));

  it('익스트루전: 위·아래 네 변씩 + 꺾인 수직 모서리 둘', () => {
    expect(edges).toHaveLength(10);
    expect(top).toHaveLength(4);
  });
  it('Tab: 같은 높이로 이어진 모서리만, 다른 요소는 빼고', () => {
    const other: ModelEdge = { owner: 'b', pts: [[0, 0, 3100], [0, -500, 3100]] };
    expect(new Set(edgeChain(top[0]!, [...edges, other]))).toEqual(new Set(top));
  });
  it('윗면 네 변 → 높이 3000 수평면의 닫힌 반시계 루프, 호 유지', () => {
    const plane = commonPlane(top, 100)!;
    expect(plane).toEqual({ z: 3000 });
    const c = edgesToCurves(top, plane, 100);
    expect(c.opens).toHaveLength(0);
    expect(loopArea(c.loops[0]!)).toBeCloseTo(2000 * 2000 + (Math.PI * 1e6) / 2, 3);
  });
  it('문틀처럼 수직 + 수평 + 수직 → 수직면의 열린 선', () => {
    const e: ModelEdge[] = [
      { owner: 'w', pts: [[600, 800, 0], [600, 800, 2100]] },
      { owner: 'w', pts: [[0, 0, 0], [0, 0, 2100]] },
      { owner: 'w', pts: [[600, 800, 2100], [0, 0, 2100]] },
    ];
    const plane = commonPlane(e, 0)!;
    expect(plane).toEqual({ line: [[0, 0], [600, 800]] });
    const c = edgesToCurves(e, plane, 0);
    expect(c.opens).toHaveLength(1);
    expect(c.opens[0]!.map((p) => [p[0], p[1]])).toEqual(expect.arrayContaining([[0, 0], [0, 2100], [1000, 2100], [1000, 0]]));
  });
  it('한 면에 없으면 null, 수직 모서리 하나는 X 방향 면', () => {
    expect(commonPlane([...top, edges.find((e) => e.pts[0]![2] !== e.pts[1]![2])!], 100)).toBeNull();
    expect(commonPlane([{ owner: 'a', pts: [[5, 6, 0], [5, 6, 100]] }], 0)).toEqual({ line: [[5, 6], [1005, 6]] });
  });
});
