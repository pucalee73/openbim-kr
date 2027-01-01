// 벽 접합 (결정사항 2026-12-25 (4)): 모서리(L), T자, 십자, 한 점에 여럿.
//
// - 어느 벽끼리 만나는지는 관계 객체(joins)로 저장한다. 명령이 끝날 때 자동으로 맞춘다(syncWallJoins).
// - 맞물린 모양은 저장하지 않고 여기서 푼다. 만나는 점(노드)마다 벽을 바깥으로 나가는 반직선(ray)으로 보고:
//   1) 구조가 있는 벽끼리 푼다. 지나가는 벽, 없으면 가장 곧게 이어지는 두 벽이 "짝". 짝의 구조는 서로 맞물리고 나머지 구조는 짝의 구조면에서 멈춘다
//   2) 이웃한 두 벽 사이의 쐐기마다 마주 보는 마감끼리 맞물린다 (같은 층은 같은 층끼리)
//   3) 구조가 없는 벽(칸막이)은 다른 벽의 마감면에서 멈춘다
// - 익스플로드한 조각들은 나누기 전 벽의 선을 함께 쓴다. 같은 선 위에 있거나 나란히 가까이(NEAR) 있는 조각(mates)은 한 벽의 층으로
//   묶어 풀고, 답을 조각마다 나눠 준다. 그래서 나눈 뒤에도 모양이 그대로고, 멀리 옮긴 조각은 저절로 묶음에서 빠진다
// - 높이가 다른 벽은 높이 구간마다 따로 풀어, 만나는 구간만 맞물린다.
import { profileOf, regionOf, unite } from '../geometry/clip';
import type { SlopePlane } from '../geometry/prism';
import type { Transaction } from './store';
import { relation, type IdSource } from './factory';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { arcInfo, bulgeOf, bulgeThrough, isSimpleLoop, loopArea, loopToProfile, reverseLoop, type LoopVertex } from './profile';
import { ModelQuery } from './query';
import type { ModelDoc, PartRole, Point2, Profile, WallLine } from './types';
import { AIR } from './types';
import { isWall, lineDepth, roundLine, wallHeight, wallPlan, type WallElement } from './wall';

const EPS = 1e-6;
const TAU = Math.PI * 2;
/** 끝점이 만났다고 보는 오차 (mm) */
const TOUCH = 1;
/** 이보다 곧으면 한 줄로 이어진 것 (rad) */
const STRAIGHT = 0.02;

// ───────── 벽의 평면 좌표: s = 선을 따라 간 거리, o = 진행 방향 왼쪽으로 떨어진 거리 ─────────
type Curve = { readonly p: Point2; readonly d: Point2; readonly arc?: undefined } | { readonly arc: true; readonly c: Point2; readonly R: number; readonly sgn: 1 | -1; readonly a0: number };

interface Strip {
  /** 왼쪽 거리 o0 < o1 */
  readonly o0: number;
  readonly o1: number;
  readonly part: PartRole;
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly gap: boolean;
}

interface Wall {
  readonly id: GlobalId;
  readonly curve: Curve;
  readonly L: number;
  /** o가 작은 것부터 */
  readonly strips: readonly Strip[];
  /** 바깥 → 안 (유형에 적힌 차례) */
  readonly inward: readonly Strip[];
  readonly min: number;
  readonly max: number;
  /** 구조의 범위. 없으면 null */
  readonly core: readonly [number, number] | null;
  readonly z0: number;
  readonly z1: number;
  readonly free: { readonly a: boolean; readonly b: boolean };
  /** 윗면을 마감으로 덮는다 */
  readonly capTop: boolean;
  /** 바깥쪽이 선의 왼쪽(1)인가 오른쪽(-1)인가 */
  readonly side: 1 | -1;
  /** 익스플로드한 조각 */
  readonly piece: boolean;
  /** 한 벽을 이루는 다른 조각들과 그 선의 자리(이 벽의 선에서 왼쪽으로). pairMates가 채운다 */
  readonly mates: { readonly wall: Wall; readonly shift: number }[];
}

function wallInfo(el: WallElement, q: ModelQuery, registry: ParameterRegistry): Wall | null {
  const w = wallPlan(el, q, registry);
  if (!w.layers.length || !q.levelOf(el.id)) return null;
  const { a, b, mid } = w.line;
  const g = mid ? bulgeThrough(a, b, mid) : 0;
  let curve: Curve;
  let L: number;
  if (g) {
    const i = arcInfo(a, b, g);
    curve = { arc: true, c: i.center, R: i.radius, sgn: g > 0 ? 1 : -1, a0: Math.atan2(a[1] - i.center[1], a[0] - i.center[0]) };
    L = Math.abs(i.sweep) * i.radius;
  } else {
    L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1) return null;
    curve = { p: a, d: [(b[0] - a[0]) / L, (b[1] - a[1]) / L] };
  }
  const ref = lineDepth(w);
  const side = w.flipped ? -1 : 1;
  let d = 0;
  const strips = w.layers.map((l): Strip => {
    const [p, r] = [side * (ref - d), side * (ref - d - l.thickness)];
    d += l.thickness;
    return { o0: Math.min(p, r), o1: Math.max(p, r), part: l.part, material: l.material ?? q.defaultMaterial(l.part), ...(l.air ? { finish: AIR } : l.finish ? { finish: l.finish } : {}), gap: !!l.gap };
  });
  const inward = strips.slice();
  strips.sort((x, y) => x.o0 - y.o0);
  const solid = strips.filter((s) => s.part === 'structure');
  const z0 = q.baseZ(el, registry);
  const flag = (key: string) => registry.valueOf(el.params, key) !== true;
  const out: Wall = {
    id: el.id, curve, L, strips, inward, min: strips[0]!.o0, max: strips.at(-1)!.o1,
    core: solid.length ? [solid[0]!.o0, solid.at(-1)!.o1] : null,
    z0, z1: z0 + wallHeight(el, q, registry), free: { a: flag('noJoinStart'), b: flag('noJoinEnd') }, capTop: !flag('capTop') && !el.recipe.profile, side, piece: el.params.lineOffset !== undefined, mates: [],
  };
  return curve.arc && Math.min(curve.R - curve.sgn * out.min, curve.R - curve.sgn * out.max) <= 1 ? null : out;
}

const at = (w: Wall, s: number, o = 0): Point2 => {
  const c = w.curve;
  if (!c.arc) return [c.p[0] + c.d[0] * s - c.d[1] * o, c.p[1] + c.d[1] * s + c.d[0] * o];
  const t = c.a0 + (c.sgn * s) / c.R;
  const r = c.R - c.sgn * o;
  return [c.c[0] + Math.cos(t) * r, c.c[1] + Math.sin(t) * r];
};
const tangent = (w: Wall, s: number): number => {
  const c = w.curve;
  return c.arc ? c.a0 + (c.sgn * s) / c.R + (c.sgn * Math.PI) / 2 : Math.atan2(c.d[1], c.d[0]);
};
function project(w: Wall, p: Point2): { s: number; o: number } {
  const c = w.curve;
  if (!c.arc) {
    const [x, y] = [p[0] - c.p[0], p[1] - c.p[1]];
    return { s: x * c.d[0] + y * c.d[1], o: c.d[0] * y - c.d[1] * x };
  }
  const half = w.L / c.R / 2;
  let t = c.sgn * (Math.atan2(p[1] - c.c[1], p[0] - c.c[0]) - c.a0) - half; // 호의 가운데에서 잰 각도
  t = ((((t + Math.PI) % TAU) + TAU) % TAU) - Math.PI + half;
  return { s: t * c.R, o: c.sgn * (c.R - Math.hypot(p[0] - c.c[0], p[1] - c.c[1])) };
}

