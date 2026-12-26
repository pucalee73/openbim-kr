// 평면 도형 자르기 (Clipper): 바닥과 벽이 겹치는 부분을 가른다. 호는 잘게 나눈 선으로 다룬다.
import ClipperLib from 'clipper-lib';
import { profileHoleLoops, profileToLoop, tessellateLoop } from '../model/profile';
import type { Point2, Profile } from '../model/types';

/** 바깥 경계(반시계) + 구멍 */
export interface Region {
  readonly outer: readonly Point2[];
  readonly holes: readonly (readonly Point2[])[];
}

/** 정수 좌표 단위: 0.001 mm */
const SCALE = 1000;

const ringArea = (r: readonly Point2[]) => r.reduce((n, p, i) => n + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0) / 2;
const around = (r: readonly Point2[]) => r.reduce((n, p, i) => n + Math.hypot(r[(i + 1) % r.length]![0] - p[0], r[(i + 1) % r.length]![1] - p[1]), 0);
export const regionArea = (list: readonly Region[]): number => list.reduce((n, r) => n + Math.abs(ringArea(r.outer)) - r.holes.reduce((m, h) => m + Math.abs(ringArea(h)), 0), 0);

export function regionOf(p: Profile): Region {
  const xy = (l: readonly (readonly number[])[]): Point2[] => l.map((v) => [v[0]!, v[1]!]);
  return { outer: xy(tessellateLoop(profileToLoop(p))), holes: profileHoleLoops(p).map((h) => xy(tessellateLoop(h))) };
}
export const profileOf = (r: Region): Profile => ({ outer: [...r.outer], ...(r.holes.length ? { holes: r.holes.map((h) => ({ outer: [...h] })) } : {}) });

type IntPath = { X: number; Y: number }[];
/** 이 안으로 스치는 점과 변은 닿은 것으로 본다 (0.02 mm) */
const NEAR = 20;

/**
 * 자기 자신에 스치듯 닿은 도형 고치기: 반올림 때문에 살짝 어긋난 점을 변 위에 꼭짓점으로 넣는다. 그런 자리가 없으면 null.
 * 이 뒤에 합치기를 한 번 하면 닿은 자리에서 도형이 나뉘고 두께 없는 꼬리가 사라진다 (그대로 두면 IFC 뷰어가 면을 잘못 읽는다)
 */
function noded(rings: readonly IntPath[]): IntPath[] | null {
  const all = rings.flat();
  // 가까운 점은 먼저 나온 점으로
  const cells = new Map<string, { X: number; Y: number }>();
  let changed = false;
  const snap = (p: { X: number; Y: number }) => {
    const [cx, cy] = [Math.floor(p.X / NEAR), Math.floor(p.Y / NEAR)];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) {
      const q = cells.get(`${cx + i},${cy + j}`);
      if (q && Math.hypot(q.X - p.X, q.Y - p.Y) < NEAR) {
        changed = true;
        return q;
      }
    }
    cells.set(`${cx},${cy}`, p);
    return p;
  };
  const snapped = rings.map((r) => r.map(snap));
  const xs = [...new Set(snapped.flat())].sort((p, q) => p.X - q.X);
  const first = (x: number) => {
    let [lo, hi] = [0, xs.length];
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (xs[m]!.X < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  const out = snapped.map((r) =>
    r.flatMap((a, i) => {
      const b = r[(i + 1) % r.length]!;
      const [dx, dy] = [b.X - a.X, b.Y - a.Y];
      const L = Math.hypot(dx, dy);
      if (!L) return [];
      const on: { t: number; p: { X: number; Y: number } }[] = [];
      for (let k = first(Math.min(a.X, b.X) - NEAR); k < xs.length && xs[k]!.X <= Math.max(a.X, b.X) + NEAR; k++) {
        const p = xs[k]!;
        if (p === a || p === b || p.Y < Math.min(a.Y, b.Y) - NEAR || p.Y > Math.max(a.Y, b.Y) + NEAR) continue;
        const t = ((p.X - a.X) * dx + (p.Y - a.Y) * dy) / L;
        if (t > 0 && t < L && Math.abs((p.X - a.X) * dy - (p.Y - a.Y) * dx) / L < NEAR) on.push({ t, p });
      }
      if (on.length) changed = true;
      return [a, ...on.sort((p, q) => p.t - q.t).map((x) => x.p)];
    }),
  );
  return changed && all.length ? out.filter((r) => r.length > 2) : null;
}

function run(op: 'ctIntersection' | 'ctDifference' | 'ctUnion', a: readonly Region[], b: readonly Region[]): Region[] {
  const o = a[0]?.outer[0];
  if (!o) return [];
  const path = (r: readonly Point2[], ccw: boolean) => {
    const p = r.map((v) => ({ X: Math.round((v[0] - o[0]) * SCALE), Y: Math.round((v[1] - o[1]) * SCALE) }));
    return ClipperLib.Clipper.Orientation(p) === ccw ? p : p.reverse();
  };
  const paths = (l: readonly Region[]) => l.flatMap((r) => [path(r.outer, true), ...r.holes.map((h) => path(h, false))]);
  const nz = ClipperLib.PolyFillType.pftNonZero;
  const solve = (kind: typeof op, x: IntPath[], y: IntPath[]) => {
    const c = new ClipperLib.Clipper(ClipperLib.Clipper.ioStrictlySimple);
    c.AddPaths(x, ClipperLib.PolyType.ptSubject, true);
    if (y.length) c.AddPaths(y, ClipperLib.PolyType.ptClip, true);
    const tree = new ClipperLib.PolyTree();
    c.Execute(ClipperLib.ClipType[kind], tree, nz, nz);
    return ClipperLib.JS.PolyTreeToExPolygons(tree);
  };
  const found = solve(op, paths(a), paths(b)).flatMap((e) => {
    const rings = [e.outer, ...e.holes];
    const fixed = noded(rings);
    return fixed ? solve('ctUnion', fixed, []) : [e];
  });
  const back = (p: { X: number; Y: number }[]): Point2[] => p.map((v) => [v.X / SCALE + o[0], v.Y / SCALE + o[1]]);
  // 반올림으로 생긴 실 같은 조각은 버린다
  const real = (r: readonly Point2[]) => r.length > 2 && Math.abs(ringArea(r)) > 1 && Math.abs(ringArea(r)) / around(r) > 0.02;
  return found
    .map((e) => ({ outer: back(e.outer), holes: e.holes.map(back).filter(real) }))
    .filter((r) => real(r.outer));
}

export const intersect = (a: readonly Region[], b: readonly Region[]): Region[] => run('ctIntersection', a, b);
export const subtract = (a: readonly Region[], b: readonly Region[]): Region[] => run('ctDifference', a, b);

/** 모두 합친다. 닿은 조각 사이의 반올림 실금은 메운다 */
export function unite(list: readonly Region[]): Region[] {
  return list.length ? run('ctUnion', list, []) : [];
}
