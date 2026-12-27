// 바닥 윗면의 모양 (결정사항 2026-12-26 (2)): 평평 / 경사 화살표(전체가 한 방향으로) / 높이 점(점과 접는 선 사이를 삼각형 평면들로).
// 높이는 평평할 때의 윗면(레벨 + 띄운 높이)에서 잰다. 여기서는 평면 도형마다의 높이 평면만 만들고, 두께는 floorJoin.ts가 준다.
import cdt2d from 'cdt2d';
import { regionOf, unite, type Region } from '../geometry/clip';
import { level, zAt, type SlopePlane } from '../geometry/prism';
import { arcInfo, arcPoints, profileHoleLoops, profileToLoop, transformPoint, transformProfile, xy, type Loop, type LoopVertex, type PlaneTransform } from './profile';
import type { FloorPoint, FloorRecipe, FloorSlope, Point2, Profile } from './types';
import { roundInput } from './units';

export interface Facet {
  readonly region: Region;
  readonly h: SlopePlane;
}

/** 같은 자리로 보는 거리 (mm) */
export const SAME = 0.5;
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

export const isShaped = (r: FloorRecipe): boolean => !!r.slope || !!r.points?.some((p) => p.z !== 0);

/** 경사 화살표 → 높이 평면 */
export function slopePlane(s: FloorSlope): SlopePlane {
  const [dx, dy] = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
  const L2 = dx * dx + dy * dy;
  const k = (s.zb - s.za) / L2;
  return [k * dx, k * dy, s.za - k * (dx * s.a[0] + dy * s.a[1])];
}

/** 경계의 꼭짓점들 (호를 나눈 점은 빼고) */
export const cornerPoints = (p: Profile): Point2[] => [profileToLoop(p), ...profileHoleLoops(p)].flatMap((l) => l.map(xy));