/** 익스플로드한 조각을 옮겨도 이만큼까지는 같은 벽의 층으로 본다 (mm): 벽돌을 조금 밀어도 모서리가 맞물리게 */
const NEAR = 200;
/** v의 선이 w의 선과 나란하면(같은 방향, 호는 같은 중심) w에서 왼쪽으로 떨어진 거리. 아니면 null */
function shiftOf(w: Wall, v: Wall): number | null {
  const [c, k] = [w.curve, v.curve];
  if (c.arc || k.arc) {
    if (!c.arc || !k.arc || c.sgn !== k.sgn || dist(c.c, k.c) > 0.05) return null;
    return c.sgn * (c.R - k.R);
  }
  if (c.d[0] * k.d[0] + c.d[1] * k.d[1] < 0.99) return null;
  const [p, q] = [project(w, at(v, 0)).o, project(w, at(v, v.L)).o];
  return Math.abs(p - q) < 0.05 ? (Math.abs(p) < 0.05 ? 0 : p) : null;
}
/** 익스플로드한 조각끼리 잇는다: 같은 선을 쓰거나, 나란히 가까이 있는 것. 보통 벽은 건드리지 않는다 */
function pairMates(walls: readonly Wall[]): void {
  const pieces = walls.filter((w) => w.piece);
  const links = new Map<Wall, { wall: Wall; shift: number }[]>(pieces.map((w) => [w, []]));
  pieces.forEach((w, i) => {
    for (const v of pieces.slice(i + 1)) {
      if ((w.core && v.core && !sameLine(w, v)) || Math.min(w.z1, v.z1) - Math.max(w.z0, v.z0) < TOUCH) continue;
      const shift = shiftOf(w, v);
      if (shift === null) continue;
      const lap = Math.min(w.max, v.max + shift) - Math.max(w.min, v.min + shift);
      if (lap > Math.min(w.max - w.min, v.max - v.min) / 2 || (shift && -lap > NEAR)) continue;
      const [a, b] = [project(w, at(v, 0)).s, project(w, at(v, v.L)).s];
      if (Math.min(w.L, b) - Math.max(0, a) < TOUCH) continue;
      links.get(w)!.push({ wall: v, shift });
      links.get(v)!.push({ wall: w, shift: -shift });
    }
  });
  for (const w of pieces) {
    const seen = new Map<Wall, number>([[w, 0]]);
    for (const [x, s] of seen) for (const l of links.get(x)!) if (!seen.has(l.wall)) seen.set(l.wall, s + l.shift);
    seen.delete(w);
    for (const [wall, shift] of seen) w.mates.push({ wall, shift });
  }
}
const sameLine = (w: Wall, v: Wall) => shiftOf(w, v) === 0;
/** 문서의 벽 전부 (조각끼리의 묶음까지) */
function allWalls(q: ModelQuery, registry: ParameterRegistry): Map<GlobalId, Wall> {
  const list = q.all('element').filter(isWall).flatMap((el) => wallInfo(el, q, registry) ?? []);
  pairMates(list);
  return new Map(list.map((w) => [w.id, w]));
}
/** 맞붙은 조각까지 합친 왼쪽 거리의 범위 */
const hull = (w: Wall): readonly [number, number] => [Math.min(w.min, ...w.mates.map((m) => m.wall.min + m.shift)), Math.max(w.max, ...w.mates.map((m) => m.wall.max + m.shift))];

/** 두 선(왼쪽으로 각각 o1, o2 떨어진)의 교점들 */
function crossings(a: Curve, o1: number, b: Curve, o2: number): Point2[] {
  const lineOf = (c: Exclude<Curve, { arc: true }>, o: number) => ({ p: [c.p[0] - c.d[1] * o, c.p[1] + c.d[0] * o] as Point2, d: c.d });
  if (!a.arc && !b.arc) {
    const [l, m] = [lineOf(a, o1), lineOf(b, o2)];
    const det = l.d[0] * m.d[1] - l.d[1] * m.d[0];
    if (Math.abs(det) < 1e-9) return [];
    const t = ((m.p[0] - l.p[0]) * m.d[1] - (m.p[1] - l.p[1]) * m.d[0]) / det;
    return [[l.p[0] + l.d[0] * t, l.p[1] + l.d[1] * t]];
  }
  if (a.arc && b.arc) {
    const [r, R] = [a.R - a.sgn * o1, b.R - b.sgn * o2];
    const [dx, dy] = [b.c[0] - a.c[0], b.c[1] - a.c[1]];
    const D = Math.hypot(dx, dy);
    if (D < EPS) return [];
    const x = (D * D + r * r - R * R) / (2 * D);
    const h2 = r * r - x * x;
    if (h2 < -1e-6 * r) return [];
    const h = Math.sqrt(Math.max(0, h2));
    const [ux, uy] = [dx / D, dy / D];
    return [1, -1].map((k): Point2 => [a.c[0] + ux * x - uy * h * k, a.c[1] + uy * x + ux * h * k]);
  }
  if (a.arc) return crossings(b, o2, a, o1);
  const l = lineOf(a, o1);
  const c = b as Extract<Curve, { arc: true }>;
  const r = c.R - c.sgn * o2;
  const t0 = (c.c[0] - l.p[0]) * l.d[0] + (c.c[1] - l.p[1]) * l.d[1];
  const foot: Point2 = [l.p[0] + l.d[0] * t0, l.p[1] + l.d[1] * t0];
  const h2 = r * r - (foot[0] - c.c[0]) ** 2 - (foot[1] - c.c[1]) ** 2;
  if (h2 < -1e-6 * r) return [];
  const h = Math.sqrt(Math.max(0, h2));
  return [1, -1].map((k): Point2 => [foot[0] + l.d[0] * h * k, foot[1] + l.d[1] * h * k]);
}
const dist = (p: Point2, q: Point2) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const nearest = (ps: readonly Point2[], to: Point2): Point2 | null => ps.reduce<Point2 | null>((m, p) => (!m || dist(p, to) < dist(m, to) ? p : m), null);

// ───────── 만나는 자리 ─────────
/** 벽의 어디가: 시작, 끝, 가운데 */
export type JoinPlace = 'a' | 'b' | 'mid';
interface Member {
  readonly wall: Wall;
  readonly place: JoinPlace;
  readonly s: number;
}
interface Contact {
  readonly p: Point2;
  readonly m: readonly [Member, Member];
}

/** 두 벽이 만나는 자리들. 없으면 [] */
function contacts(w: Wall, v: Wall): Contact[] {
  if (Math.min(w.z1, v.z1) - Math.max(w.z0, v.z0) < TOUCH) return [];
  const out: Contact[] = [];
  const has = (x: Wall, place: JoinPlace) => out.some((c) => c.m.some((m) => m.wall === x && m.place === place));
  const span = new Map([w, v].map((x) => [x, hull(x)]));
  const half = (x: Wall) => Math.max(TOUCH, span.get(x)![1], -span.get(x)![0]);
  const ends = (x: Wall) => (['a', 'b'] as const).filter((e) => x.free[e]).map((e) => ({ e, s: e === 'a' ? 0 : x.L }));
  const within = (x: Wall, o: number) => o > span.get(x)![0] - TOUCH && o < span.get(x)![1] + TOUCH;
  const sinAt = (s: number, t: number) => Math.abs(Math.sin(tangent(w, s) - tangent(v, t)));
  // 끝과 끝: 서로의 두께 안에 들어와 있으면 한 모서리
  for (const x of ends(w)) {
    for (const y of ends(v)) {
      const [p, r] = [at(w, x.s), at(v, y.s)];
      const [pv, rw] = [project(v, p), project(w, r)];
      const near = dist(p, r) <= TOUCH;
      if (!near && !(within(v, pv.o) && within(w, rw.o) && Math.abs(pv.s - y.s) <= half(w) && Math.abs(rw.s - x.s) <= half(v))) continue;
      // 같은 쪽으로 포개진 벽은 모서리가 아니다
      const out1 = tangent(w, x.s) + (x.e === 'a' ? 0 : Math.PI);
      const out2 = tangent(v, y.s) + (y.e === 'a' ? 0 : Math.PI);
      if (Math.cos(out1 - out2) > 0.985) continue;
      const straight = Math.cos(out1 - out2) < -0.985;
      if (straight && !near && Math.abs(pv.o) > TOUCH) continue; // 나란히 어긋난 벽
      const c = near || straight ? p : (nearest(crossings(w.curve, 0, v.curve, 0), p) ?? p);
      out.push({ p: c, m: [{ wall: w, place: x.e, s: x.s }, { wall: v, place: y.e, s: y.s }] });
    }
  }
  // 끝이 다른 벽의 중간에: T자
  for (const [x, y, swap] of [[w, v, false], [v, w, true]] as const) {
    for (const e of ends(x)) {
      if (has(x, e.e)) continue;
      const p = at(x, e.s);
      const f = project(y, p);
      if (!within(y, f.o) || f.s <= TOUCH || f.s >= y.L - TOUCH) continue;
      if (sinAt(swap ? f.s : e.s, swap ? e.s : f.s) < 0.17) continue; // 거의 나란하면 T자가 아니다
      const c = nearest(crossings(x.curve, 0, y.curve, 0), p) ?? at(y, f.s);
      const s = project(y, c).s;
      if (s <= TOUCH || s >= y.L - TOUCH) continue;
      out.push({ p: c, m: [{ wall: x, place: e.e, s: e.s }, { wall: y, place: 'mid', s }] });
    }
  }
  // 서로 지나감: 십자
  for (const p of crossings(w.curve, 0, v.curve, 0)) {
    const [s, t] = [project(w, p).s, project(v, p).s];
    if (s <= half(v) || s >= w.L - half(v) || t <= half(w) || t >= v.L - half(w) || sinAt(s, t) < 0.17) continue;
    out.push({ p, m: [{ wall: w, place: 'mid', s }, { wall: v, place: 'mid', s: t }] });
  }
  return out;
}

// ───────── 노드 풀이 ─────────
/** 노드에서 바깥으로 나가는 벽 한 토막. u = 나가는 방향의 왼쪽 거리 = out × o */
interface Ray {
  readonly wall: Wall;
  readonly out: 1 | -1;
  readonly s: number;
  readonly angle: number;
  readonly through: boolean;
  /** u가 작은 것부터 */
  readonly strips: readonly Strip[];
  readonly min: number;
  readonly max: number;
  /** 풀이에 쓰는 가운데: 구조, 또는 벽 전체 */
  core: readonly [number, number];
  /** 끝을 자르는 꺾은선 (u가 작은 것부터) */
  cut: Cut[];
}
interface Cut {
  readonly u0: number;
  readonly p0: Point2;
  readonly u1: number;
  readonly p1: Point2;
}

