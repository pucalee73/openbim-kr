// 기둥 조각: 평면 도형(구멍 포함) 위에 아랫면과 윗면이 각각 평면(기울 수 있음)인 솔리드. 경사 바닥과 그에 맞물린 벽을 이것으로 만든다.
// 서로 빼도 다시 기둥 조각이 된다 — 두 면이 엇갈리는 자리에서 도형을 나누기 때문.
import cdt2d from 'cdt2d';
import type { Point2 } from '../model/types';
import { intersect, regionArea, subtract, type Region } from './clip';
import type { SolidResult } from './kernel';
import type { Vec3 } from './workPlane';

/** z = a·x + b·y + c */
export type SlopePlane = readonly [number, number, number];
export interface Prism {
  readonly region: Region;
  readonly lo: SlopePlane;
  readonly hi: SlopePlane;
}

const TOL = 0.01;
/** 이보다 얇은 조각은 버린다 (mm) */
const THIN = 0.05;
export const zAt = (p: SlopePlane, x: number, y: number): number => p[0] * x + p[1] * y + p[2];
export const level = (z: number): SlopePlane => [0, 0, z];
export const raised = (p: SlopePlane, dz: number): SlopePlane => [p[0], p[1], p[2] + dz];
export const isLevel = (p: SlopePlane): boolean => p[0] === 0 && p[1] === 0;
const minus = (p: SlopePlane, q: SlopePlane): SlopePlane => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const values = (r: Region, p: SlopePlane) => r.outer.map((v) => zAt(p, v[0], v[1]));
export const range = (r: Region, p: SlopePlane): readonly [number, number] => {
  const v = values(r, p);
  return [Math.min(...v), Math.max(...v)];
};

