// 실: 벽과 실 구분선으로 둘러싸인 자리를 찾고 면적을 잰다 (결정사항 2027-01-01 (6)). 경계와 면적은 저장하지 않는다.
//
// - 레벨에서 1,200 mm 높이에 있는 벽으로 본다. 문·창·개구부는 막힌 것으로 친다
// - 안목 면적: 벽의 마감면까지
// - 법정 면적(건축법의 바닥면적을 재는 선): 벽 전체의 중심선까지. 외기에 면하고 구조 바깥에 단열재가 있는 벽만 구조의 중심선까지.
//   변마다 벽 속으로 그 거리만큼 넓혀 더한다 → 이웃한 실의 면적이 겹치지도 비지도 않는다
// - 실 구분선은 두께가 없지만, 도형을 자르려고 아주 얇은 벽처럼 다루고 그만큼을 다시 더한다
import { regionArea, regionOf, subtract, unite, type Region } from '../geometry/clip';
import type { GlobalId } from './globalId';
import { isInsulation } from './materials';
import type { ParameterRegistry } from './parameters';
import { ModelQuery } from './query';
import type { Transaction } from './store';
import type { ModelDoc, Point2, Room, RoomLine, RoomLineEnd } from './types';
import { isWall } from './wall';
import { WallJoins, type WallFace } from './wallJoin';

/** 벽을 보는 높이 (레벨에서, mm) */
export const ROOM_Z = 1200;
/** 구분선을 자를 때의 반폭 */
const THIN = 0.1;

export type Segment = readonly [Point2, Point2];

