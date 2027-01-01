// 표면 무늬(줄눈)의 자리 계산: 면마다의 가로·세로 방향, 가장 가까운 줄눈, 면 안쪽에 그어지는 선 (결정사항 2027-01-01 (2)).
// 무늬의 원점은 줄눈 둘이 만나는 자리의 가운데다. 거기서 오른쪽과 위로 한 장이 놓인다.
import type { SurfaceAnchor, SurfacePattern } from '../model/types';
import type { Vec3 } from './workPlane';

export type Uv = readonly [number, number];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 면을 밖에서 볼 때의 오른쪽(u)과 위(v). 수평면은 +X와 +Y. batchDraw의 셰이더와 같은 식이어야 한다 */
export function surfaceAxes(n: Vec3): { readonly u: Vec3; readonly v: Vec3 } {
  const l = Math.hypot(n[0], n[1]);
  if (l < 1e-3) return { u: [1, 0, 0], v: [0, Math.sign(n[2]) || 1, 0] };
  const u: Vec3 = [-n[1] / l, n[0] / l, 0];
  return { u, v: [-n[2] * u[1], n[2] * u[0], n[0] * u[1] - n[1] * u[0]] };
}

/** 휜 벽의 중심과, 각도를 재는 가운데 (라디안, 벽의 가운데 방향) */
export interface SurfaceArc {
  readonly c: readonly [number, number];
  readonly mid: number;
}
/** 면을 (u, v)로 펴는 법. 둥근 면은 원둘레를 따라 펴므로 줄눈의 간격이 그대로다 */
export interface SurfaceChart {
  /** 둥근 면이면 1 = 볼록한 쪽, -1 = 오목한 쪽. 평평하면 0 */
  readonly side: -1 | 0 | 1;
  uv(p: Vec3): Uv;
  /** 편 자리 → 면 위의 점 */
  at(q: Uv): Vec3;
  /** 무늬의 원점 */
  origin(p: SurfacePattern, anchors: readonly SurfaceAnchor[] | undefined): Uv;
}
/** 점 p에서 법선이 n인 면 */
export function surfaceChart(n: Vec3, p: Vec3, arc?: SurfaceArc): SurfaceChart {
  const [x, y] = arc ? [p[0] - arc.c[0], p[1] - arc.c[1]] : [0, 0];
  const radial = arc && Math.abs(n[2]) < 0.1 ? (n[0] * x + n[1] * y) / (Math.hypot(x, y) || 1) : 0;
  if (!arc || Math.abs(radial) < 0.95) {
    const { u, v } = surfaceAxes(n);
    const [pu, pv] = [dot(u, p), dot(v, p)];
    return { side: 0, at: ([a, b]) => [0, 1, 2].map((k) => p[k]! + u[k]! * (a - pu) + v[k]! * (b - pv)) as unknown as Vec3, uv: (q) => [dot(u, q), dot(v, q)], origin: (s, a) => surfaceOrigin(s, n, a) };
  }
  const side = radial > 0 ? 1 : -1;
  const angle = (q: Vec3) => {
    const d = Math.atan2(q[1] - arc.c[1], q[0] - arc.c[0]) - arc.mid;
    return arc.mid + d - Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
  };
  const r = Math.hypot(x, y);
  // 밖에서 볼 때 오른쪽: 볼록한 쪽은 반시계, 오목한 쪽은 시계 방향
  return {
    side,
    uv: (q) => [angle(q) * r * side, q[2]],
    at: ([a, b]) => [arc.c[0] + r * Math.cos((a / r) * side), arc.c[1] + r * Math.sin((a / r) * side), b],
    origin: (s, anchors) => {
      const a = anchors?.find(({ normal: m, at }) => Math.abs(m[2]) < 0.1 && (m[0] * (at[0] - arc.c[0]) + m[1] * (at[1] - arc.c[1])) * side > 0);
      return a ? [angle(a.at) * r * side, a.at[2]] : [-s.joint / 2, -s.joint / 2];
    },
  };
}

