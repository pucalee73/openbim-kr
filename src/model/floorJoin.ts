// 바닥과 벽이 만나는 부분 (결정사항 2026-12-26). 어느 바닥과 벽이 만나는지는 joins 관계(바닥 → 벽)로 저장하고, 모양은 여기서 푼다.
//
// - 슬라브(바닥의 구조)는 끊기지 않는다. 그 높이의 벽 구조와 외부마감을 슬라브 자리만큼 비운다
// - 바닥 마감(기포·몰탈·마루)은 벽의 구조와 외부마감에서 멈춘다
// - 벽의 내부마감은 바닥 전체 두께에서 비운다: 아래층 벽은 슬라브 밑까지, 위층 벽은 마감면 위부터
// - 마감 두께 안에서 끝나는 벽(레벨까지 올린 아래층 벽)은 슬라브 밑에서 멈춘다
// - 바닥 마감면에 세운 벽의 구조는 슬라브 윗면까지 내려온다 → 콘크리트끼리 붙는다
import { intersect, profileOf, regionArea, regionOf, subtract, unite, type Region } from '../geometry/clip';
import { relation, type IdSource } from './factory';
import { isFloor } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { arcInfo, checkProfile, loopToProfile, normalizeProfile, profileHoleLoops, profileToLoop, type Loop, type LoopVertex } from './profile';
import type { ModelQuery } from './query';
import type { Transaction } from './store';
import type { ModelDoc, PartRole, Point2, Profile } from './types';
import { coreSpan, isWall, typeLayers, wallBand, wallEdge, wallHeight, wallPlan, wallWidth } from './wall';
import { WallJoins, type WallShape, type WallSolid } from './wallJoin';

const TOL = 0.01;
/** 닿았다고 보는 높이 차 (mm) */
const TOUCH = 1;

interface Solid {
  readonly part: PartRole;
  readonly material: GlobalId | null;
  readonly profile: Profile;
  /** 절대 높이 */
  readonly z0: number;
  readonly z1: number;
}
interface Floor {
  readonly profile: Profile;
  readonly region: Region;
  readonly layers: readonly Solid[];
  readonly top: number;
  readonly bottom: number;
  /** 슬라브의 아래·위. 구조가 없으면 null */
  readonly slab: readonly [number, number] | null;
}

function floorInfo(id: GlobalId, q: ModelQuery, registry: ParameterRegistry): Floor | null {
  const el = q.get(id, 'element');
  if (!isFloor(el) || !q.levelOf(id)) return null;
  const top = q.baseZ(el, registry);
  let z = top;
  const layers: Solid[] = [];
  let slab: [number, number] | null = null;
  for (const l of typeLayers(q.typeOf(id))) {
    const z0 = z - l.thickness;
    if (l.part === 'structure') slab = [z0, slab ? slab[1] : z];
    if (!l.gap) layers.push({ part: l.part, material: l.material ?? q.defaultMaterial(l.part), profile: el.recipe.profile, z0, z1: z });
    z = z0;
  }
  return { profile: el.recipe.profile, region: regionOf(el.recipe.profile), layers, top, bottom: z, slab };
}