/** 재료가 같은 벽끼리 이어진 자리: 선을 그리지 않는다 */
export interface Seam {
  readonly p: Point2;
  readonly q: Point2;
  readonly material: GlobalId | null;
  /** 한 줄로 곧게 이어짐: 끝의 세로 모서리도 없다 */
  readonly flat: boolean;
}

interface Solved {
  /** `${벽}:${out}` → 끝을 자르는 꺾은선 */
  readonly cuts: Map<string, readonly Cut[]>;
  /** 지나가는 벽 가운데 끊기지 않는 것: 가운데(구조)와 왼쪽·오른쪽 마감 */
  readonly keep: Map<GlobalId, { core: boolean; left: boolean; right: boolean; span: readonly [number, number] }>;
  readonly seams: readonly Seam[];
}

const turn = (from: number, to: number) => (((to - from) % TAU) + TAU) % TAU;

function solveNode(p: Point2, members: readonly Member[]): Solved | null {
  const rays: Ray[] = members.flatMap(({ wall, place, s }) =>
    (place === 'a' ? [1] : place === 'b' ? [-1] : [1, -1]).map((o): Ray => {
      const out = o as 1 | -1;
      const strips = (out > 0 ? wall.strips : wall.strips.map((x) => ({ ...x, o0: -x.o1, o1: -x.o0 })).reverse()) as Strip[];
      const core = wall.core ? (out > 0 ? wall.core : ([-wall.core[1], -wall.core[0]] as const)) : ([strips[0]!.o0, strips.at(-1)!.o1] as const);
      return { wall, out, s, angle: tangent(wall, s) + (out > 0 ? 0 : Math.PI), through: place === 'mid', strips, min: strips[0]!.o0, max: strips.at(-1)!.o1, core, cut: [] };
    }),
  );
  rays.sort((a, b) => turn(0, a.angle) - turn(0, b.angle) || (a.wall.id < b.wall.id ? -1 : 1));
  const meet = (a: Ray, u: number, b: Ray, v: number) => nearest(crossings(a.wall.curve, a.out * u, b.wall.curve, b.out * v), p);
  /** 노드를 지나 dir 쪽으로 그은 선과 만나는 점 */
  const onLine = (a: Ray, u: number, dir: number): Point2 =>
    nearest(crossings(a.wall.curve, a.out * u, { p, d: [Math.cos(dir), Math.sin(dir)] }, 0), p) ?? at(a.wall, a.s, a.out * u);
  const far = (a: Ray, x: Point2) => a.out * (project(a.wall, x).s - a.s);

  // 1) 누가 주인공인가
  const cored = rays.filter((r) => r.wall.core);
  const soft = rays.filter((r) => !r.wall.core);
  let main: Ray[];
  if (cored.length >= 2) main = cored;
  else if (soft.some((r) => r.through)) {
    const t = soft.filter((r) => r.through);
    main = t.filter((r) => r.wall === t[0]!.wall);
  } else main = cored.length ? cored : rays;
  const pair = pickPair(main);
  if (!cored.length || cored.length < 2) main = pair;
  // 구조가 아닌 벽이 주인공이면 벽 전체를 한 덩어리로 (구조 하나가 칸막이에 닿을 때 포함)
  const seams: Seam[] = [];
  const addSeam = (a: Point2, b: Point2, material: GlobalId | null, flat: boolean) => dist(a, b) > 0.05 && seams.push({ p: a, q: b, material, flat });
  const [i, j] = pair;

  // 2) 짝의 가운데
  const joined = (a: Ray, la: readonly Strip[], b: Ray, lb: readonly Strip[], ua: number, ub: number, w: number) => {
    // la: ua에서 바깥(u가 커지는) 쪽으로, lb: ub에서 u가 작아지는 쪽으로. w = a에서 b로 도는 각
    const steps = match(la, lb);
    const mismatch = steps.some((x) => Math.abs(ua + x.a1 + (ub - x.b1)) > 0.01 || Math.abs(ua + x.a0 + (ub - x.b0)) > 0.01);
    const straight = Math.abs(w - Math.PI) < STRAIGHT;
    const line = straight || (Math.abs(Math.sin(w)) < 0.2 && mismatch);
    const bis = a.angle + w / 2;
    const pt = (x: number, y: number): [Point2, Point2] | null => {
      if (line) return [onLine(a, ua + x, bis), onLine(b, ub - y, bis)];
      const m = meet(a, ua + x, b, ub - y);
      return m && [m, m];
    };
    const [ca, cb]: [Cut[], Cut[]] = [[], []];
    for (const x of steps) {
      const [s0, s1] = [pt(x.a0, x.b0), pt(x.a1, x.b1)];
      if (!s0 || !s1) return null;
      if (x.a1 > x.a0 + EPS) ca.push({ u0: ua + x.a0, p0: s0[0], u1: ua + x.a1, p1: s1[0] });
      if (x.b1 > x.b0 + EPS) cb.push({ u0: ub - x.b1, p0: s1[1], u1: ub - x.b0, p1: s0[1] });
      if (x.solid && (!line || !mismatch)) addSeam(s0[0], s1[0], x.solid.material, straight && !mismatch);
    }
    return [ca, cb.reverse()] as const;
  };
  const inside = (r: Ray, lo: number, hi: number) => r.strips.filter((x) => x.o0 > lo - EPS && x.o1 < hi + EPS);
  if (j && !(i!.wall === j.wall)) {
    // i의 가운데를 오른쪽 → 왼쪽으로, j는 왼쪽 → 오른쪽으로 짝짓는다 (j 쪽에서 i로 도는 쐐기의 바깥에서 시작)
    const r = joined(i!, inside(i!, ...i!.core), j, [...inside(j, ...j.core)].reverse(), i!.core[0], j.core[1], turn(i!.angle, j.angle));
    if (!r) return null;
    i!.cut.push(...r[0]);
    j.cut.push(...r[1]);
  } else if (!j) i!.cut.push({ u0: i!.core[0], p0: onLine(i!, i!.core[0], i!.angle + Math.PI / 2), u1: i!.core[1], p1: onLine(i!, i!.core[1], i!.angle + Math.PI / 2) });

  /** k의 [lo, hi]를 앞뒤 이웃(prev의 왼쪽 면, next의 오른쪽 면)에서 멈춘다 */
  const butt = (k: Ray, lo: number, hi: number, prev: Ray, uPrev: number, next: Ray, uNext: number): Cut[] | null => {
    const w = prev === next ? TAU : turn(prev.angle, next.angle);
    let faces: [Ray, number][] = [[prev, uPrev], [next, uNext]];
    if (prev === next) {
      const t = turn(prev.angle, k.angle);
      if (Math.abs(t - Math.PI) < 0.35) return [{ u0: lo, p0: onLine(k, lo, k.angle + Math.PI / 2), u1: hi, p1: onLine(k, hi, k.angle + Math.PI / 2) }];
      faces = [t < Math.PI ? faces[0]! : faces[1]!];
    }
    faces = faces.filter(([r]) => Math.abs(Math.sin(r.angle - k.angle)) > 0.1);
    const stop = (u: number): Point2 | null => {
      const ps = faces.map(([r, v]) => meet(k, u, r, v)).filter((x): x is Point2 => !!x);
      if (!ps.length) return null;
      return ps.reduce((m, x) => (w <= Math.PI + STRAIGHT === far(k, x) > far(k, m) ? x : m));
    };
    const us = [lo, hi];
    if (faces.length === 2 && Math.abs(w - Math.PI) > STRAIGHT) {
      const o = meet(prev, uPrev, next, uNext);
      const u = o && k.out * project(k.wall, o).o;
      if (u !== null && u > lo + 0.01 && u < hi - 0.01) us.splice(1, 0, u);
    }
    const ps = us.map(stop);
    if (ps.some((x) => !x)) return null;
    return us.slice(1).map((u, n) => ({ u0: us[n]!, p0: ps[n]!, u1: u, p1: ps[n + 1]! }));
  };
  const around = (k: Ray, of: readonly Ray[]) => {
    const list = of.filter((r) => r !== k).sort((a, b) => turn(k.angle, a.angle) - turn(k.angle, b.angle));
    return { next: list[0]!, prev: list.at(-1)! };
  };

  // 3) 짝이 아닌 주인공의 구조는 짝의 구조면에서 멈춘다
  for (const k of main) {
    if (pair.includes(k)) continue;
    const { prev, next } = around(k, pair);
    const c = butt(k, ...k.core, prev, prev.core[1], next, next.core[0]);
    if (!c) return null;
    k.cut.push(...c);
    const face = prev.strips.find((x) => Math.abs(x.o1 - prev.core[1]) < EPS);
    for (const x of inside(k, ...k.core)) if (!x.gap && face && !face.gap && face.material === x.material && face.finish === x.finish && face.part === x.part) for (const s of clip(c, x.o0, x.o1)) addSeam(s.p0, s.p1, x.material, false);
  }

  // 4) 마감: 이웃한 주인공 사이의 쐐기마다
  const keep: Solved['keep'] = new Map();
  const ring = [...main].sort((a, b) => turn(0, a.angle) - turn(0, b.angle));
  ring.forEach((a, n) => {
    const b = ring[(n + 1) % ring.length]!;
    const sameWall = a !== b && a.wall === b.wall;
    if (sameWall && pair.includes(a)) {
      const k = keep.get(a.wall.id) ?? { core: true, left: false, right: false, span: a.out > 0 ? a.core : ([-a.core[1], -a.core[0]] as const) };
      keep.set(a.wall.id, { ...k, ...(a.out > 0 ? { left: true } : { right: true }) });
      return;
    }
    const la = a.strips.filter((x) => x.o0 > a.core[1] - EPS);
    const lb = b.strips.filter((x) => x.o1 < b.core[0] + EPS).reverse();
    if (a === b) {
      const d = a.angle + Math.PI / 2;
      for (const x of [...la, ...lb]) a.cut.push({ u0: x.o0, p0: onLine(a, x.o0, d), u1: x.o1, p1: onLine(a, x.o1, d) });
      return;
    }
    if (!la.length && !lb.length) return;
    const r = joined(a, la, b, lb, a.core[1], b.core[0], turn(a.angle, b.angle));
    if (!r) return;
    a.cut.push(...r[0]);
    b.cut.push(...r[1]);
  });
  if (i && j && i.wall === j.wall && !keep.has(i.wall.id)) keep.set(i.wall.id, { core: true, left: false, right: false, span: i.out > 0 ? i.core : [-i.core[1], -i.core[0]] });

  // 5) 나머지는 주인공의 바깥면에서 멈춘다
  for (const k of rays) {
    if (main.includes(k)) continue;
    const { prev, next } = around(k, main);
    const c = butt(k, k.min, k.max, prev, prev.max, next, next.min);
    if (!c) return null;
    k.cut.push(...c);
  }
  const cuts: Solved['cuts'] = new Map();
  for (const r of rays) {
    r.cut.sort((a, b) => a.u0 - b.u0);
    // 말이 안 되게 멀리 뻗는 모서리(아주 뾰족한 각)는 접합하지 않는다
    const reach = 12 * Math.max(...rays.map((x) => x.max - x.min));
    if (r.cut.some((c) => dist(c.p0, p) > reach || dist(c.p1, p) > reach)) return null;
    cuts.set(`${r.wall.id}:${r.out}`, r.cut);
  }
  return { cuts, keep, seams };
}