export const sub = (a: Point2, b: Point2): Point2 => [a[0] - b[0], a[1] - b[1]];
export const along = (p: Point2, d: Point2, k: number): Point2 => [p[0] + d[0] * k, p[1] + d[1] * k];
export const dotOf = (a: Point2, b: Point2): number => a[0] * b[0] + a[1] * b[1];
export const crossOf = (a: Point2, b: Point2): number => a[0] * b[1] - a[1] * b[0];
export const gap = (a: Point2, b: Point2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const unitOf = (a: Point2, b: Point2): Point2 => ((L) => [(b[0] - a[0]) / L, (b[1] - a[1]) / L] as const)(gap(a, b) || 1);

const inRing = (ring: readonly Point2[], p: Point2) =>
  ring.reduce((c, a, i) => ((b) => (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !c : c))(ring[(i + 1) % ring.length]!), false);
export const inRegion = (r: Region, p: Point2): boolean => inRing(r.outer, p) && !r.holes.some((h) => inRing(h, p));

const signed = (r: readonly Point2[]) => r.reduce((n, p, i) => n + crossOf(p, r[(i + 1) % r.length]!), 0);
/** 한 줄로 이어진 점과 겹친 점을 뺀 고리 */
const tidy = (ring: readonly Point2[]): Point2[] => {
  const pts = ring.filter((p, i) => gap(p, ring[(i + 1) % ring.length]!) > 0.05);
  return pts.filter((p, i) => {
    const [a, b] = [pts[(i + pts.length - 1) % pts.length]!, pts[(i + 1) % pts.length]!];
    return Math.abs(crossOf(unitOf(a, p), sub(b, p))) > 0.02;
  });
};
/** 도형의 고리들: 안이 늘 진행 방향의 왼쪽 (바깥은 반시계, 구멍은 시계) */
export const ringsOf = (r: Region): Point2[][] => [r.outer, ...r.holes].map((x, i) => ((t) => (signed(t) > 0 === (i === 0) ? t : t.reverse()))(tidy(x)));

/** 계산한 실 하나의 자리 */
export interface Space {
  readonly levelId: GlobalId;
  /** 마감면까지의 도형 */
  readonly region: Region;
  /** 법정 면적의 도형 */
  readonly legalRegion: readonly Region[];
  /** mm² */
  readonly net: number;
  readonly legal: number;
  /** 벽과 구분선을 따라 간 둘레 (mm) */
  readonly perimeter: number;
  readonly walls: readonly GlobalId[];
  /** 경계에 쓰인 구분선 */
  readonly lines: readonly GlobalId[];
  /** 구조 중심선으로 잰 벽 (외단열 외벽) */
  readonly coreWalls: readonly GlobalId[];
}

interface LevelSpaces {
  readonly z: number;
  /** 벽을 합친 도형 */
  readonly solid: readonly Region[];
  readonly free: readonly Region[];
  readonly lines: readonly { readonly id: GlobalId; readonly seg: Segment }[];
}

/** 얇은 띠: 끝마다 ext만큼 늘인다 */
const band = ([a, b]: Segment, half: number, ext: number): Region => {
  const u = unitOf(a, b);
  const n: Point2 = [-u[1], u[0]];
  const [p, q] = [along(a, u, -ext), along(b, u, ext)];
  return { outer: [along(p, n, -half), along(q, n, -half), along(q, n, half), along(p, n, half)], holes: [] };
};

/** 벽들의 바깥 둘레 안인가 (다른 실이거나 벽 속) */
const indoors = (l: LevelSpaces, p: Point2): boolean => l.solid.some((r) => inRing(r.outer, p));

/** 문서 하나의 실 계산. 문서는 바뀌지 않는 값이라 한 번만 푼다 */
export class Rooms {
  private static readonly cache = new WeakMap<ModelDoc, Rooms>();
  static of(q: ModelQuery, registry: ParameterRegistry): Rooms {
    let r = this.cache.get(q.doc);
    if (!r) this.cache.set(q.doc, (r = new Rooms(q, registry)));
    return r;
  }
  private readonly levels = new Map<GlobalId, LevelSpaces | null>();
  private readonly spaces = new Map<Region, Space>();
  readonly joins: WallJoins;

  private constructor(
    readonly q: ModelQuery,
    private readonly registry: ParameterRegistry,
    /** 아직 모델에 넣지 않은 구분선 */
    private readonly drafts: ReadonlyMap<GlobalId, readonly Segment[]> = new Map(),
  ) {
    this.joins = WallJoins.of(q, registry);
  }

  /** 구분선을 더 그었다면 (모델은 그대로) */
  withLines(levelId: GlobalId, lines: readonly Segment[]): Rooms {
    return lines.length ? new Rooms(this.q, this.registry, new Map([[levelId, lines]])) : this;
  }

  level(levelId: GlobalId): LevelSpaces | null {
    let s = this.levels.get(levelId);
    if (s !== undefined) return s;
    const l = this.q.get(levelId, 'level');
    if (!l) s = null;
    else {
      const z = l.elevation + ROOM_Z;
      const walls = this.q.all('element').filter(isWall).flatMap((el) => {
        if (!this.q.levelOf(el.id)) return [];
        const base = this.q.baseZ(el, this.registry);
        return (this.joins.shape(el.id)?.solids ?? []).filter((x) => x.z0 + base < z && x.z1 + base > z).map((x) => regionOf(x.profile));
      });
      const lines = this.q.all('roomLine').flatMap((x) => ((seg) => (x.levelId === levelId && seg && gap(...seg) > 1 ? [{ id: x.id, seg }] : []))(this.lineOf(x)));
      (this.drafts.get(levelId) ?? []).forEach((seg, i) => lines.push({ id: `draft-${i}` as GlobalId, seg }));
      const inner = (solid: readonly Region[]) => subtract(solid.flatMap((r) => r.holes.map((h) => ({ outer: h, holes: [] }))), solid);
      const solid = unite(walls);
      const yards = inner(solid);
      s = { z, solid, lines, free: lines.length ? inner(unite([...walls, ...lines.map((x) => band(x.seg, THIN, 1))])) : yards };
    }
    this.levels.set(levelId, s);
    return s;
  }

  /** 구분선의 지금 자리 */
  lineOf(l: RoomLine): Segment | null {
    const at = (e: RoomLineEnd) => ('at' in e ? e.at : this.joins.held(e));
    const [a, b] = [at(l.ends[0]), at(l.ends[1])];
    return a && b && [a, b];
  }

  /** 점이 든 실의 자리. 둘러싸이지 않았으면 null */
  at(levelId: GlobalId, p: Point2): Space | null {
    const l = this.level(levelId);
    const region = l?.free.find((r) => inRegion(r, p));
    if (!l || !region) return null;
    let s = this.spaces.get(region);
    if (!s) this.spaces.set(region, (s = this.measure(levelId, l, region)));
    return s;
  }
  of(room: Room): Space | null {
    const l = this.q.levelOfRoom(room.id);
    return l ? this.at(l.id, room.at) : null;
  }

  /** 레벨의 둘러싸인 자리 전부 (큰 것부터) */
  all(levelId: GlobalId): Space[] {
    const l = this.level(levelId);
    return (l?.free ?? []).map((r) => this.spaces.get(r) ?? ((s) => (this.spaces.set(r, s), s))(this.measure(levelId, l!, r))).sort((a, b) => b.net - a.net);
  }

  /** 구조 바깥에 단열재가 있는 벽인가 */
  private insulated(f: WallFace): boolean {
    return f.core !== null && f.beyond.some((x) => isInsulation(this.q.get(x ?? '', 'material')?.name));
  }

  /** 한 면의 일부만 외기에 면하면(옆 실이 더 짧으면) 옆 실의 바깥벽을 재는 선에서 변을 나눈다 */
  private splitOutdoor([a, b]: Segment, l: LevelSpaces): Segment[] {
    const u = unitOf(a, b);
    const n: Point2 = [u[1], -u[0]];
    const L = gap(a, b);
    const f = this.joins.faceAt(along(a, u, L / 2), n, l.z);
    if (!f || f.arc || !this.insulated(f)) return [[a, b]];
    const from = along(a, n, f.far + 5);
    const ts = l.solid.flatMap(({ outer }) =>
      outer.flatMap((p, i) => {
        const e = sub(outer[(i + 1) % outer.length]!, p);
        const det = crossOf(u, e);
        if (Math.abs(det) < 1e-9) return [];
        const [t, s] = [crossOf(sub(p, from), e) / det, crossOf(sub(p, from), u) / det];
        return s >= 0 && s < 1 && t > 1 && t < L - 1 ? [t] : [];
      }),
    ).sort((x, y) => x - y);
    const cuts: number[] = [];
    const inAt = (t: number) => indoors(l, along(from, u, t));
    const spans = [0, ...ts, L].slice(1).map((t, i) => ({ t0: [0, ...ts][i]!, t1: t })).map((x) => ({ ...x, inside: inAt((x.t0 + x.t1) / 2) }));
    for (const [i, x] of spans.entries()) {
      const next = spans[i + 1];
      if (!next || x.inside === next.inside) continue;
      // 바깥으로 뻗은 담이나 벽 하나의 두께만큼은 나누지 않는다
      const thin = (y: typeof x) => y.inside && y.t1 - y.t0 < 700 && y.t0 > 0 && y.t1 < L;
      if (thin(x) || thin(next)) continue;
      const into: Point2 = next.inside ? u : [-u[0], -u[1]];
      const at = along(from, u, x.t1);
      const side = this.joins.faceAt(at, into, l.z);
      // 단열재는 바깥(이쪽)에 있으니 안쪽 면에서 본다
      const back = side && this.joins.faceAt(along(at, into, side.far), [-into[0], -into[1]], l.z);
      const deep = side ? (back && this.insulated(back) ? side.far - back.core! : side.center) : 0;
      cuts.push(Math.min(Math.max(x.t1 + (next.inside ? deep : -deep), 0), L));
    }
    return [0, ...cuts, L].slice(1).flatMap((t, i): Segment[] => ((t0) => (t - t0 > 0.05 ? [[along(a, u, t0), along(a, u, t)]] : []))([0, ...cuts][i]!));
  }

  private measure(levelId: GlobalId, l: LevelSpaces, region: Region): Space {
    const [walls, lines, coreWalls] = [new Set<GlobalId>(), new Set<GlobalId>(), new Set<GlobalId>()];
    const [thin, wide]: [Region[], Region[]] = [[], []];
    let perimeter = 0;
    let [netMore, legalMore] = [0, 0];
    for (const ring of ringsOf(region)) {
      const whole = ring.map((a, i): Segment => [a, ring[(i + 1) % ring.length]!]);
      const edges = whole.flatMap((e) => this.splitOutdoor(e, l)).map(([a, b]) => {
        const u = unitOf(a, b);
        const n: Point2 = [u[1], -u[0]];
        const m: Point2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        perimeter += gap(a, b);
        const line = l.lines.find(({ seg: [p, q] }) => {
          const v = unitOf(p, q);
          const s = dotOf(sub(m, p), v);
          return Math.abs(crossOf(u, v)) < 1e-2 && Math.abs(crossOf(v, sub(m, p))) < THIN * 2 && s > -2 && s < gap(p, q) + 2;
        });
        if (line) return lines.add(line.id), { a, b, n, net: THIN, legal: THIN };
        const f = this.joins.faceAt(m, n, l.z);
        if (!f) return { a, b, n, net: 0, legal: 0 };
        walls.add(f.id);
        const core = this.insulated(f) && !indoors(l, along(m, n, f.far + 5));
        if (core) coreWalls.add(f.id);
        const legal = core ? f.core! : f.center;
        if (f.arc) {
          // 잘게 나눈 현과 호 사이의 활꼴을 더한다
          const { radius: r, side } = f.arc;
          const angle = 2 * Math.asin(Math.min(1, gap(a, b) / 2 / r));
          const bow = (x: number) => (side * x * x * (angle - Math.sin(angle))) / 2;
          netMore += bow(r);
          legalMore += bow(r + side * legal);
          perimeter += r * angle - gap(a, b);
        }
        return { a, b, n, net: 0, legal };
      });
      edges.forEach((e, i) => {
        const next = edges[(i + 1) % edges.length]!;
        for (const [k, out] of [['net', thin], ['legal', wide]] as const) {
          const [d, d2] = [e[k], next[k]];
          if (d > 0) out.push({ outer: [e.a, along(e.a, e.n, d), along(e.b, e.n, d), e.b], holes: [] });
          // 볼록한 모서리의 바깥: 두 선이 만나는 자리까지
          const det = crossOf(e.n, next.n);
          if (det < 1e-3 || (!d && !d2)) continue;
          const x: Point2 = [e.b[0] + (d * next.n[1] - d2 * e.n[1]) / det, e.b[1] + (d2 * e.n[0] - d * next.n[0]) / det];
          if (gap(x, e.b) < 20 * Math.max(d, d2)) out.push({ outer: [e.b, along(e.b, e.n, d), x, along(e.b, next.n, d2)], holes: [] });
        }
      });
    }
    const grown = (more: Region[]) => (more.length ? unite([region, ...more.map((r) => (signed(r.outer) < 0 ? { outer: [...r.outer].reverse(), holes: [] } : r))]) : [region]);
    const clear = grown(thin);
    const legalRegion = grown(wide);
    return { levelId, region: clear.find((r) => regionArea([r]) > regionArea(clear) / 2) ?? region, legalRegion, net: regionArea(clear) + netMore, legal: regionArea(legalRegion) + legalMore, perimeter, walls: [...walls], lines: [...lines], coreWalls: [...coreWalls] };
  }

  /** 실의 높이: 둘러싼 벽 가운데 가장 낮은 윗면까지 (레벨에서) */
  heightOf(s: Space): number {
    const z = this.level(s.levelId)!.z - ROOM_Z;
    const tops = s.walls.flatMap((id) => this.joins.topOf(id) ?? []);
    return tops.length ? Math.min(...tops) - z : 3000;
  }
}

const fine = (p: Point2): Point2 => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];
/** 그은 선의 두 끝: 벽에 닿은 끝은 벽에 붙인다 */
export function roomLineEnds(seg: Segment, levelId: GlobalId, rooms: Rooms): [RoomLineEnd, RoomLineEnd] {
  const z = rooms.level(levelId)?.z;
  const end = (p: Point2, from: Point2): RoomLineEnd => (z === undefined ? null : rooms.joins.hold(p, unitOf(from, p), z)) ?? { at: fine(p) };
  return [end(seg[0], seg[1]), end(seg[1], seg[0])];
}

