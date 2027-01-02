// 면적선: 법정 면적을 재는 선을 사람이 고친 것 (결정사항 2027-01-02 (4)). 레벨마다 하나.
//
// - 꼭짓점의 수와 이음이 그대로인 밀고 당기기는 벽마다 "자동으로 정한 선에서 옮긴 거리"로 둔다 → 벽이 움직이면 따라간다
// - 그것을 넘는 수정은 층 전체의 바깥 경계만 자유롭게 고친다. 저장하는 것은 자동으로 정한 경계와의 차이(더한 조각·뺀 조각)뿐이라
//   나머지 경계는 여전히 벽을 따라간다
// - 더한 조각은 실을 나누던 선을 바깥으로 늘여 가르고, 닿은 길이가 가장 긴 실에 붙인다
import { profileOf, regionArea, regionOf, subtract, unite, type Region } from '../geometry/clip';
import { along, crossOf, dotOf, gap, inRegion, ringsOf, sub, unitOf, type Segment } from './geom2';
import { polygonInside } from './geometry2d';
import type { GlobalId } from './globalId';
import type { AreaBasis, AreaLine, AreaShift, Point2, Profile } from './types';
import { roundInput } from './units';

/** 재는 선을 옮길 수 있는 변 하나의 벽 */
export interface EdgeWall {
  readonly wall: GlobalId;
  /** 외기에 면한 쪽 */
  readonly out: boolean;
  /** 변에서 벽 속으로: 지금 재는 선, 자동으로 정한 선, 구조의 중심, 벽 전체의 중심, 반대쪽 면 */
  readonly legal: number;
  readonly auto: number;
  readonly core: number | null;
  readonly center: number;
  readonly far: number;
  /** 실에서 벽 속으로 */
  readonly n: Point2;
  /** 벽 속으로 가는 방향이 벽 선(a→b)의 왼쪽이면 1 */
  readonly left: 1 | -1;
  readonly curved: boolean;
}
/** 실의 변 하나를 재는 선까지 옮긴 것 */
export interface LegalEdge {
  readonly seg: Segment;
  readonly n: Point2;
  readonly wall: EdgeWall | null;
  readonly line: GlobalId | null;
}

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
/** 벽 하나의 재는 선: 자동 → 사람이 옮긴 자리 (벽의 두 면 사이에서) */
export function legalDepth(f: { core: number | null; center: number; far: number }, auto: number, out: boolean, left: 1 | -1, s: AreaShift | undefined): number {
  if (!s) return auto;
  if (out) return s.outer === undefined ? auto : clamp(typeof s.outer === 'number' ? auto + s.outer : basisDepth(f, s.outer), 0, f.far);
  return s.inner === undefined ? auto : clamp(auto + s.inner * left, 0, f.far);
}
export const basisDepth = (f: { core: number | null; center: number; far: number }, b: AreaBasis): number => (b === 'core' ? (f.core ?? f.center) : b === 'center' ? f.center : b === 'inside' ? 0 : f.far);

const edgesOf = (list: readonly Region[]): Segment[] => list.flatMap(ringsOf).flatMap((r) => r.map((a, i): Segment => [a, r[(i + 1) % r.length]!]));
/** 한 줄 위에서 겹친 길이 */
export function overlap([a, b]: Segment, [c, d]: Segment, near = 0.5): number {
  const u = unitOf(a, b);
  if (Math.abs(crossOf(u, sub(c, a))) > near || Math.abs(crossOf(u, sub(d, a))) > near) return 0;
  const [s, t] = [dotOf(sub(c, a), u), dotOf(sub(d, a), u)];
  return Math.max(0, Math.min(gap(a, b), Math.max(s, t)) - Math.max(0, Math.min(s, t)));
}
const contact = (a: readonly Segment[], b: readonly Segment[], near = 0.5) => a.reduce((n, x) => b.reduce((m, y) => m + overlap(x, y, near), n), 0);
const middle = ([a, b]: Segment): Point2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const onEdges = (list: readonly Segment[], p: Point2, near = 0.5) =>
  list.some(([a, b]) => {
    const u = unitOf(a, b);
    const s = dotOf(sub(p, a), u);
    return Math.abs(crossOf(u, sub(p, a))) < near && s > -near && s < gap(a, b) + near;
  });