/** 한 점에 모인 조각들을 원래의 한 벽으로 묶는다. 벽이 둘이 안 되면 null */
function assemble(members: readonly Member[]): { readonly whole: Member[]; readonly of: Map<Member, readonly Member[]> } | null {
  const of = new Map<Member, readonly Member[]>();
  const left = new Set(members);
  for (const m of [...members].sort((a, b) => Number(!a.wall.core) - Number(!b.wall.core))) {
    if (!left.delete(m)) continue;
    const near = [...left].filter((x) => m.wall.mates.some((y) => y.wall === x.wall));
    for (const x of near) left.delete(x);
    // 끝나는 자리가 다른 조각(한쪽만 늘인 것)은 묶지 않고, 이 자리에서는 자르지도 않는다
    const own = [m, ...near.filter((x) => x.place === m.place)];
    of.set(own.length > 1 ? { ...m, wall: composite(m.wall, own) } : m, own);
  }
  return of.size < 2 ? null : { whole: members.flatMap((m) => [...of].filter(([, own]) => own[0] === m).map(([w]) => w)), of };
}
/** 조각들을 base의 선에서 잰 한 벽으로 */
const shiftIn = (base: Wall, w: Wall) => base.mates.find((m) => m.wall === w)?.shift ?? 0;
function composite(base: Wall, own: readonly Member[]): Wall {
  const strips: Strip[] = [];
  for (const s of own.flatMap(({ wall }) => wall.strips.map((s) => ({ ...s, o0: s.o0 + shiftIn(base, wall), o1: s.o1 + shiftIn(base, wall) }))).sort((a, b) => a.o0 - b.o0)) {
    const end = strips.at(-1)?.o1 ?? s.o0;
    if (s.o1 < end + EPS) continue;
    if (s.o0 > end + EPS) strips.push({ o0: end, o1: s.o0, part: 'none', material: null, gap: true }); // 빠진 조각의 자리
    strips.push({ ...s, o0: end > s.o0 || s.o0 - end < EPS ? end : s.o0 });
  }
  const solid = strips.filter((s) => s.part === 'structure');
  return { ...base, strips, inward: strips, min: strips[0]!.o0, max: strips.at(-1)!.o1, core: solid.length ? [solid[0]!.o0, solid.at(-1)!.o1] : null };
}
/** 묶어서 풀고, 답을 조각마다 */
function solvePieces(p: Point2, members: readonly Member[]): { readonly solved: Solved; readonly members: readonly Member[] } | null {
  const g = assemble(members);
  const s = g && solveNode(p, g.whole);
  if (!g || !s) return null;
  for (const own of g.of.values()) {
    for (const m of own.slice(1)) {
      const by = shiftIn(own[0]!.wall, m.wall);
      for (const out of [1, -1]) {
        const c = s.cuts.get(`${own[0]!.wall.id}:${out}`);
        if (c) s.cuts.set(`${m.wall.id}:${out}`, c.map((x) => ({ ...x, u0: x.u0 - out * by, u1: x.u1 - out * by })));
      }
      const k = s.keep.get(own[0]!.wall.id);
      if (k) s.keep.set(m.wall.id, { ...k, span: [k.span[0] - by, k.span[1] - by] });
    }
  }
  return { solved: s, members: [...g.of.values()].flat() };
}

/** 짝: 지나가는 벽(구조가 두꺼운 것 먼저), 없으면 가장 곧게 이어지는 둘 */
function pickPair(rays: readonly Ray[]): Ray[] {
  const width = (r: Ray) => r.core[1] - r.core[0];
  const through = rays.filter((r) => r.through).sort((a, b) => width(b) - width(a) || (a.wall.id < b.wall.id ? -1 : 1));
  if (through.length) return through.filter((r) => r.wall === through[0]!.wall);
  if (rays.length < 2) return [...rays];
  let best: Ray[] = [];
  let score = Infinity;
  for (const a of rays) {
    for (const b of rays) {
      if (a.wall.id >= b.wall.id) continue;
      const s = Math.round(Math.cos(a.angle - b.angle) * 1e4) - (width(a) + width(b)) * 1e-3;
      if (s < score - 1e-9) [best, score] = [[a, b], s];
    }
  }
  return best;
}

interface Step {
  readonly a0: number;
  readonly a1: number;
  readonly b0: number;
  readonly b1: number;
  /** 재료와 색이 같은 것끼리 만나는 층 */
  readonly solid?: Strip;
}
/** 층 짝짓기: 구조 쪽과 바깥쪽에서부터 같은 층끼리, 남는 것은 한 덩어리로 비례해서 */
function match(la: readonly Strip[], lb: readonly Strip[]): Step[] {
  const same = (x: Strip, y: Strip) => x.part === y.part && x.material === y.material && x.gap === y.gap;
  const n = Math.min(la.length, lb.length);
  let k = 0;
  while (k < n && same(la[k]!, lb[k]!)) k++;
  let m = 0;
  while (m < n - k && same(la[la.length - 1 - m]!, lb[lb.length - 1 - m]!)) m++;
  const t = (l: readonly Strip[]) => l.reduce((s, x) => s + x.o1 - x.o0, 0);
  const out: Step[] = [];
  let [a, b] = [0, 0];
  const push = (da: number, db: number, x?: Strip, y?: Strip) => {
    const solid = x && x.finish === y?.finish ? x : undefined; // 색이 다르면 사이의 선을 남긴다
    if (da > EPS || db > EPS) out.push({ a0: a, a1: a + da, b0: b, b1: b + db, ...(solid && !solid.gap ? { solid } : {}) });
    a += da;
    b += db;
  };
  for (let i = 0; i < k; i++) push(t([la[i]!]), t([lb[i]!]), la[i], lb[i]);
  push(t(la.slice(k, la.length - m)), t(lb.slice(k, lb.length - m)));
  for (let i = m; i > 0; i--) push(t([la[la.length - i]!]), t([lb[lb.length - i]!]), la[la.length - i], lb[lb.length - i]);
  return out;
}

/** 꺾은선에서 [lo, hi] 구간 */
function clip(cuts: readonly Cut[], lo: number, hi: number): Cut[] {
  return cuts.flatMap((c) => {
    const [u0, u1] = [Math.max(lo, c.u0), Math.min(hi, c.u1)];
    if (u1 - u0 < EPS) return [];
    const pt = (u: number): Point2 => {
      const k = (u - c.u0) / (c.u1 - c.u0);
      return k <= 0 ? c.p0 : k >= 1 ? c.p1 : [c.p0[0] + (c.p1[0] - c.p0[0]) * k, c.p0[1] + (c.p1[1] - c.p0[1]) * k];
    };
    return [{ u0, p0: pt(u0), u1, p1: pt(u1) }];
  });
}