export type Box = readonly [number, number, number, number];
export const boxOf = (r: Region): Box => {
  const [xs, ys] = [r.outer.map((p) => p[0]), r.outer.map((p) => p[1])];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
export const apart = (a: Box, b: Box, pad = 0): boolean => a[2] < b[0] - pad || b[2] < a[0] - pad || a[3] < b[1] - pad || b[3] < a[1] - pad;

/** p ≥ q인 자리와 p < q인 자리로 나눈다 */
function split(rs: readonly Region[], p: SlopePlane, q: SlopePlane): [Region[], Region[]] {
  const d = minus(p, q);
  const [up, down]: [Region[], Region[]] = [[], []];
  for (const r of rs) {
    const [lo, hi] = range(r, d);
    if (lo > -TOL) up.push(r);
    else if (hi < TOL) down.push(r);
    else {
      const g = Math.hypot(d[0], d[1]);
      const [ux, uy] = [d[0] / g, d[1] / g];
      const [x0, y0, x1, y1] = boxOf(r);
      const S = 2 * Math.hypot(x1 - x0, y1 - y0) + 10;
      const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
      const k = zAt(d, cx, cy) / g; // 가운데에서 경계선까지
      const o: Point2 = [cx - ux * k, cy - uy * k];
      const at = (s: number, t: number): Point2 => [o[0] + ux * s - uy * t, o[1] + uy * s + ux * t];
      const half: Region = { outer: [at(0, -S), at(S, -S), at(S, S), at(0, S)], holes: [] };
      up.push(...intersect([r], [half]));
      down.push(...subtract([r], [half]));
    }
  }
  return [up, down];
}

/** region 위에서 모든 los보다 높고 모든 his보다 낮은 부분 */
export function between(rs: readonly Region[], los: readonly SlopePlane[], his: readonly SlopePlane[]): Prism[] {
  if (los.length > 1) {
    const [a, b, ...rest] = los as [SlopePlane, SlopePlane, ...SlopePlane[]];
    const [up, down] = split(rs, a, b);
    return [...(up.length ? between(up, [a, ...rest], his) : []), ...(down.length ? between(down, [b, ...rest], his) : [])];
  }
  if (his.length > 1) {
    const [a, b, ...rest] = his as [SlopePlane, SlopePlane, ...SlopePlane[]];
    const [up, down] = split(rs, a, b);
    return [...(up.length ? between(up, los, [b, ...rest]) : []), ...(down.length ? between(down, los, [a, ...rest]) : [])];
  }
  const [lo, hi] = [los[0]!, his[0]!];
  return split(rs, hi, lo)[0].filter((r) => range(r, minus(hi, lo))[1] > THIN).map((region) => ({ region, lo, hi }));
}

/** a에서 b를 뺀다 */
export function subtractPrism(a: Prism, b: Prism): Prism[] {
  if (apart(boxOf(a.region), boxOf(b.region))) return [a];
  const both = intersect([a.region], [b.region]);
  if (regionArea(both) < 1) return [a];
  const cut = between(both, [a.lo, b.lo], [a.hi, b.hi]);
  if (!cut.length) return [a];
  return [
    ...subtract([a.region], [b.region]).map((region) => ({ ...a, region })),
    ...between(both, [a.lo], [a.hi, b.lo]),
    ...between(both, [a.lo, b.hi], [a.hi]),
  ];
}

/** 도형 위의 정확한 적분: 넓이 × 무게중심의 높이 */
export function prismVolume(p: Prism): number {
  const d = minus(p.hi, p.lo);
  const ring = (r: readonly Point2[]) => {
    const [ox, oy] = r[0]!;
    let [A, X, Y] = [0, 0, 0];
    r.forEach((v, i) => {
      const w = r[(i + 1) % r.length]!;
      const [x0, y0, x1, y1] = [v[0] - ox, v[1] - oy, w[0] - ox, w[1] - oy];
      const c = x0 * y1 - x1 * y0;
      A += c / 2;
      X += ((x0 + x1) * c) / 6;
      Y += ((y0 + y1) * c) / 6;
    });
    return Math.abs(A) < 1e-9 ? 0 : Math.abs(A) * zAt(d, ox + X / A, oy + Y / A);
  };
  return ring(p.region.outer) - p.region.holes.reduce((n, h) => n + ring(h), 0);
}

/** 도형 → 삼각형 (꼭짓점 번호는 outer, holes 차례로 이은 것) */
export function triangulate(r: Region): { pts: readonly Point2[]; tris: [number, number, number][] } {
  const pts = [r.outer, ...r.holes].flat();
  const edges: [number, number][] = [];
  let at = 0;
  for (const ring of [r.outer, ...r.holes]) {
    ring.forEach((_, i) => edges.push([at + i, at + ((i + 1) % ring.length)]));
    at += ring.length;
  }
  const area = (t: readonly number[]) => {
    const [a, b, c] = t.map((i) => pts[i!]!) as [Point2, Point2, Point2];
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  };
  return { pts, tris: cdt2d(pts, edges, { exterior: false }).filter((t) => Math.abs(area(t)) > 1e-6).map((t) => (area(t) > 0 ? t : [t[0], t[2], t[1]])) };
}

/** 면 하나의 변: 두 끝, 면의 법선(바깥), 변에서 면 안쪽으로의 방향 */
export interface FaceEdge {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly n: Vec3;
  readonly inward: Vec3;
}
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: Vec3): Vec3 => {
  const L = Math.hypot(...a) || 1;
  return [a[0] / L, a[1] / L, a[2] / L];
};
const upOf = (p: SlopePlane): Vec3 => unit([-p[0], -p[1], 1]);

