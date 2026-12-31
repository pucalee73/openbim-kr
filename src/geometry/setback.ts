// 정북(정남) 방향 높이 제한 (결정사항 2026-12-31 (5)). 대지 안의 자리마다 그 방향의 대지경계선까지 거리를 재고 지을 수 있는 높이를 정한다.
// 거리는 경계선에 수직이 아니라 정북 방향으로 잰다. 숫자는 src/knowledge/setbackRules.json과 프로젝트의 값에서 온다.
//
// 대지를 북쪽 방향의 좁고 긴 띠로 자른다: 꼭짓점마다 자르면 한 띠의 위아래는 변 하나씩이라, 거리와 높이가 띠 안에서 평면이 된다.
import type { SetbackSide } from '../model/types';
import type { Vec3 } from './workPlane';

export interface SetbackRule {
  /** [높이, 거리]: 높이 이하인 부분은 거리 이상. 낮은 것부터 (mm) */
  readonly steps: readonly (readonly [number, number])[];
  /** 마지막 높이를 넘는 부분: 높이 × ratio 이상 */
  readonly ratio: number;
}
export interface Lot {
  /** 꼭짓점 (반시계) */
  readonly pts: readonly (readonly [number, number])[];
  /** 꼭짓점 i에서 나가는 변이 원래의 몇 번째 변인가 (호는 여러 조각) */
  readonly edges: readonly number[];
}
/** 자리의 높이 제한이 한 평면인 볼록한 조각. 안쪽 좌표 (u = 동쪽, v = 북쪽), 높이는 지표면에서 */
export interface Zone {
  readonly poly: readonly (readonly [number, number])[];
  /** 높이 = a·u + b·v + c */
  readonly h: readonly [number, number, number];
  /** 거리 = da·u + db·v + dc */
  readonly d: readonly [number, number, number];
  readonly d0: number;
  readonly d1: number;
  /** 그리지 않는 조각 (높이 0) */
  readonly flat0: boolean;
}
export interface Setback {
  readonly zones: readonly Zone[];
  /** 북쪽(정남이면 남쪽)을 보는 변의 번호 */
  readonly facing: readonly number[];
  readonly world: (u: number, v: number, z: number) => Vec3;
  readonly local: (x: number, y: number) => readonly [number, number];
}

const EPS = 1e-6;
/** 높이가 h인 부분에 있어야 하는 거리 */
export function distanceFor(rule: SetbackRule, h: number): number {
  if (h <= 0) return 0;
  return rule.steps.find(([top]) => h <= top + EPS)?.[1] ?? h * rule.ratio;
}