/** 자동으로 정한 경계가 그때와 같은지 보는 값: 넓이(m²)와 무게중심에 가까운 점 */
export type Seen = readonly [number, number, number];
export function seenOf(base: readonly Region[]): Seen {
  let [x, y, n] = [0, 0, 0];
  for (const r of base.flatMap(ringsOf)) r.forEach((p, i) => ((q, c) => ((x += (p[0] + q[0]) * c), (y += (p[1] + q[1]) * c), (n += c)))(r[(i + 1) % r.length]!, crossOf(p, r[(i + 1) % r.length]!)));
  return [Math.round(regionArea(base) / 1e3) / 1e3, n ? Math.round(x / 3 / n) : 0, n ? Math.round(y / 3 / n) : 0];
}
export const sameSeen = (a: Seen, b: Seen): boolean => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 3 && Math.abs(a[2] - b[2]) < 3;

/** 칼날의 반폭: 도형을 자를 만큼만 */
const BLADE = 0.05;
/** 더한 조각을 실을 나누던 선의 연장으로 가른다 */
function split(add: readonly Region[], base: readonly Segment[], rooms: readonly (readonly Region[])[]): { got: Region[][]; orphans: Region[] } {
  const got = rooms.map((): Region[] => []);
  const orphans: Region[] = [];
  for (const piece of add) {
    const rim = edgesOf([piece]);
    const blades: Region[] = [];
    const cuts: Point2[] = [];
    if (rooms.filter((r) => contact(rim, edgesOf(r)) > 1).length > 1)
      for (const ring of rooms.flat().flatMap(ringsOf))
        ring.forEach((v, i) => {
          if (!onEdges(rim, v) || cuts.some((c) => gap(c, v) < 1)) return;
          const [prev, next] = [ring[(i + ring.length - 1) % ring.length]!, ring[(i + 1) % ring.length]!];
          const sides = [prev, next].map((w) => ({ w, rim: onEdges(base, middle([w, v])) }));
          if (sides[0]!.rim === sides[1]!.rim) return;
          const d = unitOf(sides.find((x) => !x.rim)!.w, v);
          if (!inRegion(piece, along(v, d, 2))) return;
          const end = Math.min(...rim.flatMap(([a, b]) => {
            const e = sub(b, a);
            const det = crossOf(d, e);
            if (Math.abs(det) < 1e-9) return [];
            const [t, s] = [crossOf(sub(a, v), e) / det, crossOf(sub(a, v), d) / det];
            return t > 2 && s > -1e-6 && s < 1 + 1e-6 ? [t] : [];
          }));
          if (!Number.isFinite(end)) return;
          cuts.push(v);
          const n: Point2 = [-d[1] * BLADE, d[0] * BLADE];
          const [p, q] = [along(v, d, -1), along(v, d, end + 1)];
          blades.push({ outer: [[p[0] - n[0], p[1] - n[1]], [q[0] - n[0], q[1] - n[1]], [q[0] + n[0], q[1] + n[1]], [p[0] + n[0], p[1] + n[1]]], holes: [] });
        });
    let rest = (blades.length ? subtract([piece], blades) : [piece]).map((region) => ({ region, edges: edgesOf([region]) }));
    // 실에 닿은 것부터, 그다음은 이미 붙은 조각에 닿은 것
    for (let more = true; more && rest.length; ) {
      more = false;
      rest = rest.filter((x) => {
        // 이웃한 조각끼리도 닿아 있으므로 실에 바로 닿은 길이를 먼저 본다
        const longest = (of: (i: number) => readonly Region[]) => rooms.map((_, i) => ({ i, d: contact(x.edges, edgesOf(of(i)), 1) })).filter((r) => r.d > 1).sort((a, b) => b.d - a.d)[0];
        const best = longest((i) => rooms[i]!) ?? longest((i) => got[i]!);
        if (!best) return true;
        got[best.i]!.push(x.region);
        return !(more = true);
      });
    }
    orphans.push(...rest.map((x) => x.region));
  }
  return { got, orphans };
}

export interface LevelOutline {
  /** 지금의 바깥 경계 */
  readonly regions: readonly Region[];
  /** 자유롭게 고치기 전 (밀고 당긴 것은 들어 있음) */
  readonly base: readonly Region[];
  /** 실마다의 도형 (넣은 순서대로) */
  readonly rooms: readonly (readonly Region[])[];
  /** 어느 실에도 닿지 않는 더한 조각 */
  readonly orphans: readonly Region[];
  /** 고친 뒤에 벽이 바뀌어 다시 봐야 하나 */
  readonly stale: boolean;
}
/** 실마다의 자동 도형에 고친 경계를 입힌다 */
export function applyOutline(line: AreaLine | undefined, rooms: readonly (readonly Region[])[]): LevelOutline {
  const base = unite(rooms.flat());
  if (!line?.add && !line?.cut) return { regions: base, base, rooms, orphans: [], stale: false };
  const add = subtract((line.add ?? []).map(regionOf), base);
  const cut = (line.cut ?? []).map(regionOf);
  const { got, orphans } = split(add, edgesOf(base), rooms);
  const less = (r: readonly Region[]) => (cut.length ? subtract(r, cut) : [...r]);
  const whole = add.length ? unite([...base, ...add]) : base;
  return { regions: less(whole), base, rooms: rooms.map((r, i) => less(got[i]!.length ? unite([...r, ...got[i]!]) : r)), orphans: less(orphans), stale: !!line.seen && !sameSeen(line.seen, seenOf(base)) };
}