/** 바깥에서 봐서 반시계인 면들 (구멍은 둘째부터) */
export function prismFaces(p: Prism): { n: Vec3; rings: Vec3[][] }[] {
  const ccw = (r: readonly Point2[], want: boolean) => {
    const A = r.reduce((n, v, i) => n + v[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * v[1], 0);
    return A > 0 === want ? [...r] : [...r].reverse();
  };
  const rings = [ccw(p.region.outer, true), ...p.region.holes.map((h) => ccw(h, false))];
  const on = (pl: SlopePlane) => (v: Point2): Vec3 => [v[0], v[1], zAt(pl, v[0], v[1])];
  const down = upOf(p.lo);
  const out = [
    { n: upOf(p.hi), rings: rings.map((r) => r.map(on(p.hi))) },
    { n: [-down[0], -down[1], -down[2]] as Vec3, rings: rings.map((r) => [...r].reverse().map(on(p.lo))) },
  ];
  for (const r of rings) {
    r.forEach((v, i) => {
      const w = r[(i + 1) % r.length]!;
      const quad = [on(p.lo)(v), on(p.lo)(w), on(p.hi)(w), on(p.hi)(v)];
      const ring = quad.filter((x, k) => Math.hypot(...sub3(x, quad[(k + 1) % 4]!)) > 1e-6);
      if (ring.length > 2) out.push({ n: unit([w[1] - v[1], v[0] - w[0], 0]), rings: [ring] });
    });
  }
  return out;
}

export const faceEdges = (ps: readonly Prism[]): FaceEdge[] =>
  ps.flatMap((p) =>
    prismFaces(p).flatMap(({ n, rings }) =>
      rings.flatMap((r) => r.map((a, i): FaceEdge => {
        const b = r[(i + 1) % r.length]!;
        return { a, b, n, inward: unit(cross(n, sub3(b, a))) };
      })),
    ),
  );

/** 옆면끼리 이 각도 안으로 꺾이면 호를 나눈 자리 (호는 6°마다 나눈다) */
const SMOOTH = Math.cos((7 * Math.PI) / 180);

/**
 * 그릴 모서리 (두 점씩). 같은 재료의 조각들이 맞닿은 안쪽 면은 지우고, 남은 두 면이 한 평면으로 이어진 자리에는 긋지 않는다.
 * others = 맞물린 다른 요소의 같은 재료 조각들
 */
export function visibleEdges(mine: readonly FaceEdge[], others: readonly FaceEdge[] = []): number[] {
  const all = [...mine, ...others];
  const out: number[] = [];
  const done = new Set<string>();
  const key = (v: Vec3) => v.map((x) => Math.round(x * 20)).join();
  // 같은 직선 위의 변끼리만 견준다
  const lines = new Map<string, number[]>();
  const o = all[0]?.a ?? [0, 0, 0];
  const lineKeys = (e: FaceEdge): string[] => {
    let u = unit(sub3(e.b, e.a));
    if (u[0] < -1e-6 || (Math.abs(u[0]) <= 1e-6 && (u[1] < -1e-6 || (Math.abs(u[1]) <= 1e-6 && u[2] < 0)))) u = [-u[0], -u[1], -u[2]];
    // 원점에서 가장 가까운 점 대신 평면 방향의 거칠은 칸(양쪽 칸 모두)으로
    const flat = Math.hypot(u[0], u[1]);
    const off = flat > 1e-6 ? ((e.a[0] - o[0]) * u[1] - (e.a[1] - o[1]) * u[0]) / flat : e.a[0] - o[0] + (e.a[1] - o[1]) * 1.37;
    const ang = flat > 1e-6 ? Math.round((Math.atan2(u[1], u[0]) * 180) / Math.PI) : 999;
    const cells = [off, off - 10, off + 10, -off, -off - 10, -off + 10].map((v) => Math.floor(v / 10)); // 첫째가 제자리. 방향이 뒤집히면 부호도 뒤집힌다
    return [...new Set(cells.flatMap((c) => (ang === 999 ? [0] : [0, -1, 1]).map((j) => `${c}|${(ang + j + 180) % 180}`)))];
  };
  all.forEach((e, i) => {
    const k = lineKeys(e)[0]!;
    lines.set(k, [...(lines.get(k) ?? []), i]);
  });
  for (const e of mine) {
    const L = Math.hypot(...sub3(e.b, e.a));
    if (L < 1e-6) continue;
    const u = unit(sub3(e.b, e.a));
    const at = (p: Vec3): number | null => {
      const d = sub3(p, e.a);
      const t = dot(d, u);
      return Math.hypot(d[0] - u[0] * t, d[1] - u[1] * t, d[2] - u[2] * t) < 0.1 ? t : null;
    };
    const near = lineKeys(e).flatMap((k) => lines.get(k) ?? []).flatMap((i) => {
      const [s, t] = [at(all[i]!.a), at(all[i]!.b)];
      return s === null || t === null ? [] : [{ lo: Math.min(s, t), hi: Math.max(s, t), f: all[i]! }];
    });
    const cuts = [0, L, ...near.flatMap((x) => [x.lo, x.hi])].filter((t) => t >= 0 && t <= L).sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) {
      const [s, t] = [cuts[i - 1]!, cuts[i]!];
      if (t - s < 0.1) continue;
      const m = (s + t) / 2;
      const faces = near.filter((x) => x.lo < m && x.hi > m).map((x) => x.f);
      // 등을 맞댄 면은 안쪽 면
      for (let a = 0; a < faces.length; a++) {
        const b = faces.findIndex((f, j) => j > a && dot(f.n, faces[a]!.n) < -0.99999 && dot(f.inward, faces[a]!.inward) > 0.999);
        if (b > 0) faces.splice(b, 1), faces.splice(a--, 1);
      }
      if (!faces.length) continue;
      if (faces.length === 2) {
        const c = dot(faces[0]!.n, faces[1]!.n);
        const sides = Math.abs(faces[0]!.n[2]) < 1e-9 && Math.abs(faces[1]!.n[2]) < 1e-9;
        if (dot(faces[0]!.inward, faces[1]!.inward) < 0 && c > (sides ? SMOOTH : 1 - 1e-10)) continue;
      }
      const [p, q] = [s, t].map((x): Vec3 => [e.a[0] + u[0] * x, e.a[1] + u[1] * x, e.a[2] + u[2] * x]) as [Vec3, Vec3];
      const [kp, kq] = [key(p), key(q)];
      const k = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`;
      if (done.has(k)) continue;
      done.add(k);
      out.push(...p, ...q);
    }
  }
  return out;
}

/** 조각들의 메시 (면마다 정점을 따로: 각진 음영) */
export function prismTriangles(ps: readonly Prism[]): { positions: number[]; normals: number[] } {
  const [positions, normals]: [number[], number[]] = [[], []];
  const tri = (n: Vec3, ...p: Vec3[]) => p.forEach((v) => (positions.push(...v), normals.push(...n)));
  for (const p of ps) {
    const { pts, tris } = triangulate(p.region);
    const [hi, lo] = [upOf(p.hi), upOf(p.lo)];
    const on = (pl: SlopePlane, i: number): Vec3 => [pts[i]![0], pts[i]![1], zAt(pl, pts[i]![0], pts[i]![1])];
    for (const [a, b, c] of tris) {
      tri(hi, on(p.hi, a), on(p.hi, b), on(p.hi, c));
      tri([-lo[0], -lo[1], -lo[2]], on(p.lo, a), on(p.lo, c), on(p.lo, b));
    }
    for (const { n, rings } of prismFaces(p).slice(2)) for (let i = 2; i < rings[0]!.length; i++) tri(n, rings[0]![0]!, rings[0]![i - 1]!, rings[0]![i]!);
  }
  return { positions, normals };
}

/** 커널 결과와 같은 모양 (서로 맞닿기만 한 조각들이라 불리언이 필요 없다) */
export function prismResult(ps: readonly Prism[]): SolidResult {
  const { positions, normals } = prismTriangles(ps);
  const edges = visibleEdges(faceEdges(ps));
  const zs = ps.flatMap((p) => [range(p.region, p.lo)[0], range(p.region, p.hi)[1]]);
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i),
    edges: new Float32Array(edges),
    curves: Array.from({ length: edges.length / 6 }, (_, i): Vec3[] => [[edges[i * 6]!, edges[i * 6 + 1]!, edges[i * 6 + 2]!], [edges[i * 6 + 3]!, edges[i * 6 + 4]!, edges[i * 6 + 5]!]]),
    volume: ps.reduce((n, p) => n + prismVolume(p), 0),
    solids: 1,
    zRange: zs.length ? [Math.min(...zs), Math.max(...zs)] : null,
    valid: true,
  };
}