type Poly = (readonly [number, number])[];
/** f ≥ 0인 쪽만 남긴다 */
function keep(poly: Poly, f: (p: readonly [number, number]) => number): Poly {
  const out: Poly = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    const [a, b] = [f(p), f(q)];
    if (a >= 0) out.push(p);
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) out.push([p[0] + ((q[0] - p[0]) * a) / (a - b), p[1] + ((q[1] - p[1]) * a) / (a - b)]);
  });
  return out;
}
const area = (p: Poly) => p.reduce((s, a, i) => s + a[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * a[1], 0) / 2;

/** @param north 도면 위쪽에서 시계 방향의 각도 (도). 정남을 기준으로 하면 +180 */
export function setback(lot: Lot, north: number, rule: SetbackRule, sides: readonly SetbackSide[] = []): Setback {
  const r = (north * Math.PI) / 180;
  const [nx, ny] = [Math.sin(r), Math.cos(r)];
  const local = (x: number, y: number) => [x * ny - y * nx, x * nx + y * ny] as const;
  const world = (u: number, v: number, z: number): Vec3 => [u * ny + v * nx, -u * nx + v * ny, z];
  const pts = lot.pts.map(([x, y]) => local(x, y));
  const cuts = [...new Set(pts.map((p) => Math.round(p[0] * 1e4) / 1e4))].sort((a, b) => a - b);
  const zones: Zone[] = [];
  const facing = new Set<number>();
  const last = rule.steps.at(-1) ?? [0, 0];
  const slope = Math.max(last[1], last[0] * rule.ratio);
  // 거리의 구간마다 [부터, 까지, 높이]. 높이 null = 거리 ÷ 비율
  const bands: [number, number, number | null][] = [];
  let from = 0;
  let h = 0;
  for (const [top, dist] of rule.steps) {
    if (dist > from) bands.push([from, dist, h]);
    from = Math.max(from, dist);
    h = top;
  }
  if (slope > from) bands.push([from, slope, h]);
  bands.push([slope, Infinity, null]);

  for (let k = 1; k < cuts.length; k++) {
    const [u0, u1] = [cuts[k - 1]!, cuts[k]!];
    if (u1 - u0 < 0.01) continue;
    const um = (u0 + u1) / 2;
    const hits = pts.flatMap((p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      if (p[0] > um === q[0] > um) return [];
      const m = (q[1] - p[1]) / (q[0] - p[0]);
      return [{ edge: lot.edges[i]!, m, c: p[1] - m * p[0], v: p[1] + m * (um - p[0]) }];
    }).sort((a, b) => a.v - b.v);
    for (let i = 1; i < hits.length; i += 2) {
      const [lo, hi] = [hits[i - 1]!, hits[i]!];
      facing.add(hi.edge);
      const side = sides.find((s) => s.edge === hi.edge);
      if (side?.exempt) continue;
      // 도로 건너편 경계선까지: 변에 수직으로 잰 너비를 북쪽 방향의 거리로
      const more = (side?.beyond ?? 0) * Math.hypot(1, hi.m);
      const d: [number, number, number] = [hi.m, -1, hi.c + more];
      const dist = (p: readonly [number, number]) => d[0] * p[0] + d[1] * p[1] + d[2];
      const at = (s: typeof lo, u: number): readonly [number, number] => [u, s.m * u + s.c];
      const strip: Poly = [at(lo, u0), at(lo, u1), at(hi, u1), at(hi, u0)];
      for (const [d0, d1, top] of bands) {
        let poly = keep(strip, (p) => dist(p) - d0);
        if (d1 < Infinity) poly = keep(poly, (p) => d1 - dist(p));
        if (poly.length < 3 || Math.abs(area(poly)) < 1) continue;
        zones.push({ poly, d, d0, d1, flat0: top === 0, h: top === null ? [d[0] / rule.ratio, d[1] / rule.ratio, d[2] / rule.ratio] : [0, 0, top] });
      }
    }
  }
  return { zones, facing: [...facing].sort((a, b) => a - b), world, local };
}

const heightAt = (z: Zone, p: readonly [number, number]) => z.h[0] * p[0] + z.h[1] * p[1] + z.h[2];
const distAt = (z: Zone, p: readonly [number, number]) => z.d[0] * p[0] + z.d[1] * p[1] + z.d[2];

/** 그릴 면(볼록 다각형)과 선분. base = 지표면의 높이 */
export function envelope(s: Setback, rule: SetbackRule, base: number): { faces: Vec3[][]; lines: [Vec3, Vec3][]; /** 평면에서 거리가 바뀌는 선 */ marks: { d: number; a: Vec3; b: Vec3 }[] } {
  const faces: Vec3[][] = [];
  const lines: [Vec3, Vec3][] = [];
  const marks: { d: number; a: Vec3; b: Vec3 }[] = [];
  for (const z of s.zones) {
    const up = (p: readonly [number, number], h: number) => s.world(p[0], p[1], base + h);
    if (!z.flat0) faces.push(z.poly.map((p) => up(p, heightAt(z, p))));
    z.poly.forEach((p, i) => {
      const q = z.poly[(i + 1) % z.poly.length]!;
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.01) return;
      const [dp, dq] = [distAt(z, p), distAt(z, q)];
      const onFrom = Math.abs(dp - z.d0) < 0.01 && Math.abs(dq - z.d0) < 0.01;
      const onTo = Math.abs(dp - z.d1) < 0.01 && Math.abs(dq - z.d1) < 0.01;
      if (onFrom && z.d0 > 0) {
        marks.push({ d: z.d0, a: up(p, 0), b: up(q, 0) });
        // 앞 구간에서 올라오는 수직면
        const below = z.d0 <= (rule.steps[0]?.[1] ?? 0) + EPS ? 0 : (rule.steps.filter(([, d]) => d < z.d0 - EPS).at(-1)?.[0] ?? 0);
        const top = heightAt(z, p);
        if (top - below > 1) {
          faces.push([up(p, below), up(q, below), up(q, heightAt(z, q)), up(p, top)]);
          lines.push([up(p, below), up(q, below)]);
        }
      }
      if (z.flat0) return;
      // 띠와 띠 사이의 이음선(북쪽 방향)은 긋지 않는다. 대지의 가장자리는 긋는다
      const seam = Math.abs(q[0] - p[0]) < 0.01 && s.zones.some((o) => o !== z && o.d0 === z.d0 && Math.sign(mid(o) - p[0]) === -Math.sign(mid(z) - p[0]) && touches(o, p, q));
      if (!seam || onFrom || onTo) lines.push([up(p, heightAt(z, p)), up(q, heightAt(z, q))]);
    });
  }
  return { faces, lines, marks };
}
const mid = (z: Zone) => z.poly.reduce((s, p) => s + p[0], 0) / z.poly.length;
function touches(o: Zone, p: readonly [number, number], q: readonly [number, number]): boolean {
  const vs = o.poly.filter((x) => Math.abs(x[0] - p[0]) < 0.02).map((x) => x[1]);
  return vs.length > 1 && Math.min(...vs) < Math.max(p[1], q[1]) - 0.01 && Math.max(...vs) > Math.min(p[1], q[1]) + 0.01;
}