/** 면적 검토에서 잡을 수 있는 변 */
export interface AreaEdge {
  readonly kind: 'outer' | 'inner' | 'line';
  readonly seg: Segment;
  /** 미는 방향 (+). 바깥 경계는 바깥쪽 */
  readonly n: Point2;
  readonly walls: readonly EdgeWall[];
  readonly line: GlobalId | null;
  /** 바깥 경계: 도형, 고리, 변의 번호 */
  readonly at?: readonly [number, number, number];
  readonly curved: boolean;
}
export function areaEdges(o: LevelOutline, records: readonly LegalEdge[]): AreaEdge[] {
  const out: AreaEdge[] = [];
  const backing = (seg: Segment) => records.filter((r) => overlap(seg, r.seg, 0.3) > 5 || (r.wall?.curved && overlap(seg, r.seg, 0.3) > gap(...seg) / 2));
  const walls = (list: readonly LegalEdge[], outer: boolean) => [...new Map(list.flatMap((r) => (r.wall && r.wall.out === outer ? [[r.wall.wall, r.wall] as const] : []))).values()];
  o.regions.forEach((region, k) =>
    ringsOf(region).forEach((ring, j) =>
      ring.forEach((a, i) => {
        const seg: Segment = [a, ring[(i + 1) % ring.length]!];
        const u = unitOf(...seg);
        const back = backing(seg);
        out.push({ kind: 'outer', seg, n: [u[1], -u[0]], walls: walls(back, true), line: null, at: [k, j, i], curved: back.some((r) => r.wall?.curved) });
      }),
    ),
  );
  const rim = out.map((e) => e.seg);
  // 안쪽 선: 두 실이 함께 쓰는 변을 한 줄로 잇는다
  let inner = o.rooms.flatMap(edgesOf).filter((e) => !onEdges(rim, middle(e)));
  while (inner.length) {
    let [a, b] = inner.shift()!;
    for (let more = true; more; ) {
      more = false;
      const u = unitOf(a, b);
      inner = inner.filter(([c, d]) => {
        if (Math.abs(crossOf(u, sub(c, a))) > 0.3 || Math.abs(crossOf(u, sub(d, a))) > 0.3) return true;
        const [s, t] = [dotOf(sub(c, a), u), dotOf(sub(d, a), u)].sort((x, y) => x - y) as [number, number];
        const L = gap(a, b);
        if (s > L + 1 || t < -1) return true;
        const from = a;
        [a, b] = [along(from, u, Math.min(0, s)), along(from, u, Math.max(L, t))];
        return !(more = true);
      });
    }
    const seg: Segment = [a, b];
    const back = backing(seg);
    const line = back.find((r) => r.line)?.line ?? null;
    const list = walls(back, false);
    const u = unitOf(a, b);
    out.push({ kind: line && !list.length ? 'line' : 'inner', seg, n: [u[1], -u[0]], walls: list, line, curved: back.some((r) => r.wall?.curved) });
  }
  return out;
}

