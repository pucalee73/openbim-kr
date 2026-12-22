// 형상 커널(OCCT): 합치기·빼기, 면 겹침, 호·구멍, 체적 정확값 — Node에서 occt-wasm을 바로 띄워 확인
import { OcctKernel } from 'occt-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { circleLoop } from '../../src/geometry/sketch2d';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import type { SolidForm } from '../../src/geometry/kernel';
import { loopToProfile, normalizeProfile } from '../../src/model/profile';
import type { Point2 } from '../../src/model/types';

let k: OcctKernel;
beforeAll(async () => {
  k = await OcctKernel.init();
}, 60_000);

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const box = (r: Point2[], z0: number, z1: number, isVoid = false): SolidForm => ({ void: isVoid, profile: normalizeProfile(r), z0, z1 });
const circle = (c: Point2, R: number, z0: number, z1: number, isVoid = false): SolidForm => ({ void: isVoid, profile: loopToProfile(circleLoop(c, R)), z0, z1 });

describe('OCCT 솔리드 만들기', () => {
  it('상자 − 관통 보이드(윗면·아랫면이 겹침): 정확한 체적, 솔리드 1개', () => {
    const r = buildSolid(k, { forms: [box(rect(0, 0, 4000, 3000), 0, 3000), box(rect(1000, 1000, 2000, 2000), 0, 3000, true)] });
    expect(r.solids).toBe(1);
    expect(r.volume).toBeCloseTo(33e9, -1);
    expect(r.indices.length).toBeGreaterThan(0);
    expect(r.edges.length % 6).toBe(0);
  });

  it('면이 맞닿은 두 솔리드 합치기 → 같은 면이 하나로(모서리 12개)', () => {
    const r = buildSolid(k, { forms: [box(rect(0, 0, 2000, 2000), 0, 3000), box(rect(2000, 0, 4000, 2000), 0, 3000)] });
    expect(r.solids).toBe(1);
    expect(r.volume).toBeCloseTo(24e9, -1);
    expect(r.edges.length / 6).toBe(12); // 직선 모서리 하나 = 선분 하나
  });

  it('호 변 + 구멍(사각·원) 프로파일, 윗면에 맞닿은 원기둥 보이드', () => {
    const d = loopToProfile([[0, 0], [3000, 0, 1], [3000, 2000], [0, 2000]]); // 반원 볼록
    const c = loopToProfile(circleLoop([1000, 1000], 400));
    const profile = normalizeProfile(d.outer, d.arcs, [{ profile: c.outer, arcs: c.arcs }, { profile: rect(2000, 800, 2400, 1200) }]);
    const r = buildSolid(k, { forms: [{ void: false, profile, z0: 0, z1: 3000 }, circle([3000, 1000], 500, 2000, 3000, true)] });
    const exact = (3000 * 2000 + (Math.PI * 1000 ** 2) / 2 - Math.PI * 400 ** 2 - 400 * 400) * 3000 - Math.PI * 500 ** 2 * 1000;
    expect(r.solids).toBe(1);
    expect(r.volume / exact).toBeCloseTo(1, 9);
  });

  it('보이드가 솔리드를 둘로 가르면 솔리드 2개, 다 덮으면 0개', () => {
    expect(buildSolid(k, { forms: [box(rect(0, 0, 3000, 1000), 0, 1000), box(rect(1000, -100, 2000, 1100), -100, 1100, true)] }).solids).toBe(2);
    const gone = buildSolid(k, { forms: [box(rect(0, 0, 1000, 1000), 0, 1000), box(rect(-1, -1, 1001, 1001), -1, 1001, true)] });
    expect(gone.solids).toBe(0);
    expect(gone.volume).toBe(0);
  });

  it('위로 띄운 형상(z0 > 0)과 솔리드 없는 작업', () => {
    const r = buildSolid(k, { forms: [box(rect(0, 0, 1000, 1000), 500, 1500)] });
    let minZ = Infinity;
    for (let i = 2; i < r.positions.length; i += 3) minZ = Math.min(minZ, r.positions[i]!);
    expect(minZ).toBeCloseTo(500, 3);
    expect(() => buildSolid(k, { forms: [box(rect(0, 0, 1, 1), 0, 1, true)] })).toThrow('솔리드 형상이 없음');
  });

  it('아래로 압출한 형상(요소 기준면 아래)도 체적이 양수', () => {
    const r = buildSolid(k, { forms: [box(rect(0, 0, 1000, 1000), -1500, 0), box(rect(200, 200, 800, 800), -2000, -1000, true)] });
    expect(r.solids).toBe(1);
    expect(r.volume).toBeCloseTo(1000 * 1000 * 1500 - 600 * 600 * 500, -1);
  });
});


describe('OCCT 모서리선: 접선으로 이어진 면 사이는 안 그림', () => {
  /** 선분 쌍 중 수직선(x,y가 같은)의 (x,y) 목록 */
  const verticals = (edges: Float32Array) => {
    const out = new Set<string>();
    for (let i = 0; i < edges.length; i += 6) {
      if (Math.abs(edges[i]! - edges[i + 3]!) < 1e-3 && Math.abs(edges[i + 1]! - edges[i + 4]!) < 1e-3 && Math.abs(edges[i + 2]! - edges[i + 5]!) > 1)
        out.add(`${Math.round(edges[i]!)},${Math.round(edges[i + 1]!)}`);
    }
    return out;
  };

  it('직선에 접하는 반원(D자) + 보이드: 직선·호 이음 수직선 없음, 꺾인 모서리는 있음', () => {
    // D자: (0,0)→(2000,0) 직선, (2000,0)→(2000,2000) 오른쪽 반원(접선으로 이어짐), (2000,2000)→(0,2000), (0,2000)→(0,0)
    const profile = loopToProfile([[0, 0], [2000, 0, 1], [2000, 2000], [0, 2000]]);
    const r = buildSolid(k, { forms: [{ void: false, profile, z0: 0, z1: 3000 }, box(rect(200, 200, 600, 600), 0, 3000, true)] });
    const v = verticals(r.edges);
    expect(v.has('2000,0')).toBe(false);
    expect(v.has('2000,2000')).toBe(false);
    expect(v.has('0,0')).toBe(true);
    expect(v.has('0,2000')).toBe(true);
    expect(v.has('200,200')).toBe(true); // 보이드 구멍의 모서리
  });

  it('원기둥 − 보이드: 옆면에 수직선(반원 이음·이음매) 없음', () => {
    const r = buildSolid(k, { forms: [circle([0, 0], 1000, 0, 3000), box(rect(-200, -200, 200, 200), 0, 3000, true)] });
    const v = [...verticals(r.edges)].filter((s) => {
      const [x, y] = s.split(',').map(Number) as [number, number];
      return Math.hypot(x, y) > 900;
    });
    expect(v).toEqual([]);
  });
});