/** 봐주는 어긋남 (mm) */
const TOL = 1;
export interface Over {
  /** 넘은 부분의 삼각형 (절대 좌표 XYZ) */
  readonly tris: number[];
  /** 가장 많이 넘은 높이 (mm) */
  readonly height: number;
  /** 가장 많이 모자란 거리 (mm) */
  readonly short: number;
}
/** 삼각형들(꼭짓점 XYZ) 가운데 높이 제한을 넘은 부분. 없으면 null */
export function overLimit(s: Setback, rule: SetbackRule, base: number, tris: ArrayLike<number>): Over | null {
  const out: number[] = [];
  let [height, short] = [0, 0];
  const boxes = s.zones.map((z) => { const us = z.poly.map((p) => p[0]); const vs = z.poly.map((p) => p[1]); return [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)] as const; });
  type P = readonly [number, number, number];
  const cut = (poly: P[], f: (p: P) => number): P[] => {
    const r: P[] = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      const [a, b] = [f(p), f(q)];
      if (a >= 0) r.push(p);
      if ((a > 0 && b < 0) || (a < 0 && b > 0)) r.push([0, 1, 2].map((k) => p[k]! + ((q[k]! - p[k]!) * a) / (a - b)) as unknown as P);
    });
    return r;
  };
  for (let t = 0; t + 8 < tris.length; t += 9) {
    const c: P[] = [0, 3, 6].map((k) => { const [u, v] = s.local(tris[t + k]!, tris[t + k + 1]!); return [u, v, tris[t + k + 2]! - base] as P; });
    if (c.every((p) => p[2] <= TOL)) continue;
    const [a0, a1] = [Math.min(c[0]![0], c[1]![0], c[2]![0]), Math.max(c[0]![0], c[1]![0], c[2]![0])];
    const [b0, b1] = [Math.min(c[0]![1], c[1]![1], c[2]![1]), Math.max(c[0]![1], c[1]![1], c[2]![1])];
    s.zones.forEach((z, k) => {
      const b = boxes[k]!;
      if (a1 < b[0] || a0 > b[1] || b1 < b[2] || b0 > b[3]) return;
      let poly = cut(c, (p) => p[2] - (z.h[0] * p[0] + z.h[1] * p[1] + z.h[2]) - TOL);
      const ccw = area(z.poly as Poly) > 0 ? 1 : -1;
      for (let i = 0; i < z.poly.length && poly.length; i++) {
        const [p, q] = [z.poly[i]!, z.poly[(i + 1) % z.poly.length]!];
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (L > 1e-3) poly = cut(poly, (x) => (ccw * ((q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]))) / L);
      }
      // 거리의 경계에 딱 맞춰 선 벽은 넘은 것이 아니다
      if (z.d1 < Infinity) poly = cut(poly, (x) => z.d1 - TOL - (z.d[0] * x[0] + z.d[1] * x[1] + z.d[2]));
      if (poly.length < 3) return;
      for (const p of poly) {
        height = Math.max(height, p[2] - heightAt(z, [p[0], p[1]]));
        short = Math.max(short, distanceFor(rule, p[2]) - distAt(z, [p[0], p[1]]));
      }
      for (let i = 2; i < poly.length; i++) for (const p of [poly[0]!, poly[i - 1]!, poly[i]!]) out.push(...s.world(p[0], p[1], p[2] + base));
    });
  }
  return out.length ? { tris: out, height, short } : null;
}

/** 면들을 평면으로 자른 선분 (단면도의 제한선) */
export function cutFaces(faces: readonly (readonly Vec3[])[], cut: { readonly normal: Vec3; readonly at: Vec3 }): [Vec3, Vec3][] {
  const d = (p: Vec3) => (p[0] - cut.at[0]) * cut.normal[0] + (p[1] - cut.at[1]) * cut.normal[1] + (p[2] - cut.at[2]) * cut.normal[2];
  return faces.flatMap((f): [Vec3, Vec3][] => {
    const on: Vec3[] = [];
    f.forEach((p, i) => {
      const q = f[(i + 1) % f.length]!;
      const [a, b] = [d(p), d(q)];
      if (a >= 0 !== b >= 0) on.push([0, 1, 2].map((k) => p[k]! + ((q[k]! - p[k]!) * a) / (a - b)) as unknown as Vec3);
    });
    return on.length === 2 ? [[on[0]!, on[1]!]] : [];
  });
}