// ───────── 벽 하나의 형상 ─────────
export interface WallSolid {
  readonly part: PartRole;
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly profile: Profile;
  /** 벽 아래면에서 */
  readonly z0: number;
  readonly z1: number;
  /** 경사 바닥과 맞물려 기운 아랫면·윗면 (같은 기준 높이에서) */
  readonly lo?: SlopePlane;
  readonly hi?: SlopePlane;
}
export interface WallShape {
  readonly solids: readonly WallSolid[];
  /** 벽 아래면에서의 높이 구간마다 */
  readonly seams: readonly (Seam & { readonly z0: number; readonly z1: number; readonly caps: boolean })[];
}
interface Node {
  readonly p: Point2;
  readonly members: readonly Member[];
  readonly solved: Map<string, ReturnType<typeof solvePieces>>;
}

/** 방의 경계 한 변이 놓인 벽의 면 */
export interface WallFace {
  readonly id: GlobalId;
  /** 그 자리에서 벽 전체의 중심선까지 (변에서 벽 속으로, mm) */
  readonly center: number;
  /** 구조의 중심선까지. 구조가 없으면 null */
  readonly core: number | null;
  /** 반대쪽 면까지 */
  readonly far: number;
  /** 구조보다 바깥(반대쪽)에 있는 층들의 재료 */
  readonly beyond: readonly (GlobalId | null)[];
  /** 방에서 보이는 층의 재료와 마감색 */
  readonly finish: string;
  /** 휜 벽: 이 면의 반지름과, 방이 중심 쪽이면 1 (바깥쪽이면 -1) */
  readonly arc?: { readonly radius: number; readonly side: 1 | -1 };
}

/** 문서 하나의 벽 접합 전체. 문서는 바뀌지 않는 값이라 한 번만 푼다 */
export class WallJoins {
  private static readonly cache = new WeakMap<ModelDoc, WallJoins>();
  static of(q: ModelQuery, registry: ParameterRegistry): WallJoins {
    let j = this.cache.get(q.doc);
    if (!j) this.cache.set(q.doc, (j = new WallJoins(q, registry)));
    return j;
  }
  private readonly infos: ReadonlyMap<GlobalId, Wall>;
  private readonly nodesOf = new Map<GlobalId, Node[]>();
  private readonly shapes = new Map<GlobalId, WallShape | null>();

  private constructor(q: ModelQuery, registry: ParameterRegistry) {
    this.infos = allWalls(q, registry);
    const all: Contact[] = [];
    for (const r of q.all('relation')) {
      if (r.relType !== 'joins') continue;
      const [a, b] = [this.info(r.relating), this.info(r.related)];
      if (a && b) all.push(...contacts(a, b));
    }
    for (const n of cluster(all)) for (const w of new Set(n.members.map((m) => m.wall.id))) this.nodesOf.set(w, [...(this.nodesOf.get(w) ?? []), n]);
  }

  private info(id: GlobalId): Wall | null {
    return this.infos.get(id) ?? null;
  }

  /** 한 벽을 이루는 다른 조각들 (익스플로드한 벽)과 그 선의 자리 */
  mates(id: GlobalId): { readonly id: GlobalId; readonly shift: number }[] {
    return this.infos.get(id)?.mates.map((m) => ({ id: m.wall.id, shift: m.shift })) ?? [];
  }

  /** 높이 z에 있는 벽들의 id */
  private crossing(z: number): Wall[] {
    return [...this.infos.values()].filter((w) => w.z0 < z && w.z1 > z);
  }
  /** 조각까지 합친 층들 (이 벽의 선에서 왼쪽으로) */
  private layersOf(w: Wall): Strip[] {
    return [...w.strips, ...w.mates.flatMap((m) => m.wall.strips.map((s) => ({ ...s, o0: s.o0 + m.shift, o1: s.o1 + m.shift })))].filter((s) => !s.gap).sort((a, b) => a.o0 - b.o0);
  }

  /** 높이 z에서, 점 p를 지나고 n(벽 속을 향한 단위 벡터)에 수직인 변이 놓인 벽. 벽의 옆면(마구리)이면 null */
  faceAt(p: Point2, n: Point2, z: number): WallFace | null {
    let best: { d: number; w: Wall; o: number; dir: 1 | -1 } | null = null;
    for (const w of this.crossing(z)) {
      const [h0, h1] = hull(w);
      const { s, o } = project(w, p);
      const loose = w.curve.arc ? 5 : 1; // 호를 나눈 현의 가운데는 면에서 조금 떨어져 있다
      const t = tangent(w, s);
      const across = -Math.sin(t) * n[0] + Math.cos(t) * n[1];
      if (Math.abs(across) < 0.995 || o < h0 - loose || o > h1 + loose) continue;
      const over = Math.max(0, -s, s - w.L);
      if (over > h1 - h0 + 1) continue;
      const dir = across > 0 ? 1 : -1;
      const d = over + Math.abs(o - (dir > 0 ? h0 : h1));
      if (!best || d < best.d - 0.01) best = { d, w, o, dir };
    }
    if (!best) return null;
    const { w, dir } = best;
    const [h0, h1] = hull(w);
    const face = dir > 0 ? h0 : h1;
    const o = w.curve.arc && Math.abs(best.o - face) < 5 ? face : best.o;
    const all = this.layersOf(w);
    const solid = all.filter((s) => s.part === 'structure');
    const core = solid.length ? ([solid[0]!.o0, solid.at(-1)!.o1] as const) : null;
    const near = dir > 0 ? all[0] : all.at(-1);
    const to = (x: number) => Math.max(0, dir * (x - o));
    const c = w.curve;
    return {
      ...(c.arc ? { arc: { radius: c.R - c.sgn * o, side: (-c.sgn * dir) as 1 | -1 } } : {}),
      id: w.id, center: to((h0 + h1) / 2), core: core && to((core[0] + core[1]) / 2), far: to(dir > 0 ? h1 : h0),
      beyond: core ? all.filter((s) => (dir > 0 ? s.o0 >= core[1] - 0.01 : s.o1 <= core[0] + 0.01)).map((s) => s.material) : [],
      finish: near ? `${near.material ?? ''}|${near.finish ?? ''}` : '',
    };
  }

  /** 곧은 벽의 두 면 (높이 z): 선의 양 끝과 방에서 보이는 마감 */
  facesAlong(z: number): { readonly id: GlobalId; readonly seg: readonly [Point2, Point2]; readonly finish: string }[] {
    return this.crossing(z).flatMap((w) => {
      if (w.curve.arc) return [];
      const all = this.layersOf(w);
      const [h0, h1] = hull(w);
      return ([[h0, all[0]], [h1, all.at(-1)]] as const).map(([o, l]) => ({ id: w.id, seg: [at(w, 0, o), at(w, w.L, o)] as const, finish: l ? `${l.material ?? ''}|${l.finish ?? ''}` : '' }));
    });
  }

  /** 점이 벽에 닿아 있으면 그 자리를 벽에서 잰 값으로. u = 선이 벽으로 들어가는 방향. 벽을 가로지르는 선은 벽의 중심까지 늘린다 (두께가 바뀌어도 닿아 있게) */
  hold(p: Point2, u: Point2, z: number, near = 5): { readonly wall: GlobalId; readonly from: 'a' | 'b'; readonly along: number; readonly across: number } | null {
    let best: { score: number; wall: Wall; s: number; o: number } | null = null;
    for (const w of this.crossing(z)) {
      const [h0, h1] = hull(w);
      let { s, o } = project(w, p);
      if (o < h0 - near || o > h1 + near || s < -near || s > w.L + near) continue;
      const t = tangent(w, s);
      const across = -Math.sin(t) * u[0] + Math.cos(t) * u[1];
      if (Math.abs(across) > 0.3) {
        const k = ((h0 + h1) / 2 - o) / across;
        ({ s, o } = project(w, [p[0] + u[0] * k, p[1] + u[1] * k]));
      }
      const score = Math.abs(across);
      if (!best || score > best.score + 1e-6) best = { score, wall: w, s, o };
    }
    if (!best) return null;
    const { wall: w, s, o } = best;
    const [h0, h1] = hull(w);
    const from = s <= w.L / 2 ? 'a' : 'b';
    return { wall: w.id, from, along: Math.round((from === 'a' ? s : w.L - s) * 100) / 100, across: Math.round(((o - h0) / (h1 - h0)) * 1e4) / 1e4 };
  }
  /** hold로 잰 자리의 지금 좌표. 벽이 없으면 null */
  held(e: { readonly wall: GlobalId; readonly from: 'a' | 'b'; readonly along: number; readonly across: number }): Point2 | null {
    const w = this.info(e.wall);
    if (!w) return null;
    const [h0, h1] = hull(w);
    return at(w, e.from === 'a' ? e.along : w.L - e.along, h0 + e.across * (h1 - h0));
  }
  /** 벽의 윗면 높이 */
  topOf(id: GlobalId): number | null {
    return this.info(id)?.z1 ?? null;
  }