/** 등분한 면 (surfaceFit.ts가 계산). u·v = [무늬의 원점, 한 장의 치수] */
export interface SurfaceFit {
  readonly of: SurfacePattern;
  readonly normal: Vec3;
  /** 평평한 면: 법선 방향의 거리, 둥근 면: 반지름 */
  readonly d: number;
  readonly side: -1 | 0 | 1;
  readonly u?: Uv;
  readonly v?: Uv;
}
/** 요소마다 다른 무늬의 조건: 맞춘 자리, 수평면을 뺄지(벽), 휜 벽의 중심, 등분한 면들 */
export interface SurfaceDress {
  readonly anchors?: readonly SurfaceAnchor[];
  readonly wall?: boolean;
  /** 휜 벽: 둥근 면을 펴서 잰다 */
  readonly arc?: SurfaceArc;
  readonly fits?: readonly SurfaceFit[];
}
/** 점 p에서 법선이 n인 면에 그릴 무늬: 펴는 법, 원점, 치수(등분했으면 나눈 값) */
export function surfaceOn(s: SurfacePattern, n: Vec3, p: Vec3, dress?: SurfaceDress): { readonly chart: SurfaceChart; readonly origin: Uv; readonly size: SurfacePattern } {
  const chart = surfaceChart(n, p, dress?.arc);
  const o = chart.origin(s, dress?.anchors);
  const d = () => (chart.side ? Math.hypot(p[0] - dress!.arc!.c[0], p[1] - dress!.arc!.c[1]) : dot(n, p));
  const f = s.fit && dress?.fits?.find((x) => x.of === s && x.side === chart.side && Math.abs(x.d - d()) < 1 && (x.side || dot(x.normal, n) > 0.99999));
  return f ? { chart, origin: [f.u?.[0] ?? o[0], f.v?.[0] ?? o[1]], size: { ...s, width: f.u?.[1] ?? s.width, height: f.v?.[1] ?? s.height } } : { chart, origin: o, size: s };
}

/** 한 장과 줄눈 하나를 더한 간격. 0 = 그 방향의 줄눈이 없음 */
export const pitch = (p: SurfacePattern): Uv => [p.width ? p.width + p.joint : 0, p.height ? p.height + p.joint : 0];

/** 이 면에 쓰는 무늬의 원점 (u, v). 맞춘 적이 없으면 건물 전체가 같은 원점을 쓴다: 높이 0에 한 단의 밑이 온다 */
export function surfaceOrigin(p: SurfacePattern, n: Vec3, anchors: readonly SurfaceAnchor[] | undefined): Uv {
  let best: SurfaceAnchor | undefined;
  let near = 0.9; // 벽 끝을 조금 끌어 방향이 달라져도 맞춘 자리를 따라간다
  for (const a of anchors ?? []) if (dot(a.normal, n) > near) (near = dot(a.normal, n)), (best = a);
  if (!best) return [-p.joint / 2, -p.joint / 2];
  const { u, v } = surfaceAxes(n);
  return [dot(u, best.at), dot(v, best.at)];
}

const near = (x: number, step: number) => (step ? Math.round(x / step) * step : 0);
/** 그 점에서 가장 가까운 줄눈의 가운데. 그 방향의 줄눈이 없으면 null */
export function nearestJoint(p: SurfacePattern, o: Uv, at: Uv): { readonly u: number | null; readonly v: number | null; readonly row: number } {
  const [pu, pv] = pitch(p);
  const row = pv ? Math.floor((at[1] - o[1]) / pv) : 0;
  const off = o[0] + row * p.shift * pu;
  return { u: pu ? off + near(at[0] - off, pu) : null, v: pv ? o[1] + near(at[1] - o[1], pv) : null, row };
}

/**
 * 줄자가 붙을 줄눈: 그 점 가까이(reach mm 안)의 짧은 선들과, 줄눈이 만나는 점들.
 * wide면 줄눈의 양쪽 가장자리, 아니면 줄눈의 가운데.
 */
export function jointsNear(on: ReturnType<typeof surfaceOn>, p: Vec3, reach: number, wide: boolean): { readonly lines: (readonly [Vec3, Vec3])[]; readonly points: Vec3[] } {
  const { chart, origin, size } = on;
  const at = chart.uv(p);
  const j = nearestJoint(size, origin, at);
  const pv = pitch(size)[1];
  const sides = wide && size.joint ? [-size.joint / 2, size.joint / 2] : [0];
  const near = (x: number | null, c: number) => (x === null ? [] : sides.map((d) => x + d).filter((y) => Math.abs(y - c) <= reach));
  const [us, vs] = [near(j.u, at[0]), near(j.v, at[1])];
  // 세로 줄눈은 그 단 안에서만
  const [lo, hi] = pv ? [origin[1] + j.row * pv, origin[1] + (j.row + 1) * pv] : [-Infinity, Infinity];
  return {
    lines: [
      ...us.map((u) => [chart.at([u, Math.max(lo, at[1] - reach)]), chart.at([u, Math.min(hi, at[1] + reach)])] as const),
      ...vs.flatMap((v) => [[chart.at([at[0] - reach, v]), chart.at([at[0], v])] as const, [chart.at([at[0], v]), chart.at([at[0] + reach, v])] as const]),
    ],
    points: us.flatMap((u) => vs.map((v) => chart.at([u, v]))),
  };
}

