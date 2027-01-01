// 표면 무늬의 등분 (결정사항 2027-01-01 (3))
import { describe, expect, it } from 'vitest';
import { jointsNear, surfaceOn } from '../../src/geometry/surface';
import { fitSurfaces, fitUnits, type FitMesh } from '../../src/geometry/surfaceFit';
import { cleanSurface } from '../../src/model/factory';
import type { SurfacePattern } from '../../src/model/types';

const PANEL: SurfacePattern = { width: 600, height: 0, joint: 5, shift: 0, fit: 'width' };
/** -Y를 보는 네모 면 */
const flat = (x0: number, x1: number, z0 = 0, z1 = 3000, y = 0): FitMesh => ({ pos: [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1], nor: Array(6).fill([0, -1, 0]).flat(), index: null, z: 0, wall: true, cuts: [{ material: 'm', start: 0, count: 6 }] });
const fit = (list: Record<string, FitMesh>, s: SurfacePattern = PANEL) => fitSurfaces(new Map(Object.entries(list).map(([k, m]) => [k, fitUnits(m)])), () => s);

/** 중심이 원점이고 deg0에서 deg1까지인 볼록한 면 */
const round = (r: number, deg0: number, deg1: number): FitMesh => {
  const pos: number[] = [];
  const nor: number[] = [];
  const n = Math.round((deg1 - deg0) / 5);
  for (let k = 0; k < n; k++) {
    const [a, b] = [k, k + 1].map((i) => ((deg0 + ((deg1 - deg0) * i) / n) * Math.PI) / 180) as [number, number];
    const m = (a + b) / 2;
    const P = (t: number, z: number) => [r * Math.cos(t), r * Math.sin(t), z];
    pos.push(...P(a, 0), ...P(b, 0), ...P(b, 1000), ...P(a, 0), ...P(b, 1000), ...P(a, 1000));
    for (let e = 0; e < 6; e++) nor.push(Math.cos(m), Math.sin(m), 0);
  }
  return { pos, nor, index: null, z: 0, wall: true, arc: { c: [0, 0], mid: (((deg0 + deg1) / 2) * Math.PI) / 180 }, cuts: [{ material: 'm', start: 0, count: n * 6 }] };
};

describe('등분', () => {
  it('목표 폭에 가장 가까운 장수로 나누고 양 끝은 온장', () => {
    const [f] = fit({ a: flat(0, 5000) }).get('a')!;
    expect(f!.u![0]).toBe(-2.5); // 첫 줄눈의 가운데는 벽 끝의 바깥
    expect(f!.u![1]).toBeCloseTo(5005 / 8 - 5); // 8장
    expect(f!.v).toBeUndefined();
  });
  it('닿은 벽들은 한 면으로 나누고, 떨어졌거나 다른 평면이면 따로', () => {
    const r = fit({ a: flat(0, 2000), b: flat(2000, 5000), up: flat(0, 5000, 3000, 6000), far: flat(7000, 8000), back: flat(0, 2000, 0, 3000, 400) });
    const w = (id: string) => r.get(id)![0]!.u!;
    expect(w('a')[1]).toBeCloseTo(620.625);
    expect(w('b')).toEqual(w('a'));
    expect(w('up')).toEqual(w('a'));
    expect(w('far')[1]).toBeCloseTo(1005 / 2 - 5);
    expect(w('back')[1]).toBeCloseTo(2005 / 3 - 5);
  });
  it('세로와 둘 다. 목표보다 작은 면은 한 장', () => {
    const [f] = fit({ a: flat(0, 300, 0, 3000) }, { ...PANEL, height: 900, fit: 'both' }).get('a')!;
    expect(f!.u![1]).toBeCloseTo(300);
    expect(f!.v![1]).toBeCloseTo(3005 / 3 - 5);
    expect(fit({ a: flat(0, 300) }, { ...PANEL, height: 900, fit: 'height' }).get('a')![0]!.u).toBeUndefined();
  });
  it('한 바퀴를 도는 벽: 처음과 끝의 줄눈이 이어진다', () => {
    const [A, B] = [round(3000, 0, 180), round(3000, 180, 360)];
    const r = fit({ a: A, b: B });
    const ring = 2 * Math.PI * 3000;
    const pitch = r.get('a')![0]!.u![1] + 5;
    expect(ring / pitch).toBeCloseTo(Math.round(ring / 605), 6);
    // 두 벽이 만나는 자리(0°, 180°)에서 줄눈까지의 거리가 같다
    const off = (id: string, m: FitMesh, deg: number) => {
      const a = (deg * Math.PI) / 180;
      const p = [3000 * Math.cos(a), 3000 * Math.sin(a), 0] as const;
      const on = surfaceOn(PANEL, [Math.cos(a), Math.sin(a), 0], p, { arc: m.arc!, fits: r.get(id)! });
      const x = (on.chart.uv(p)[0] - on.origin[0]) / pitch;
      return Math.round((x - Math.floor(x)) * 1e6) % 1e6;
    };
    expect(off('a', A, 180)).toBe(off('b', B, 180));
    const gap = Math.abs(off('a', A, 0.0001) - off('b', B, 359.9999));
    expect(Math.min(gap, 1e6 - gap)).toBeLessThan(50);
  });
  it('반만 도는 벽은 양 끝이 온장', () => {
    const L = Math.PI * 3000;
    expect(fit({ a: round(3000, 0, 180) }).get('a')![0]!.u![1]).toBeCloseTo((L + 5) / Math.round((L + 5) / 605) - 5, 4);
  });
  it('줄눈이 없는 방향의 등분은 저장하지 않는다', () => {
    expect(cleanSurface({ ...PANEL, fit: 'both' }).fit).toBe('width');
    expect(cleanSurface({ ...PANEL, fit: 'height' }).fit).toBeUndefined();
  });
  it('줄자가 붙을 자리: 가운데나 양쪽 가장자리, 휜 면에서는 면 위의 점', () => {
    const B: SurfacePattern = { width: 190, height: 57, joint: 10, shift: 0.5 };
    const on = surfaceOn(B, [0, -1, 0], [0, -300, 0]);
    const c = jointsNear(on, [196, -300, 2], 20, false);
    expect(c.points.map((p) => p.map(Math.round))).toEqual([[195, -300, -5]]);
    expect(jointsNear(on, [196, -300, 2], 20, true).points).toHaveLength(4);
    expect(jointsNear(on, [100, -300, 30], 20, true).lines).toHaveLength(0);
    const r = surfaceOn({ ...B, height: 0 }, [0, -1, 0], [0, -3000, 0], { arc: { c: [0, 0], mid: -Math.PI / 2 } });
    for (const l of jointsNear(r, [3000 * Math.cos(-1.5), 3000 * Math.sin(-1.5), 500], 200, false).lines) for (const p of l) expect(Math.hypot(p[0], p[1])).toBeCloseTo(3000, 6);
  });
});