type Box = readonly [number, number, number, number];
const boxOf = (r: Region): Box => {
  const [xs, ys] = [r.outer.map((p) => p[0]), r.outer.map((p) => p[1])];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const apart = (a: Box, b: Box, pad = 0) => a[2] < b[0] - pad || b[2] < a[0] - pad || a[3] < b[1] - pad || b[3] < a[1] - pad;

/** 솔리드에서 [z0, z1] 높이의 regions 자리를 비운다 */
function carve(s: Solid, regions: readonly Region[], z0: number, z1: number): Solid[] {
  const [lo, hi] = [Math.max(s.z0, z0), Math.min(s.z1, z1)];
  if (hi - lo < TOL) return [s];
  const own = regionOf(s.profile);
  const box = boxOf(own);
  const near = regions.filter((r) => !apart(box, boxOf(r)));
  if (!near.length) return [s];
  const left = subtract([own], near);
  if (regionArea([own]) - regionArea(left) < 1) return [s];
  return [
    ...(lo - s.z0 > TOL ? [{ ...s, z1: lo }] : []),
    ...left.map((r) => ({ ...s, profile: profileOf(r), z0: lo, z1: hi })),
    ...(s.z1 - hi > TOL ? [{ ...s, z0: hi }] : []),
  ];
}

/** 위아래로 맞닿은 같은 도형은 하나로 */
function merged(list: readonly Solid[]): Solid[] {
  const out: Solid[] = [];
  const key = (s: Solid) => `${s.part}|${s.material}|${JSON.stringify(s.profile)}`;
  for (const s of list) {
    const k = key(s);
    const i = out.findIndex((o) => (Math.abs(o.z1 - s.z0) < TOL || Math.abs(o.z0 - s.z1) < TOL) && key(o) === k);
    if (i < 0) out.push(s);
    else out[i] = { ...s, z0: Math.min(out[i]!.z0, s.z0), z1: Math.max(out[i]!.z1, s.z1) };
  }
  return out;
}

/** 문서 하나의 바닥·벽 맞물림. 벽끼리의 접합(WallJoins)까지 푼 최종 형상을 준다 */
export class FloorJoins {
  private static readonly cache = new WeakMap<ModelDoc, FloorJoins>();
  static of(q: ModelQuery, registry: ParameterRegistry): FloorJoins {
    let j = this.cache.get(q.doc);
    if (!j) this.cache.set(q.doc, (j = new FloorJoins(q, registry)));
    return j;
  }
  private readonly floors = new Map<GlobalId, Floor | null>();
  private readonly walls = new Map<GlobalId, WallShape | null>();
  private readonly shapes = new Map<GlobalId, WallShape | null>();

  private constructor(
    private readonly q: ModelQuery,
    private readonly registry: ParameterRegistry,
  ) {}

  private info(id: GlobalId): Floor | null {
    let f = this.floors.get(id);
    if (f === undefined) this.floors.set(id, (f = floorInfo(id, this.q, this.registry)));
    return f;
  }

  /** 벽이나 바닥의 솔리드들 (높이는 요소의 기준면에서). 만들 수 없으면 null */
  shape(id: GlobalId): WallShape | null {
    return isFloor(this.q.get(id, 'element')) ? this.floor(id) : this.wall(id);
  }

  private wall(id: GlobalId): WallShape | null {
    let s = this.walls.get(id);
    if (s === undefined) this.walls.set(id, (s = this.buildWall(id)));
    return s;
  }

  private buildWall(id: GlobalId): WallShape | null {
    const raw = WallJoins.of(this.q, this.registry).shape(id);
    const floors = this.q.relatingOf('joins', id).flatMap((x) => this.info(x) ?? []);
    if (!raw || !floors.length) return raw;
    const base = this.q.baseZ(this.q.get(id, 'element')!, this.registry);
    let list: Solid[] = raw.solids.map((s) => ({ ...s, z0: s.z0 + base, z1: s.z1 + base }));
    // 바닥 마감 위에 선 구조를 슬라브까지 내린다
    const top = base + Math.max(...raw.solids.map((x) => x.z1));
    let low = base;
    for (const f of floors) {
      const to = f.slab ? f.slab[1] : f.bottom;
      if (base - to < TOL || base > f.top + TOUCH) continue;
      low = Math.min(low, to);
      list = list.flatMap((s) => {
        if (s.part !== 'structure' || Math.abs(s.z0 - base) > TOL) return [s];
        const own = regionOf(s.profile);
        const on = intersect([own], [f.region]);
        const a = regionArea(on);
        if (a < 1) return [s];
        if (Math.abs(a - regionArea([own])) < 1) return [{ ...s, z0: to }];
        return [s, ...on.map((r) => ({ ...s, profile: profileOf(r), z0: to, z1: base }))];
      });
    }
    for (const f of floors) {
      list = list.flatMap((s) => {
        // 마감 두께 안에서 끝나는 벽(레벨까지 올린 아래층 벽)은 슬라브에서 멈춘다
        const hard = s.part === 'structure' || s.part === 'exterior';
        const range = hard && f.slab ? ([f.slab[0], top > f.top + TOUCH ? f.slab[1] : f.top] as const) : hard ? null : ([f.bottom, f.top] as const);
        return range ? carve(s, [f.region], ...range) : [s];
      });
    }
    const solids = merged(list).map((s): WallSolid => ({ ...s, z0: s.z0 - base, z1: s.z1 - base }));
    return solids.length ? { solids, seams: raw.seams.map((s) => (s.z0 < TOL ? { ...s, z0: low - base } : s)) } : raw;
  }

  private floor(id: GlobalId): WallShape | null {
    let s = this.shapes.get(id);
    if (s !== undefined) return s;
    const f = this.info(id);
    if (!f) s = null;
    else {
      const stops = this.q.relatedOf('joins', id).flatMap((w) => {
        const el = this.q.get(w, 'element');
        if (!isWall(el)) return [];
        const base = this.q.baseZ(el, this.registry);
        return (this.wall(w)?.solids ?? []).filter((x) => x.part === 'structure' || x.part === 'exterior').map((x) => ({ region: regionOf(x.profile), z0: x.z0 + base, z1: x.z1 + base }));
      });
      const solids = f.layers.flatMap((l) => {
        let list: Solid[] = [l];
        if (l.part === 'structure') return list;
        // 같은 높이 범위의 벽들은 한 번에 뺀다 (벽이 많은 넓은 바닥)
        const groups = new Map<string, { z0: number; z1: number; regions: Region[] }>();
        for (const w of stops) {
          const [z0, z1] = [Math.max(l.z0, w.z0), Math.min(l.z1, w.z1)];
          if (z1 - z0 < TOL) continue;
          const k = `${z0.toFixed(2)}|${z1.toFixed(2)}`;
          const g = groups.get(k) ?? { z0, z1, regions: [] };
          groups.set(k, g);
          g.regions.push(w.region);
        }
        for (const g of groups.values()) list = list.flatMap((x) => carve(x, g.regions, g.z0, g.z1));
        return list;
      });
      s = { solids: merged(solids).map((x) => ({ ...x, z0: x.z0 - f.top, z1: x.z1 - f.top })), seams: [] };
    }
    this.shapes.set(id, s);
    return s;
  }

  /** 맞물린 상대(벽이면 바닥들, 바닥이면 벽들) */
  partners(id: GlobalId): GlobalId[] {
    return isFloor(this.q.get(id, 'element')) ? this.q.relatedOf('joins', id) : this.q.relatingOf('joins', id).filter((x) => isFloor(this.q.get(x, 'element')));
  }

  /** 맞물린 상대의 가로 모서리들 (재료 → 선분들, 절대 좌표): 같은 재료의 모서리가 겹친 자리는 이어진 면이라 그리지 않는다 */
  partnerEdges(id: GlobalId): Map<GlobalId, number[]> {
    const out = new Map<GlobalId, number[]>();
    for (const x of this.partners(id)) {
      const base = this.q.baseZ(this.q.get(x, 'element')!, this.registry);
      for (const s of this.shape(x)?.solids ?? []) {
        if (!s.material) continue;
        const list = out.get(s.material) ?? [];
        out.set(s.material, list);
        const r = regionOf(s.profile);
        for (const ring of [r.outer, ...r.holes]) ring.forEach((p, i) => [s.z0 + base, s.z1 + base].forEach((z) => list.push(p[0], p[1], z, ...ring[(i + 1) % ring.length]!, z)));
      }
    }
    return out;
  }
}

/** 구조(없으면 벽 전체)의 바깥선으로 만든 바닥 경계. 닫힌 방이 없으면 [] */
export function wallOutlines(q: ModelQuery, registry: ParameterRegistry, levelId: GlobalId): Loop[] {
  const joins = WallJoins.of(q, registry);
  const solids = q.elementsOn(levelId).filter(isWall).flatMap((el) => {
    const all = joins.shape(el.id)?.solids ?? [];
    const core = all.filter((s) => s.part === 'structure');
    return (core.length ? core : all).filter((s) => s.z0 < TOL).map((s) => s.profile);
  });
  // 자르기 도구는 호를 잘게 나누므로, 같은 원 위에 놓인 점들을 다시 호로 묶는다
  const circles = solids.flatMap((p) => profileToLoop(p).flatMap((v, i, l) => (v[2] ? [arcInfo(v, l[(i + 1) % l.length]!, v[2])] : [])));
  const snapTo = solids.flatMap((p) => p.outer);
  return unite(solids.map(regionOf))
    .filter((r) => r.holes.length)
    .map((r) => {
      const pts = r.outer.map((p): Point2 => snapTo.find((s) => Math.hypot(s[0] - p[0], s[1] - p[1]) < 0.02) ?? p);
      return rounded(pts, circles);
    });
}

/** 꼭짓점 줄 → 직선과 호의 닫힌 선. 한 줄로 이어진 점은 뺀다 */
function rounded(pts: readonly Point2[], circles: readonly { center: Point2; radius: number }[]): Loop {
  const n = pts.length;
  const at = (i: number) => pts[(i + n) % n]!;
  const on = (c: { center: Point2; radius: number }, p: Point2) => Math.abs(Math.hypot(p[0] - c.center[0], p[1] - c.center[1]) - c.radius) < 0.05;
  // 변마다 놓인 원 (양 끝과 짧은 변일 때만: 원을 가로지르는 긴 직선은 빼려고 가운데도 본다)
  const arcOf = pts.map((p, i) => {
    const e = at(i + 1);
    const m: Point2 = [(p[0] + e[0]) / 2, (p[1] + e[1]) / 2];
    return circles.findIndex((c) => on(c, p) && on(c, e) && c.radius - Math.hypot(m[0] - c.center[0], m[1] - c.center[1]) < c.radius * 0.02 + 0.05);
  });
  const same = (i: number, j: number) => {
    const [a, b] = [arcOf[(i + n) % n]!, arcOf[(j + n) % n]!];
    if (a >= 0 && b >= 0) {
      const [x, y] = [circles[a]!, circles[b]!];
      return Math.abs(x.radius - y.radius) < 0.05 && Math.hypot(x.center[0] - y.center[0], x.center[1] - y.center[1]) < 0.05;
    }
    if (a !== b) return false;
    const [p, v, e] = [at(i), at(j), at(j + 1)];
    return Math.abs((v[0] - p[0]) * (e[1] - v[1]) - (v[1] - p[1]) * (e[0] - v[0])) / Math.max(1e-9, Math.hypot(e[0] - p[0], e[1] - p[1])) < 0.02;
  };
  const corners = pts.flatMap((_, i) => (same(i - 1, i) ? [] : [i]));
  if (corners.length < 2) return pts.map((p) => [p[0], p[1]]);
  return corners.map((i, k): LoopVertex => {
    const j = corners[(k + 1) % corners.length]!;
    const c = circles[arcOf[i]!];
    const p = at(i);
    if (!c) return [p[0], p[1]];
    let sweep = 0;
    for (let m = i; m !== j; m = (m + 1) % n) {
      const [a, b] = [at(m), at(m + 1)].map((v) => Math.atan2(v[1] - c.center[1], v[0] - c.center[0])) as [number, number];
      sweep += Math.atan2(Math.sin(b - a), Math.cos(b - a));
    }
    return [p[0], p[1], Math.tan(sweep / 4)];
  });
}

type Curve = { readonly p: Point2; readonly d: Point2 } | { readonly c: Point2; readonly r: number };
interface Face {
  readonly from: Curve;
  /** 직선일 때 겹치는지 볼 두 끝 */
  readonly ends: readonly [Point2, Point2];
  readonly move: Point2;
}

const curveOf = (e: Loop): Curve => {
  const [a, b] = [e[0]!, e[1]!];
  if (a[2]) {
    const i = arcInfo(a, b, a[2]);
    return { c: i.center, r: i.radius };
  }
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return { p: [a[0], a[1]], d: [(b[0] - a[0]) / L, (b[1] - a[1]) / L] };
};
const offLine = (l: { p: Point2; d: Point2 }, x: readonly number[]) => (x[1]! - l.p[1]) * l.d[0] - (x[0]! - l.p[0]) * l.d[1];

/** 벽을 옮겼을 때: 벽의 면(전체와 구조의 안팎)에 놓인 바닥 경계가 따라간다. 바뀐 바닥 → 새 프로파일 */
export function movedFloors(before: ModelQuery, after: ModelQuery, registry: ParameterRegistry, skip: ReadonlySet<GlobalId>): Map<GlobalId, Profile> {
  const out = new Map<GlobalId, Profile>();
  for (const el of before.all('element')) {
    if (!isFloor(el) || skip.has(el.id)) continue;
    const faces = before.relatedOf('joins', el.id).flatMap((id): Face[] => {
      const [a, b] = [before.get(id, 'element'), after.get(id, 'element')];
      if (!isWall(a) || !isWall(b) || a === b) return [];
      const [pa, pb] = [wallPlan(a, before, registry), wallPlan(b, after, registry)];
      return [...new Set([0, ...coreSpan(pa.layers), wallWidth(pa.layers)])].flatMap((d): Face[] => {
        const [x, y] = [wallEdge(pa, d), wallEdge(pb, d)];
        if (!x || !y) return [];
        const [from, to] = [curveOf(x), curveOf(y)];
        if ('c' in from) return 'c' in to ? [{ from, ends: [[x[0]![0], x[0]![1]], [x[1]![0], x[1]![1]]], move: [to.c[0] - from.c[0], to.c[1] - from.c[1]] }] : [];
        const off = offLine(from, y[0]!);
        return [{ from, ends: [[x[0]![0], x[0]![1]], [x[1]![0], x[1]![1]]], move: [-from.d[1] * off, from.d[0] * off] }];
      });
    });
    if (!faces.some((f) => Math.hypot(...f.move) > 1e-6)) continue;
    const p = el.recipe.profile;
    const rings = [profileToLoop(p), ...profileHoleLoops(p)].map((l) => movedRing(l, faces));
    if (rings.every((r) => !r)) continue;
    const loops = [profileToLoop(p), ...profileHoleLoops(p)].map((l, i) => loopToProfile(rings[i] ?? l));
    const input = (r: Profile) => ({ profile: r.outer, ...(r.arcs ? { arcs: r.arcs } : {}) });
    const next = normalizeProfile(loops[0]!.outer, loops[0]!.arcs, loops.slice(1).map(input));
    if (!checkProfile(next).length) out.set(el.id, next); // 모양이 깨지면 그대로 둔다
  }
  return out;
}

function movedRing(loop: Loop, faces: readonly Face[]): Loop | null {
  const n = loop.length;
  const edges = loop.map((v, i) => {
    const w = loop[(i + 1) % n]!;
    const cur = curveOf([v, w]);
    const f = faces.find(({ from, ends }) => {
      if ('c' in cur) return 'c' in from && Math.abs(cur.r - from.r) < 0.5 && Math.hypot(cur.c[0] - from.c[0], cur.c[1] - from.c[1]) < 0.5;
      if ('c' in from || Math.abs(offLine(from, v)) > 0.5 || Math.abs(offLine(from, w)) > 0.5) return false;
      const t = (x: readonly number[]) => (x[0]! - from.p[0]) * from.d[0] + (x[1]! - from.p[1]) * from.d[1];
      return Math.min(Math.max(t(v), t(w)), Math.max(t(ends[0]), t(ends[1]))) - Math.max(Math.min(t(v), t(w)), Math.min(t(ends[0]), t(ends[1]))) > 1;
    });
    const m = f?.move ?? ([0, 0] as const);
    return { m, cur: 'c' in cur ? { c: [cur.c[0] + m[0], cur.c[1] + m[1]] as Point2, r: cur.r } : { p: [cur.p[0] + m[0], cur.p[1] + m[1]] as Point2, d: cur.d } };
  });
  if (edges.every((e) => Math.hypot(...e.m) < 1e-6)) return null;
  // 꼭짓점 = 옮긴 두 변이 만나는 점. 한 줄로 이어진 두 변이 다르게 움직이면 계단이 생긴다
  const nodes = loop.map((v, i): [Point2, Point2] => {
    const [a, b] = [edges[(i + n - 1) % n]!, edges[i]!];
    const to = (e: (typeof edges)[number]): Point2 => [v[0] + e.m[0], v[1] + e.m[1]];
    const guess: Point2 = [v[0] + a.m[0] + b.m[0], v[1] + a.m[1] + b.m[1]];
    if (Math.hypot(...a.m) + Math.hypot(...b.m) < 1e-6) return [[v[0], v[1]], [v[0], v[1]]];
    const x = nearestCross(a.cur, b.cur, guess);
    return x ? [x, x] : [to(a), to(b)];
  });
  return loop.flatMap((v, i): LoopVertex[] => {
    const [p, q] = nodes[i]!;
    const e = edges[i]!.cur;
    let g = v[2] ?? 0;
    if (g && 'c' in e) {
      const end = nodes[(i + 1) % n]![0];
      const [cx, cy] = e.c!;
      const ang = (x: Point2) => Math.atan2(x[1] - cy, x[0] - cx);
      const raw = ang(end) - ang(q);
      const tau = Math.PI * 2;
      g = Math.tan((g > 0 ? ((raw % tau) + tau) % tau : -(((-raw % tau) + tau) % tau)) / 4);
    }
    const start: LoopVertex = g ? [q[0], q[1], g] : [q[0], q[1]];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01 ? [[p[0], p[1]], start] : [start];
  });
}

function nearestCross(a: Curve, b: Curve, to: Point2): Point2 | null {
  if (!('c' in a) && !('c' in b)) {
    const k = a.d[0] * b.d[1] - a.d[1] * b.d[0];
    if (Math.abs(k) < 1e-6) return null;
    const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / k;
    return [a.p[0] + a.d[0] * t, a.p[1] + a.d[1] * t];
  }
  if ('c' in a && 'c' in b) return null;
  const [l, c] = ('c' in a ? [b, a] : [a, b]) as [{ p: Point2; d: Point2 }, { c: Point2; r: number }];
  const m = (c.c[0] - l.p[0]) * l.d[0] + (c.c[1] - l.p[1]) * l.d[1];
  const h2 = c.r ** 2 - offLine(l, c.c) ** 2;
  if (h2 < 0) return null;
  const pts = [-1, 1].map((k): Point2 => [l.p[0] + l.d[0] * (m + k * Math.sqrt(h2)), l.p[1] + l.d[1] * (m + k * Math.sqrt(h2))]);
  return pts.sort((x, y) => Math.hypot(x[0] - to[0], x[1] - to[1]) - Math.hypot(y[0] - to[0], y[1] - to[1]))[0]!;
}

/** 명령이 건드린 바닥과 벽의 맞물림 관계를 맞춘다. syncWallJoins 다음에 부른다 */
export function syncFloorJoins(tx: Transaction, registry: ParameterRegistry, newId: IdSource): void {
  const patches = tx.patches();
  if (!patches.length) return;
  const q = tx.query();
  const floors = q.all('element').filter(isFloor);
  if (!floors.length) return;
  const touched = new Set<GlobalId>();
  for (const p of patches) {
    const e = p.after ?? p.before!;
    if (e.kind === 'element' && p.after) touched.add(e.id);
    else if (e.kind === 'relation' && (e.relType === 'contains' || e.relType === 'definesByType')) touched.add(e.related);
    else if (e.kind === 'type') for (const el of q.instancesOf(e.id)) touched.add(el.id);
    else if (e.kind === 'level') {
      for (const el of q.elementsOn(e.id)) touched.add(el.id);
      for (const el of q.all('element')) if (el.params.topLevel === e.id) touched.add(el.id);
    }
  }
  const walls = q.all('element').filter(isWall).flatMap((el) => {
    const w = wallPlan(el, q, registry);
    const band = q.levelOf(el.id) && wallBand(w, 0, wallWidth(w.layers));
    if (!band) return [];
    const region = regionOf(band);
    const z0 = q.baseZ(el, registry);
    return [{ id: el.id, region, box: boxOf(region), z0, z1: z0 + wallHeight(el, q, registry) }];
  });
  const have = new Map(q.all('relation').filter((r) => r.relType === 'joins').map((r) => [`${r.relating}|${r.related}`, r.id]));
  for (const el of floors) {
    const f = floorInfo(el.id, q, registry);
    if (!f) continue;
    const box = boxOf(f.region);
    for (const w of walls) {
      if (!touched.has(el.id) && !touched.has(w.id)) continue;
      const meets = w.z1 > f.bottom - TOUCH && w.z0 < f.top + TOUCH && !apart(box, w.box) && regionArea(intersect([w.region], [f.region])) > 1;
      const old = have.get(`${el.id}|${w.id}`);
      if (meets && !old) tx.add(relation('joins', el.id, w.id, newId));
      else if (!meets && old) tx.remove(old);
    }
  }
}