  /** 접합까지 푼 레이어 솔리드들. 벽을 만들 수 없으면 null */
  shape(id: GlobalId): WallShape | null {
    let s = this.shapes.get(id);
    if (s === undefined) {
      const w = this.info(id);
      this.shapes.set(id, (s = w && this.build(w)));
    }
    return s;
  }

  /** 두 벽이 만나는 자리 (IFC 연결 종류) */
  places(a: GlobalId, b: GlobalId): readonly [JoinPlace, JoinPlace] | null {
    const [x, y] = [this.info(a), this.info(b)];
    const c = x && y && contacts(x, y)[0];
    return c ? [c.m[0].wall === x ? c.m[0].place : c.m[1].place, c.m[0].wall === x ? c.m[1].place : c.m[0].place] : null;
  }

  private build(w: Wall): WallShape {
    const nodes = this.nodesOf.get(w.id) ?? [];
    // 만나는 벽들의 위·아래에서 높이를 나눈다
    const zs = [w.z0, w.z1, ...nodes.flatMap((n) => n.members.flatMap((m) => [m.wall.z0, m.wall.z1]))].filter((z) => z >= w.z0 && z <= w.z1).sort((a, b) => a - b);
    const cap = capOf(w);
    // 윗면 마감의 켜마다도 나눈다
    if (cap?.top) for (const t of cap.depth) zs.push(w.z1 - t);
    zs.sort((a, b) => a - b);
    const cutsAt = zs.filter((z, i) => !i || z - zs[i - 1]! > 0.01);
    if (w.z1 - cutsAt.at(-1)! > EPS) cutsAt[cutsAt.length - 1] = w.z1;
    const slabs = cutsAt.slice(1).map((z1, i) => ({ z0: cutsAt[i]!, z1 }));
    const open = new Map<string, WallSolid>();
    const solids: WallSolid[] = [];
    const seams: (Seam & { z0: number; z1: number; caps: boolean })[] = [];
    for (const { z0, z1 } of slabs) {
      const mid = (z0 + z1) / 2;
      const active = nodes.flatMap((n) => {
        const members = n.members.filter((m) => m.wall.z0 < mid && m.wall.z1 > mid);
        if (new Set(members.map((m) => m.wall.id)).size < 2) return [];
        const key = members.map((m) => `${m.wall.id}${m.place}`).join();
        let s = n.solved.get(key);
        if (s === undefined) n.solved.set(key, (s = solvePieces(n.p, members)));
        const even = (k: 'z0' | 'z1') => members.every((m) => Math.abs(m.wall[k] - members[0]!.wall[k]) < 0.01);
        return s ? [{ solved: s.solved, me: s.members, caps: even('z0') && even('z1') }] : [];
      });
      const band = cap?.top ? cap.depth.filter((t) => t > 0 && w.z1 - mid > t).length : (cap?.ring.length ?? 0);
      const pieces = (cap && capPieces(w, cap, active, band)) ?? layerPieces(w, active) ?? layerPieces(w, [])!;
      const next = new Map<string, WallSolid>();
      pieces.forEach(({ strip, profile }) => {
        const key = `${w.strips.indexOf(strip)}:${JSON.stringify(profile)}`;
        const below = open.get(key);
        const s: WallSolid = { part: strip.part, material: strip.material, ...(strip.finish ? { finish: strip.finish } : {}), profile, z0: below ? below.z0 : z0 - w.z0, z1: z1 - w.z0 };
        if (below) solids.splice(solids.indexOf(below), 1, s);
        else solids.push(s);
        next.set(key, s);
      });
      open.clear();
      for (const [k, v] of next) open.set(k, v);
      // 윗면 마감 속에서는 재료가 바뀌므로 접합의 선을 쓰지 않는다
      if (!cap || band === cap.ring.length) for (const a of active) for (const s of a.solved.seams) seams.push({ ...s, z0: z0 - w.z0, z1: z1 - w.z0, caps: a.caps });
    }
    return { solids, seams };
  }
}

/** 이어진 만남들을 한 점으로 */
function cluster(all: readonly Contact[]): Node[] {
  const groups: { p: Point2; members: Member[] }[] = [];
  const same = (a: Member, b: Member) => a.wall === b.wall && a.place === b.place && Math.abs(a.s - b.s) <= TOUCH;
  for (const c of all) {
    const hit = groups.filter((g) => c.m.some((m) => g.members.some((x) => same(x, m))));
    const g = hit[0] ?? { p: c.p, members: [] };
    if (!hit.length) groups.push(g);
    for (const o of hit.slice(1)) {
      for (const m of o.members) if (!g.members.some((x) => same(x, m))) g.members.push(m);
      groups.splice(groups.indexOf(o), 1);
    }
    for (const m of c.m) if (!g.members.some((x) => same(x, m))) g.members.push(m);
  }
  // 어느 벽에서 봐도 같은 차례로 (같은 답이 나오게)
  const key = (m: Member) => `${m.wall.id}${m.place}${m.s.toFixed(3)}`;
  return groups.map((g) => ({ p: g.p, members: g.members.sort((a, b) => (key(a) < key(b) ? -1 : 1)), solved: new Map() }));
}

interface Active {
  readonly solved: Solved;
  readonly me: readonly Member[];
}

/** 레이어마다의 평면 도형 조각들. 도형이 깨지면 null */
function layerPieces(w: Wall, nodes: readonly Active[]): { strip: Strip; profile: Profile }[] | null {
  const out: { strip: Strip; profile: Profile }[] = [];
  for (const strip of w.inward) {
    if (strip.gap) continue;
    const list = stripPieces(w, strip, nodes);
    if (!list) return null;
    for (const profile of list) out.push({ strip, profile });
  }
  return out;
}

/** 띠 하나의 평면 도형들. inA·inB = 끝에서 안으로 물러난 거리. 도형이 깨지면 null */
function stripPieces(w: Wall, x: Strip, nodes: readonly Active[], inA = 0, inB = 0): Profile[] | null {
  const cutOf = (n: Active | undefined, out: 1 | -1) => n?.solved.cuts.get(`${w.id}:${out}`);
  const atEnd = (place: JoinPlace) => nodes.find((n) => n.me.some((m) => m.wall === w && m.place === place));
  const mids = nodes.flatMap((n) => n.me.filter((m) => m.wall === w && m.place === 'mid').map((m) => ({ n, s: m.s }))).sort((a, b) => a.s - b.s);
  /** 자르는 점들을 o가 작은 것부터 */
  const pts = (cuts: readonly Cut[] | undefined, out: 1 | -1, x: Strip, s: number): Point2[] => {
    const c = cuts && clip(cuts, out > 0 ? x.o0 : -x.o1, out > 0 ? x.o1 : -x.o0);
    if (!c?.length) return [at(w, s, x.o0), at(w, s, x.o1)];
    const list = [c[0]!.p0, ...c.flatMap((k, i) => (i && dist(k.p0, c[i - 1]!.p1) > 1e-3 ? [k.p0, k.p1] : [k.p1]))];
    return out > 0 ? list : list.reverse();
  };
  const out: Profile[] = [];
  let from = pts(cutOf(atEnd('a'), 1), 1, x, inA);
  const close = (to: Point2[]): boolean => {
    const profile = piece(w, from, to);
    if (profile === undefined) return false;
    if (profile) out.push(profile);
    return true;
  };
  for (const { n, s } of mids) {
    const k = n.solved.keep.get(w.id);
    if (k && (x.o0 > k.span[1] - EPS ? k.left : x.o1 < k.span[0] + EPS ? k.right : k.core)) continue;
    if (!close(pts(cutOf(n, -1), -1, x, s))) return null;
    from = pts(cutOf(n, 1), 1, x, s);
  }
  return close(pts(cutOf(atEnd('b'), -1), -1, x, w.L - inB)) ? out : null;
}

// ───────── 끝과 윗면의 마감 (결정사항 2026-12-29) ─────────
// 접합을 끈 끝과 [윗면 마감]을 켠 윗면은 긴 면의 마감이 켜 그대로 감아 돈다. 벽의 길이와 높이는 마감까지이고 속이 그만큼 물러난다.
interface CapLayer {
  readonly strip: Strip;
  /** 이 띠를 가진 벽 (익스플로드한 조각이면 다른 벽일 수 있다). 빠진 조각의 자리면 null */
  readonly owner: Wall | null;
  /** 감아 도는 켜의 번호(면에서부터 0). 속 = core, 감지 않는 반대쪽 마감 = other */
  readonly at: number | 'core' | 'other';
}
interface Cap {
  readonly a: boolean;
  readonly b: boolean;
  readonly top: boolean;
  /** 바깥 → 안 */
  readonly layers: readonly CapLayer[];
  /** 감아 도는 켜들 (면 → 속) */
  readonly ring: readonly CapLayer[];
  /** 켜마다 면에서의 깊이. 하나 더 있는 끝 값은 전체 두께 */
  readonly depth: readonly number[];
  /** both: 양쪽이 같은 마감이라 함께 감음, outer: 바깥 마감이 끝을 다 덮음, inner: 바깥에 마감이 없어 안쪽 마감만 제 옆을 막음 */
  readonly mode: 'both' | 'outer' | 'inner';
}