const crossing = ([a, b]: Segment, [c, d]: Segment) => {
  const s = (p: Point2, q: Point2, r: Point2) => crossOf(sub(q, p), sub(r, p));
  return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0;
};
/** 바깥 경계의 변 하나를 나란히 민다. 꼭짓점의 수나 이음이 달라져야 하면 null */
export function pushEdge(regions: readonly Region[], [k, j, i]: readonly [number, number, number], by: number): Region[] | null {
  const all = regions.map(ringsOf);
  const ring = all[k]?.[j];
  if (!ring) return null;
  const N = ring.length;
  const at = (x: number) => ring[(i + x + N) % N]!;
  const u = unitOf(at(0), at(1));
  const from = along(at(0), [u[1], -u[0]], by);
  const meet = (p: Point2, q: Point2): Point2 | null => {
    const e = unitOf(p, q);
    const det = crossOf(u, e);
    return Math.abs(det) < 1e-3 ? null : along(from, u, crossOf(sub(p, from), e) / det);
  };
  const [a, b] = [meet(at(-1), at(0)), meet(at(2), at(1))];
  if (!a || !b) return null;
  // 세 변의 방향이 그대로이고 1 mm보다 길어야 한다
  const keeps = (p: Point2, q: Point2, p2: Point2, q2: Point2) => dotOf(sub(q2, p2), unitOf(p, q)) > 1;
  if (!keeps(at(-1), at(0), at(-1), a) || !keeps(at(0), at(1), a, b) || !keeps(at(1), at(2), b, at(2))) return null;
  const moved = ring.map((p, x) => (x === i ? a : x === (i + 1) % N ? b : p));
  const next = all.map((r, x) => (x === k ? r.map((q, y) => (y === j ? moved : q)) : r));
  const sides = next.flat().map((r) => r.map((p, x): Segment => [p, r[(x + 1) % r.length]!]));
  const flat = sides.flat();
  const fresh: Segment[] = [[at(-1), a], [a, b], [b, at(2)]];
  if (fresh.some((s) => flat.some((t) => crossing(s, t)))) return null;
  const made = next.map((r): Region => ({ outer: r[0]!, holes: r.slice(1) }));
  // 구멍이 밖으로 나가거나 도형끼리 겹치면 이음이 달라진 것
  const clean = unite(made);
  return shapeOf(clean) === shapeOf(regions) ? made : null;
}
/** 꼭짓점의 이음새: 도형마다 고리의 점 수 */
export const shapeOf = (r: readonly Region[]): string => r.map((x) => ringsOf(x).map((y) => y.length).join('+')).sort().join('/');

/** 벽마다 옮긴 거리를 더해 넣는다. null이나 0이면 자동 */
export interface ShiftInput {
  readonly wallId: GlobalId;
  readonly outer?: number | AreaBasis | null;
  readonly inner?: number | null;
}
export function mergeShifts(line: AreaLine, input: readonly ShiftInput[]): AreaLine {
  const { shifts: old, ...rest } = line;
  const map = new Map<GlobalId, AreaShift>((old ?? []).map((s) => [s.wall, s]));
  const tidy = <T extends number | AreaBasis>(v: T | null | undefined, keep: T | undefined): T | undefined => {
    if (v === undefined) return keep;
    const x = typeof v === 'number' ? (roundInput(v) as T) : v;
    return x === null || x === 0 ? undefined : x;
  };
  for (const s of input) {
    const now = map.get(s.wallId);
    const [outer, inner] = [tidy<number | AreaBasis>(s.outer, now?.outer), tidy<number>(s.inner, now?.inner)];
    if (outer === undefined && inner === undefined) map.delete(s.wallId);
    else map.set(s.wallId, { wall: s.wallId, ...(outer === undefined ? {} : { outer }), ...(inner === undefined ? {} : { inner }) });
  }
  return { ...rest, ...(map.size ? { shifts: [...map.values()] } : {}) };
}
/** 바깥 경계를 새로 정한다: 자동 경계에 더한 조각과 뺀 조각만 남긴다 */
export function withOutline(line: AreaLine, base: readonly Region[], next: readonly Region[]): AreaLine {
  const { add: _a, cut: _c, seen: _s, ...rest } = line;
  const fine = (r: readonly Point2[]) => r.map(([x, y]): Point2 => [roundInput(x), roundInput(y)]);
  const keep = (r: Region): Profile => profileOf({ outer: fine(r.outer), holes: r.holes.map(fine) });
  const [add, cut] = [subtract(next, base), subtract(base, next)];
  return { ...rest, ...(add.length ? { add: add.map(keep) } : {}), ...(cut.length ? { cut: cut.map(keep) } : {}), ...(add.length || cut.length ? { seen: seenOf(base) } : {}) };
}

/** 스케치의 닫힌 선들 → 경계. 다른 선 안에 온전히 든 것은 구멍(그 안은 다시 넣음), 닿거나 겹친 것은 합친다 */
export function regionsFromLoops(loops: readonly (readonly Point2[])[]): Region[] {
  const depth = loops.map((l, i) => loops.filter((m, j) => i !== j && polygonInside(l, m)).length);
  let out: Region[] = [];
  for (let d = 0; d <= Math.max(0, ...depth); d++) {
    const level = loops.filter((_, i) => depth[i] === d).map((outer): Region => ({ outer, holes: [] }));
    out = d % 2 ? subtract(out, level) : unite([...out, ...level]);
  }
  return out;
}