/** 삼각형들(세 점씩 u, v)이 덮은 자리 안의 줄눈. double이면 줄눈의 양쪽 선, 아니면 가운데 선 하나 */
export function jointLines(p: SurfacePattern, o: Uv, tris: readonly number[], double: boolean): (readonly [number, number, number, number])[] {
  const [pu, pv] = pitch(p);
  const sides = double && p.joint ? [-p.joint / 2, p.joint / 2] : [0];
  const out: (readonly [number, number, number, number])[] = [];
  /** 줄마다의 구간: 열쇠 = 선의 자리 */
  const beds = new Map<number, [number, number][]>();
  const heads = new Map<string, { x: number; list: [number, number][] }>();
  for (let i = 0; i + 5 < tris.length; i += 6) {
    const P = [0, 2, 4].map((k) => [tris[i + k]!, tris[i + k + 1]!] as const);
    const range = (k: 0 | 1) => [Math.min(P[0]![k], P[1]![k], P[2]![k]), Math.max(P[0]![k], P[1]![k], P[2]![k])] as const;
    /** 축 k의 값이 c인 선이 삼각형을 지나는 구간 */
    const span = (k: 0 | 1, c: number): [number, number] | null => {
      const at: number[] = [];
      for (let e = 0; e < 3; e++) {
        const [a, b] = [P[e]!, P[(e + 1) % 3]!];
        if (a[k] < c === b[k] < c) continue;
        at.push(a[1 - k]! + ((b[1 - k]! - a[1 - k]!) * (c - a[k])) / (b[k] - a[k]));
      }
      return at.length === 2 ? [Math.min(...at), Math.max(...at)] : null;
    };
    const [v0, v1] = range(1);
    const [u0, u1] = range(0);
    if (pv)
      for (let r = Math.ceil((v0 - p.joint - o[1]) / pv); o[1] + r * pv <= v1 + p.joint; r++)
        sides.forEach((d, s) => {
          const g = span(1, o[1] + r * pv + d);
          const key = r * 2 + s;
          if (g) (beds.get(key) ?? beds.set(key, []).get(key)!).push(g);
        });
    if (pu)
      for (let r = pv ? Math.floor((v0 - o[1]) / pv) : 0, last = pv ? Math.floor((v1 - o[1]) / pv) : 0; r <= last; r++) {
        const off = o[0] + r * p.shift * pu;
        const [lo, hi] = pv ? [o[1] + r * pv + (double ? p.joint / 2 : 0), o[1] + (r + 1) * pv - (double ? p.joint / 2 : 0)] : [-Infinity, Infinity];
        for (let c = Math.ceil((u0 - p.joint - off) / pu); off + c * pu <= u1 + p.joint; c++)
          sides.forEach((d, s) => {
            const x = off + c * pu + d;
            const g = span(0, x);
            if (!g) return;
            const cut: [number, number] = [Math.max(g[0], lo), Math.min(g[1], hi)];
            if (cut[1] - cut[0] < 0.01) return;
            const key = `${r},${c},${s}`;
            (heads.get(key) ?? heads.set(key, { x, list: [] }).get(key)!).list.push(cut);
          });
      }
  }
  for (const [key, list] of beds) {
    const y = o[1] + Math.floor(key / 2) * pv + sides[key & 1 && sides.length > 1 ? 1 : 0]!;
    for (const [a, b] of merged(list)) out.push([a, y, b, y]);
  }
  for (const { x, list } of heads.values()) for (const [a, b] of merged(list)) out.push([x, a, x, b]);
  return out;
}

/** 이어지거나 겹친 구간을 하나로 */
function merged(list: [number, number][]): [number, number][] {
  list.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of list) {
    const last = out.at(-1);
    if (last && a <= last[1] + 0.05) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