function capOf(w: Wall): Cap | null {
  const [a, b, top] = [!w.free.a, !w.free.b, w.capTop];
  if (!a && !b && !top) return null;
  // 익스플로드한 조각은 끝과 높이가 같은 것끼리 한 벽으로 본다
  const mates = w.mates.filter(({ wall: v }) => !v.free.a === a && !v.free.b === b && v.capTop === top && Math.abs(v.z1 - w.z1) < 0.01 && dist(at(v, 0, -w.mates.find((m) => m.wall === v)!.shift), at(w, 0)) < TOUCH && Math.abs(v.L - w.L) < TOUCH);
  const list = [{ wall: w, shift: 0 }, ...mates].flatMap(({ wall, shift }) => wall.strips.map((strip) => ({ strip, owner: wall as Wall | null, o0: strip.o0 + shift, o1: strip.o1 + shift }))).sort((x, y) => x.o0 - y.o0);
  for (let i = 1; i < list.length; i++) {
    const [p, r] = [list[i - 1]!.o1, list[i]!.o0];
    if (r < p - 0.01) return null; // 겹친 조각
    if (r > p + 0.01) list.splice(i++, 0, { strip: { o0: p, o1: r, part: 'none', material: null, gap: true }, owner: null, o0: p, o1: r });
  }
  if (w.side > 0) list.reverse();
  // 속: 구조. 구조가 없으면 가장 두꺼운 층
  const size = (x: { strip: Strip }) => x.strip.o1 - x.strip.o0;
  const solid = list.flatMap((x, i) => (x.strip.part === 'structure' ? [i] : []));
  const thick = list.reduce((m, x, i) => (!x.strip.gap && (m < 0 || size(x) > size(list[m]!) + 0.01) ? i : m), -1);
  const [c0, c1] = solid.length ? [solid[0]!, solid.at(-1)!] : [thick, thick];
  if (c0 < 0) return null;
  const [n, m] = [c0, list.length - 1 - c1];
  const same = (x: Strip, y: Strip) => x.part === y.part && x.material === y.material && x.finish === y.finish && x.gap === y.gap && Math.abs(x.o1 - x.o0 - y.o1 + y.o0) < 0.01;
  const mode = !n ? 'inner' : n === m && list.slice(0, n).every((x, i) => same(x.strip, list[list.length - 1 - i]!.strip)) ? 'both' : 'outer';
  const layers = list.map(({ strip, owner }, i): CapLayer => {
    const back = list.length - 1 - i;
    return { strip, owner, at: i >= c0 && i <= c1 ? 'core' : i < c0 ? i : mode === 'outer' ? 'other' : back };
  });
  const ring = mode === 'inner' ? layers.slice(c1 + 1).reverse() : layers.slice(0, n);
  if (!ring.length) return null;
  const depth = ring.reduce<number[]>((d, x) => [...d, d.at(-1)! + size(x)], [0]);
  const t = depth.at(-1)!;
  if (t * (Number(a) + Number(b)) > w.L - TOUCH || (top && t > w.z1 - w.z0 - TOUCH)) return null; // 마감만으로 꽉 차는 짧은 벽
  return { a, b, top, layers, ring, depth, mode };
}

/**
 * 끝과 윗면을 감은 벽의 한 높이. band = 위에서 몇째 켜 속인가: band째 켜가 그 안쪽을 모두 채운다. 켜의 수와 같으면 윗면 마감 밑.
 * 도형이 깨지면 null
 */
function capPieces(w: Wall, cap: Cap, nodes: readonly Active[], band: number): { strip: Strip; profile: Profile }[] | null {
  const { ring, depth, mode, layers } = cap;
  const n = ring.length;
  const found = new Map<CapLayer, Profile[]>();
  const put = (to: CapLayer, x: CapLayer, by: number): boolean => {
    if (to.owner !== w || to.strip.gap) return true;
    const list = stripPieces(x.owner ?? w, x.strip, nodes, cap.a ? by : 0, cap.b ? by : 0);
    if (list) found.set(to, [...(found.get(to) ?? []), ...list]);
    return !!list;
  };
  for (const x of layers) {
    let ok: boolean;
    if (x.at === 'core') ok = mode === 'inner' ? put(x, x, 0) : put(band < n ? ring[band]! : x, x, depth[band]!);
    else if (x.at === 'other') ok = band ? put(x, x, depth[1]!) : put(ring[0]!, x, 0);
    else if (x.at > band) ok = put(ring[band]!, x, depth[band]!);
    else if (x.at === band) ok = put(ring[band]!, x, depth[band]!);
    // 반대쪽의 같은 켜가 다른 조각이면 모서리는 감아 도는 쪽이 갖는다
    else ok = x === ring[x.at] || x.owner === ring[x.at]!.owner ? put(ring[x.at]!, x, depth[x.at]!) : put(x, x, depth[x.at + 1]!);
    if (!ok) return null;
  }
  // 끝을 막는 자리: 켜마다 두께 방향으로
  const shift = (x: CapLayer) => w.mates.find((m) => m.wall === x.owner)?.shift ?? 0;
  const span = (list: readonly CapLayer[]) => [Math.min(...list.map((x) => x.strip.o0 + shift(x))), Math.max(...list.map((x) => x.strip.o1 + shift(x)))] as const;
  for (let k = 0; k < Math.min(band, n); k++) {
    const to = ring[k]!;
    if (to.owner !== w || to.strip.gap) continue;
    const [o0, o1] = span(layers.filter((x) => (x.at === 'core' ? mode !== 'inner' : x.at === 'other' ? k === 0 : x.at >= k)));
    for (const [on, s0, s1] of [[cap.a, depth[k]!, depth[k + 1]!], [cap.b, w.L - depth[k + 1]!, w.L - depth[k]!]] as const) {
      const p = on ? piece(w, [at(w, s0, o0), at(w, s0, o1)], [at(w, s1, o0), at(w, s1, o1)]) : null;
      if (p) found.set(to, [...(found.get(to) ?? []), p]);
    }
  }
  return [...found].flatMap(([x, list]) => (list.length < 2 ? list : unite(list.map(regionOf)).map(profileOf)).map((profile) => ({ strip: x.strip, profile })));
}

/** 두 끝 사이의 도형. null = 남는 것이 없음, undefined = 깨짐 */
function piece(w: Wall, a: readonly Point2[], b: readonly Point2[]): Profile | null | undefined {
  const run = (p: Point2, r: Point2) => project(w, r).s - project(w, p).s;
  const [d0, d1] = [run(a[0]!, b[0]!), run(a.at(-1)!, b.at(-1)!)];
  if (d0 < 0.05 && d1 < 0.05) return null;
  if (d0 < -0.05 || d1 < -0.05) return undefined;
  const c = w.curve;
  const bulge = (d: number) => (c.arc ? c.sgn * Math.tan(d / c.R / 4) : 0);
  const raw: LoopVertex[] = [
    [a[0]![0], a[0]![1], bulge(d0)],
    ...b.map((p, i): LoopVertex => (i === b.length - 1 ? [p[0], p[1], -bulge(d1)] : [p[0], p[1]])),
    ...a.slice(1).reverse().map((p): LoopVertex => [p[0], p[1]]),
  ];
  const loop = raw.filter((p, i) => dist([p[0], p[1]], [raw[(i + 1) % raw.length]![0], raw[(i + 1) % raw.length]![1]]) > 1e-3);
  if (loop.length < 3 || !isSimpleLoop(loop)) return undefined;
  const area = loopArea(loop);
  if (Math.abs(area) < 1) return null;
  return loopToProfile(area < 0 ? reverseLoop(loop) : loop);
}

// ───────── 관계 맞추기 ─────────
/** 명령이 건드린 벽들의 접합 관계를 실제로 만나는 벽에 맞춘다. 명령 실행기가 명령마다 부른다 */
export function syncWallJoins(tx: Transaction, registry: ParameterRegistry, newId: IdSource): void {
  const patches = tx.patches();
  if (!patches.length) return;
  const q = tx.query();
  const touched = new Set<GlobalId>();
  for (const p of patches) {
    const e = p.after ?? p.before!;
    if (e.kind === 'element' && p.after) touched.add(e.id);
    else if (e.kind === 'relation' && (e.relType === 'contains' || e.relType === 'definesByType')) touched.add(e.related);
    else if (e.kind === 'relation' && e.relType === 'joins' && !p.after) touched.add(e.relating).add(e.related); // 지운 벽의 상대
    else if (e.kind === 'type') for (const el of q.instancesOf(e.id)) touched.add(el.id);
    else if (e.kind === 'level') {
      for (const el of q.elementsOn(e.id)) touched.add(el.id);
      for (const el of q.all('element')) if (el.params.topLevel === e.id) touched.add(el.id);
    }
  }
  const mine = [...touched].filter((id) => isWall(q.get(id, 'element')));
  if (!mine.length) return;
  for (const c of joinChanges(q, registry, mine)) {
    if ('remove' in c) tx.remove(c.remove);
    else tx.add(relation('joins', c.add[0], c.add[1], newId));
  }
}