const segDist = (p: readonly number[], a: Point2, b: Point2) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const L2 = dx * dx + dy * dy || 1;
  const t = Math.min(1, Math.max(0, ((p[0]! - a[0]) * dx + (p[1]! - a[1]) * dy) / L2));
  return { t, d: Math.hypot(p[0]! - a[0] - dx * t, p[1]! - a[1] - dy * t) };
};
const inRing = (p: readonly number[], r: readonly Point2[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i]!, r[j]!];
    if (a[1] > p[1]! !== b[1] > p[1]! && p[0]! < ((b[0] - a[0]) * (p[1]! - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};
const onRing = (p: readonly number[], r: readonly Point2[]) => r.some((a, i) => segDist(p, a, r[(i + 1) % r.length]!).d < SAME);
/** 바닥 안이거나 경계 위 */
export function onFloor(p: readonly number[], profile: Profile): boolean {
  const { outer, holes } = regionOf(profile);
  if (onRing(p, outer) || holes.some((h) => onRing(p, h))) return true;
  // 호를 나눈 선과 실제 호 사이
  if ([profileToLoop(profile), ...profileHoleLoops(profile)].some((l) => l.some((v, i) => !!v[2] && onArc(p, v, l[(i + 1) % l.length]!)))) return true;
  return inRing(p, outer) && !holes.some((h) => inRing(p, h));
}

const onArc = (p: readonly number[], a: LoopVertex, b: LoopVertex) => {
  const { center: c, radius } = arcInfo(a, b, a[2]!);
  return Math.abs(dist(p, c) - radius) < SAME && [xy(a), ...arcPoints(a, b, a[2]!)].some((q, i, l) => segDist(p, q, l[i + 1] ?? xy(b)).d < SAME + sag(radius));
};
/** 6°마다 나눈 호의 활 높이 */
const sag = (radius: number) => radius * (1 - Math.cos(Math.PI / 60));

interface Knot {
  readonly p: Point2;
  readonly z: number;
}
/** 경계 한 바퀴를 높이가 있는 점들로: 꼭짓점과 경계 위의 점 사이(호 포함)는 길이에 비례 */
function ringKnots(loop: Loop, points: readonly FloorPoint[]): Knot[] {
  const zOf = (p: Point2) => points.find((x) => dist(x.at, p) < SAME)?.z ?? 0;
  return loop.flatMap((v, i) => {
    const w = loop[(i + 1) % loop.length]!;
    const line: { p: Point2; z: number | null }[] = [{ p: xy(v), z: zOf(xy(v)) }, ...(v[2] ? arcPoints(v, w, v[2]).map((p) => ({ p, z: null })) : []), { p: xy(w), z: zOf(xy(w)) }];
    for (const x of points) {
      if (line.some((k) => k.z !== null && dist(k.p, x.at) < SAME)) continue;
      const near = line.slice(1).map((k, j) => ({ j, ...segDist(x.at, line[j]!.p, k.p) })).sort((a, b) => a.d - b.d)[0]!;
      if (near.d >= SAME && !(v[2] && onArc(x.at, v, w))) continue;
      const twin = line.findIndex((k) => dist(k.p, x.at) < SAME);
      if (twin >= 0) line[twin] = { p: line[twin]!.p, z: x.z };
      else line.splice(near.j + 1, 0, { p: [x.at[0], x.at[1]], z: x.z });
    }
    const len = [0];
    for (let k = 1; k < line.length; k++) len.push(len[k - 1]! + dist(line[k - 1]!.p, line[k]!.p));
    return line.slice(0, -1).map((k, j): Knot => {
      if (k.z !== null) return { p: k.p, z: k.z };
      let [a, b] = [j, j];
      while (line[a]!.z === null) a--;
      while (line[b]!.z === null) b++;
      return { p: k.p, z: line[a]!.z! + ((line[b]!.z! - line[a]!.z!) * (len[j]! - len[a]!)) / (len[b]! - len[a]!) };
    });
  });
}

const crossing = (a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[]) => {
  const o = (p: readonly number[], q: readonly number[], r: readonly number[]) => (q[0]! - p[0]!) * (r[1]! - p[1]!) - (q[1]! - p[1]!) * (r[0]! - p[0]!);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};

/** 접는 선이 놓일 수 있는가: 점들이 있고, 바닥 안을 지나고, 서로 엇갈리지 않음 */
export function badFold(r: FloorRecipe): string | null {
  const pts = r.points ?? [];
  const rings = [regionOf(r.profile)].flatMap((x) => [x.outer, ...x.holes]);
  const lines = r.folds ?? [];
  for (const [i, [a, b]] of lines.entries()) {
    const [p, q] = [pts[a]?.at, pts[b]?.at];
    if (!p || !q || a === b) return '접는 선의 점 번호가 맞지 않음';
    if (lines.slice(0, i).some(([c, d]) => (c === a && d === b) || (c === b && d === a))) return '같은 접는 선이 둘';
    if (rings.some((ring) => ring.some((v, k) => !onSeg(v, p, q) && !onSeg(ring[(k + 1) % ring.length]!, p, q) && crossing(p, q, v, ring[(k + 1) % ring.length]!)))) return '접는 선이 바닥 밖으로 나감';
    for (const t of [0.25, 0.5, 0.75]) if (!onFloor([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], r.profile)) return '접는 선이 바닥 밖으로 나감';
    if (lines.slice(0, i).some(([c, d]) => crossing(p, q, pts[c]!.at, pts[d]!.at))) return '접는 선끼리 엇갈림. 엇갈리는 자리에 점을 더하고 나눠 이을 것';
  }
  return null;
}
const onSeg = (v: Point2, p: Point2, q: Point2) => segDist(v, p, q).d < SAME;

/** 바닥 → 높이 평면마다의 도형. 한 평면으로 이어진 삼각형은 하나로 묶는다 */
export function floorFacets(r: FloorRecipe): Facet[] {
  const region = regionOf(r.profile);
  if (r.slope) return [{ region, h: slopePlane(r.slope) }];
  const points = r.points ?? [];
  if (!isShaped(r)) return [{ region, h: level(0) }];
  const knots: Knot[] = [];
  const edges: [number, number][] = [];
  for (const loop of [profileToLoop(r.profile), ...profileHoleLoops(r.profile)]) {
    const ring = ringKnots(loop, points);
    ring.forEach((_, i) => edges.push([knots.length + i, knots.length + ((i + 1) % ring.length)]));
    knots.push(...ring);
  }
  for (const p of points) if (!knots.some((k) => dist(k.p, p.at) < SAME)) knots.push({ p: p.at, z: p.z });
  const find = (p: Point2) => knots.findIndex((k) => dist(k.p, p) < SAME);
  for (const [a, b] of r.folds ?? []) {
    const [p, q] = [points[a]!.at, points[b]!.at];
    // 선 위에 다른 점이 있으면 거기서 나눈다
    const on = knots.map((k, i) => ({ i, ...segDist(k.p, p, q) })).filter((x) => x.d < SAME).sort((x, y) => x.t - y.t).map((x) => x.i);
    const chain = on.length > 1 ? on : [find(p), find(q)];
    for (let i = 1; i < chain.length; i++) {
      const e: [number, number] = [chain[i - 1]!, chain[i]!];
      if (!edges.some(([x, y]) => (x === e[0] && y === e[1]) || (x === e[1] && y === e[0]))) edges.push(e);
    }
  }
  const o = knots[0]!.p;
  const tris = cdt2d(knots.map((k) => [k.p[0] - o[0], k.p[1] - o[1]]), edges, { exterior: false });
  const planeOf = (t: readonly number[]): { h: SlopePlane; area: number } => {
    const [a, b, c] = t.map((i) => knots[i!]!) as [Knot, Knot, Knot];
    const [bx, by, cx, cy] = [b.p[0] - a.p[0], b.p[1] - a.p[1], c.p[0] - a.p[0], c.p[1] - a.p[1]];
    const d = bx * cy - by * cx;
    const [bz, cz] = [b.z - a.z, c.z - a.z];
    const [gx, gy] = [(bz * cy - cz * by) / d, (cz * bx - bz * cx) / d];
    return { h: gx || gy ? [gx, gy, a.z - gx * a.p[0] - gy * a.p[1]] : level(a.z), area: Math.abs(d) / 2 };
  };
  const list = tris.map((t) => ({ t, ...planeOf(t) })).filter((x) => x.area > 0.5).sort((a, b) => b.area - a.area);
  // 큰 삼각형부터, 변을 나눠 가진 같은 평면의 삼각형을 모은다
  const used = new Set<number>();
  const out: Facet[] = [];
  list.forEach((seed, i) => {
    if (used.has(i)) return;
    used.add(i);
    const group = [seed.t];
    for (let k = 0; k < group.length; k++) {
      list.forEach((x, j) => {
        if (used.has(j) || x.t.filter((v) => group[k]!.includes(v)).length < 2) return;
        if (x.t.some((v) => Math.abs(zAt(seed.h, ...knots[v]!.p) - knots[v]!.z) > 0.005)) return;
        used.add(j);
        group.push(x.t);
      });
    }
    for (const region of unite(group.map((t) => ({ outer: t.map((v) => knots[v]!.p), holes: [] })))) out.push({ region, h: seed.h });
  });
  return out;
}

/** 그 자리의 높이. 바닥 밖이면 null */
export function heightAt(r: FloorRecipe, p: Point2): number | null {
  if (r.slope) return zAt(slopePlane(r.slope), p[0], p[1]);
  for (const f of floorFacets(r)) if ((inRing(p, f.region.outer) || onRing(p, f.region.outer)) && !f.region.holes.some((h) => inRing(p, h) && !onRing(p, h))) return zAt(f.h, p[0], p[1]);
  return null;
}

/** 점들을 새 자리로. 바닥 밖으로 나간 점과 그 접는 선은 뺀다 */
function refit(r: FloorRecipe, profile: Profile, at: (p: Point2) => Point2): FloorRecipe {
  const { points, folds, ...rest } = r;
  if (!points) return { ...rest, profile };
  const next: FloorPoint[] = [];
  const index = points.map((p) => {
    const q = at(p.at);
    if (!onFloor(q, profile) || next.some((x) => dist(x.at, q) < SAME)) return -1;
    next.push({ at: [roundInput(q[0]), roundInput(q[1])], z: p.z });
    return next.length - 1;
  });
  const lines = (folds ?? []).map(([a, b]) => [index[a]!, index[b]!] as const).filter(([a, b]) => a >= 0 && b >= 0);
  const out: FloorRecipe = { ...rest, profile, ...(next.length ? { points: next } : {}) };
  const good: (readonly [number, number])[] = [];
  for (const l of lines) if (!badFold({ ...out, folds: [...good, l] })) good.push(l);
  return good.length ? { ...out, folds: good } : out;
}

/** 경계를 바꾼 뒤의 모양: 꼭짓점 수가 같으면 높이가 그 꼭짓점을 따라간다 */
export function withProfile(r: FloorRecipe, profile: Profile): FloorRecipe {
  const [old, now] = [cornerPoints(r.profile), cornerPoints(profile)];
  const same = old.length === now.length;
  return refit(r, profile, (p) => {
    const i = same ? old.findIndex((c) => dist(c, p) < SAME) : -1;
    return i < 0 ? p : now[i]!;
  });
}
export const mapPoints = refit;

/** 평면 변환 (이동·회전·대칭) */
export function transformShape(r: FloorRecipe, profile: Profile, T: PlaneTransform): FloorRecipe {
  const at = (p: Point2): Point2 => {
    const q = transformPoint(p, T);
    return [roundInput(q[0]), roundInput(q[1])];
  };
  return {
    ...r,
    profile,
    ...(r.face ? { face: transformProfile(r.face, T) } : {}),
    ...(r.slope ? { slope: { ...r.slope, a: at(r.slope.a), b: at(r.slope.b) } } : {}),
    ...(r.points ? { points: r.points.map((p) => ({ ...p, at: at(p.at) })) } : {}),
  };
}

/** 가장 낮은 높이와 가장 높은 높이 */
export function heightRange(fs: readonly Facet[]): readonly [number, number] {
  const zs = fs.flatMap((f) => f.region.outer.map((p) => zAt(f.h, p[0], p[1])));
  return [Math.min(...zs), Math.max(...zs)];
}