/** 구분선에서 벽 속에 든 부분을 뺀 것 (그리기용) */
export function visibleLine(seg: Segment, levelId: GlobalId, rooms: Rooms): Segment {
  const [a, b] = seg;
  const u = unitOf(a, b);
  const on = rooms.all(levelId).flatMap((s) => s.region.outer.concat(...s.region.holes)).filter((p) => Math.abs(crossOf(u, sub(p, a))) < 1).map((p) => dotOf(sub(p, a), u)).filter((t) => t > -1 && t < gap(a, b) + 1);
  return on.length < 2 ? seg : [along(a, u, Math.min(...on)), along(a, u, Math.max(...on))];
}

/** 명령이 벽을 바꾼 뒤: 지운 벽에 붙은 구분선의 끝은 그 자리의 점으로, 둘러싼 벽이 모두 같이 움직인 실은 함께 옮긴다 */
export function syncRooms(tx: Transaction, registry: ParameterRegistry): void {
  const walls = tx.patches().filter((p) => p.before?.kind === 'element' && p.before.recipe.kind === 'wall');
  if (!walls.length) return;
  const q = tx.query();
  if (!q.all('room').length && !q.all('roomLine').length) return;
  const was = Rooms.of(ModelQuery.of(tx.started), registry);
  for (const l of q.all('roomLine')) {
    if (!l.ends.some((e) => 'wall' in e && !isWall(q.get(e.wall, 'element')))) continue;
    const ends = l.ends.map((e): RoomLineEnd => ('at' in e || isWall(q.get(e.wall, 'element')) ? e : { at: fine(was.joins.held(e) ?? [0, 0]) })) as [RoomLineEnd, RoomLineEnd];
    tx.put({ ...l, ends });
  }
  const moves = new Map<string, Point2>();
  for (const { id, before, after } of walls) {
    if (before?.kind !== 'element' || before.recipe.kind !== 'wall' || after?.kind !== 'element' || after.recipe.kind !== 'wall') continue;
    const [x, y] = [before.recipe.line, after.recipe.line];
    const [d, e] = [sub(y.a, x.a), sub(y.b, x.b)];
    if (gap(d, e) < 0.02 && Math.hypot(...d) > 0.01) moves.set(id, d);
  }
  if (!moves.size) return;
  for (const r of q.all('room')) {
    if (tx.started.entities[r.id] !== r) continue;
    const s = was.of(r);
    const d = s?.walls[0] && moves.get(s.walls[0]);
    if (d && s.walls.every((w) => ((m) => m && gap(m, d) < 0.02)(moves.get(w)))) tx.put({ ...r, at: fine([r.at[0] + d[0], r.at[1] + d[1]]) });
  }
}