function joinChanges(q: ModelQuery, registry: ParameterRegistry, mine: readonly GlobalId[]): ({ remove: GlobalId } | { add: [GlobalId, GlobalId] })[] {
  const walls = allWalls(q, registry);
  if ([...walls.values()].some((w) => w.piece)) {
    // 조각이 빠지거나 끼면 같은 벽의 다른 조각들이 만나는 범위도 달라진다: 지금 맞붙은 조각과, 같은 상대를 물던 벽까지 다시 본다
    const more = new Set(mine);
    for (const id of mine) {
      for (const m of walls.get(id)?.mates ?? []) more.add(m.wall.id);
      for (const p of [...q.relatedOf('joins', id), ...q.relatingOf('joins', id)]) if (walls.has(p)) for (const x of [...q.relatedOf('joins', p), ...q.relatingOf('joins', p)]) if (walls.has(x)) more.add(x);
    }
    mine = [...more];
  }
  const infos = [...walls.values()].map((w) => {
    const [o0, o1] = hull(w);
    const m = Math.max(o1, -o0) + TOUCH;
    const ps = [at(w, 0), at(w, w.L), ...(w.curve.arc ? Array.from({ length: 15 }, (_, i) => at(w, (w.L * (i + 1)) / 16)) : [])];
    const pad = m + (w.curve.arc ? w.L / 16 : 0);
    const [xs, ys] = [ps.map((p) => p[0]), ps.map((p) => p[1])];
    return { w, x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, y0: Math.min(...ys) - pad, y1: Math.max(...ys) + pad };
  });
  const byId = new Map(infos.map((i) => [i.w.id, i]));
  const key = (a: GlobalId, b: GlobalId) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const want = new Map<string, [GlobalId, GlobalId]>();
  for (const id of mine) {
    const a = byId.get(id);
    if (!a) continue;
    for (const b of infos) {
      if (b === a || a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0) continue;
      const k = key(id, b.w.id);
      if (!want.has(k) && contacts(a.w, b.w).length) want.set(k, id < b.w.id ? [id, b.w.id] : [b.w.id, id]);
    }
  }
  const set = new Set(mine);
  const out: ({ remove: GlobalId } | { add: [GlobalId, GlobalId] })[] = [];
  for (const r of q.all('relation')) {
    if (r.relType !== 'joins' || !(set.has(r.relating) || set.has(r.related)) || !isWall(q.get(r.relating, 'element'))) continue; // 바닥과의 관계는 syncFloorJoins가
    if (!want.delete(key(r.relating, r.related))) out.push({ remove: r.id });
  }
  return [...out, ...[...want.values()].map((add) => ({ add }))];
}

/** 관계가 없던 옛 문서의 벽들을 한꺼번에 잇는다 */
export function withWallJoins(doc: ModelDoc, registry: ParameterRegistry): ModelDoc {
  const q = new ModelQuery(doc);
  const added = joinChanges(q, registry, q.all('element').filter(isWall).map((e) => e.id)).flatMap((c) => ('add' in c ? [relation('joins', c.add[0], c.add[1])] : []));
  return added.length ? { ...doc, entities: { ...doc.entities, ...Object.fromEntries(added.map((r) => [r.id, r])) } } : doc;
}

// ───────── 옮길 때 붙은 벽이 따라오기 ─────────
export interface WallMove {
  /** 바뀐 벽 (옮긴 벽과 따라온 벽)의 새 위치선 */
  readonly lines: ReadonlyMap<GlobalId, WallLine>;
  /** 옮기려던 벽이 모두 양 끝의 벽에 붙잡혀 제자리 (길이 방향으로만 옮길 때) */
  readonly held: boolean;
}

/**
 * 벽들을 d만큼 옮길 때의 새 위치선 (결정사항 2026-12-25 (5)).
 * - 붙은 벽은 방향을 바꾸지 않고 제 선 위에서 길이만 바뀐다. 옮기는 벽의 끝도 상대 벽을 계속 문다: 두 선의 새 교점까지.
 * - 한 줄로 이어진 벽은 옆으로 옮기면 떨어지고, 길이 방향으로 옮기면 늘어난다.
 * - 익스플로드한 조각 가운데 일부만 옮기면 아무것도 따라오지 않는다.
 * - 짧아져 뒤집힐 만큼 옮기면 그 벽은 따라오지 않고 떨어진다.
 */
export function movedWalls(q: ModelQuery, registry: ParameterRegistry, ids: readonly GlobalId[], d: Point2): WallMove {
  const infos = allWalls(q, registry);
  const info = (id: GlobalId): Wall | null => infos.get(id) ?? null;
  const moving = new Set(ids);
  const shifted = new Map<GlobalId, Wall>();
  /** 새 끝: 제 선 위의 자리 (옮긴 벽은 옮긴 선 위) */
  const ends = new Map<GlobalId, { a?: number; b?: number }>();
  const set = (w: Wall, e: 'a' | 'b', s: number) => {
    const cur = ends.get(w.id) ?? {};
    if (cur[e] === undefined) ends.set(w.id, { ...cur, [e]: s });
  };
  const add = (p: Point2): Point2 => [p[0] + d[0], p[1] + d[1]];
  for (const id of moving) {
    const w = info(id);
    if (w) shifted.set(id, { ...w, curve: w.curve.arc ? { ...w.curve, c: add(w.curve.c) } : { p: add(w.curve.p), d: w.curve.d } });
  }
  for (const [id, now] of shifted) {
    const w = info(id)!;
    if (w.mates.some((m) => !moving.has(m.wall.id))) continue;
    const near = [...new Set([...q.relatedOf('joins', id), ...q.relatingOf('joins', id)])].filter((x) => !moving.has(x)).flatMap((x) => info(x) ?? []);
    const all = near.flatMap((n) => contacts(w, n).map((c) => ({ n, c, me: c.m.find((m) => m.wall === w)!, it: c.m.find((m) => m.wall === n)! })));
    for (const { n, c, me, it } of all) {
      if (me.place === 'mid' && it.place === 'mid') continue;
      // 이 끝에서 만나는 다른 벽과 한 줄로 이어진 벽은 레일: 끊지 않고 그 위로 미끄러진다
      const outward = (m: Member) => tangent(m.wall, m.s) + (m.place === 'b' ? Math.PI : 0);
      const rail = it.place === 'mid' || (me.place !== 'mid' && all.some((o) => o.n !== n && o.me.place === me.place && o.it.place !== 'mid' && Math.cos(outward(o.it) - outward(it)) < -0.9998));
      const along = Math.abs(Math.sin(tangent(w, me.s) - tangent(n, it.s)));
      if (along < 0.05) {
        // 한 줄: 옮긴 뒤에도 한 줄이면 끝이 따라간다
        const p = at(now, me.s);
        if (!rail && !n.curve.arc && Math.abs(project(n, p).o - project(n, at(w, me.s)).o) <= TOUCH) set(n, it.place, project(n, p).s);
        continue;
      }
      const x0 = nearest(crossings(w.curve, 0, n.curve, 0), c.p);
      const x1 = x0 && nearest(crossings(now.curve, 0, n.curve, 0), add(x0));
      if (!x0 || !x1) continue;
      const [n0, n1, w0, w1] = [project(n, x0).s, project(n, x1).s, project(w, x0).s, project(now, x1).s];
      if (it.place !== 'mid' && !rail) {
        const s = it.s + n1 - n0;
        // 다른 끝을 지나칠 만큼이면 따라가지 않고 떨어진다
        if ((it.place === 'a' ? n.L - s : s) < Math.max(TOUCH, w.max - w.min)) continue;
        set(n, it.place, s);
      } else if (n1 < -TOUCH || n1 > n.L + TOUCH) {
        // 상대 벽의 몸통을 벗어났다. 이어진 레일이면 옆 벽이 받아 준다
        if (it.place === 'mid') continue;
        if (!all.some((o) => o.n !== n && o.me.place === me.place && ((s) => s >= -TOUCH && s <= o.n.L + TOUCH)(project(o.n, x1).s))) continue;
      }
      if (me.place !== 'mid') set(w, me.place, me.s + w1 - w0);
    }
  }
  const lines = new Map<GlobalId, WallLine>();
  let still = shifted.size > 0;
  for (const id of new Set([...shifted.keys(), ...ends.keys()])) {
    const w = shifted.get(id) ?? info(id)!;
    const e = ends.get(id) ?? {};
    let [s0, s1] = [e.a ?? 0, e.b ?? w.L];
    if (s1 - s0 < TOUCH) [s0, s1] = [0, w.L]; // 두 상대 사이가 없어졌다: 그대로 옮긴다
    const line = roundLine({ a: at(w, s0), b: at(w, s1), ...(w.curve.arc ? { mid: at(w, (s0 + s1) / 2) } : {}) });
    const old = (q.get(id, 'element') as WallElement).recipe.line;
    if (dist(line.a, old.a) < 0.011 && dist(line.b, old.b) < 0.011) continue;
    if (shifted.has(id)) still = false;
    lines.set(id, line);
  }
  return { lines, held: still };
}
