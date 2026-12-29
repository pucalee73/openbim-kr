// 천장 (IfcCovering CEILING, 결정사항 2026-12-26 (11)): 경계선 + 유형의 레이어(위 → 아래). 밑면 = 레벨 + 천장고(baseOffset).
// 천장 속(플레넘)은 유형 맨 위의 비운 레이어(gap + variable)로, 매스가 없고 두께는 위 슬라브 밑면까지 남는 만큼이다.
// 벽에 닿지 않고 끝나는 가장자리에는 슬라브 밑면까지 막음판을 세운다. 형상은 저장하지 않는다.
import { intersect, profileOf, regionArea, regionOf, subtract, unite, type Region } from '../geometry/clip';
import { apart, boxOf, isLevel, level, range, type SlopePlane } from '../geometry/prism';
import { faceCount, type FloorTypePreset } from './floor';
import type { GlobalId } from './globalId';
import type { PartRole, Point2, Profile, WallLayer } from './types';
import { AIR, isHollow } from './types';

/** 새 천장의 천장고 (mm) */
export const CEILING_HEIGHT = 2400;
const TOL = 0.01;

/** 처음 들어 있는 천장 유형 (12-26 콜리: 천장은 각상 자리도 비운다). 플레넘의 두께는 적어 두기만 하고, 실제 값은 슬라브까지의 거리 */
const plenum = { material: '공기층', thickness: 300, part: 'interior', gap: true, variable: true } as const;
const board = { material: '석고보드', thickness: 9.5, part: 'interior' } as const;
export const CEILING_PRESETS: readonly FloorTypePreset[] = [
  { name: '천장 - 플레넘 + 각상 31 + 석고보드 9.5 × 2', layers: [plenum, { material: '각상', thickness: 31, part: 'interior', gap: true }, board, board] },
  { name: '천장 - 플레넘 + 석고보드 9.5 × 2', layers: [plenum, board, board] },
];

/** 두께가 정해진 레이어들 (플레넘을 뺀 것) */
export const fixedLayers = (layers: readonly WallLayer[]): readonly WallLayer[] => layers.filter((l) => !l.variable);
/** 플레넘을 뺀 천장의 두께 */
export const ceilingThickness = (layers: readonly WallLayer[]): number => fixedLayers(layers).reduce((n, l) => n + l.thickness, 0);

/** 천장 위의 슬라브 밑면 (절대 높이) */
export interface Underside {
  readonly region: Region;
  readonly plane: SlopePlane;
}
/** 겹치는 밑면들에서 자리마다 가장 낮은 것만 (서로 겹치지 않게 나눈다) */
export function lowestOver(region: Region, all: readonly Underside[]): Underside[] {
  const out: Underside[] = [];
  let rest: Region[] = [region];
  for (const u of [...all].sort((a, b) => range(a.region, a.plane)[0] - range(b.region, b.plane)[0])) {
    if (!rest.length) break;
    const on = intersect(rest, [u.region]);
    if (regionArea(on) < 1) continue;
    out.push(...on.map((r) => ({ region: r, plane: u.plane })));
    rest = subtract(rest, [u.region]);
  }
  return out;
}

export interface CeilingSolid {
  readonly part: PartRole;
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly profile: Profile;
  readonly z0: number;
  readonly z1: number;
  readonly lo?: SlopePlane;
  readonly hi?: SlopePlane;
}

export interface CeilingInput {
  readonly profile: Profile;
  readonly layers: readonly WallLayer[];
  /** 밑면의 절대 높이 */
  readonly base: number;
  readonly material: (l: WallLayer) => GlobalId | null;
  /** 천장판 높이에 있는 벽 솔리드와, 높이가 겹치는 옆 천장의 도형 */
  readonly walls: readonly Region[];
  readonly beside: readonly Region[];
  readonly over: readonly Underside[];
  readonly closeEdges: boolean;
  /** 노출 측면: 맨 아래 재료만의 경계 */
  readonly face?: Profile;
}

/** 천장의 솔리드들 (절대 높이) */
export function ceilingSolids(c: CeilingInput): CeilingSolid[] {
  const whole = regionOf(c.profile);
  const box = boxOf(whole);
  const near = c.walls.filter((w) => !apart(box, boxOf(w), 5));
  const cut = near.length ? subtract([whole], near) : [whole];
  const same = Math.abs(regionArea([whole]) - regionArea(cut)) < 1;
  const profiles = same ? [c.profile] : cut.map(profileOf);
  const faces = ((f) => {
    if (!f) return profiles;
    const r = regionOf(f);
    const walls = c.walls.filter((w) => !apart(boxOf(r), boxOf(w), 5));
    return walls.length ? subtract([r], walls).map(profileOf) : [f];
  })(c.face);
  const n = faceCount(fixedLayers(c.layers), true);
  const of = (l: WallLayer) => ({ part: l.part, material: c.material(l), ...(l.air ? { finish: AIR } : l.finish ? { finish: l.finish } : {}) });
  const out: CeilingSolid[] = [];
  let z = c.base;
  /** 밑에서부터 이어진 판의 윗면: 막음판은 그 위에 선다 */
  let top: number | null = null;
  for (const [i, l] of [...fixedLayers(c.layers)].reverse().entries()) {
    if (isHollow(l)) top ??= z;
    if (!l.gap) for (const profile of i < n ? faces : profiles) out.push({ ...of(l), profile, z0: z, z1: z + l.thickness });
    z += l.thickness;
  }
  top ??= z;
  const boards = c.layers.filter((l) => !isHollow(l));
  if (!c.closeEdges || !boards.length || top === c.base) return out;
  const strips = same ? edgeStrips(whole, [...near, ...c.beside], boards.reduce((n, l) => n + l.thickness, 0)) : cut.flatMap((r) => edgeStrips(r, [...near, ...c.beside], boards.reduce((n, l) => n + l.thickness, 0)));
  if (!strips.length) return out;
  const face = boards.at(-1)!;
  for (const u of c.over) {
    for (const r of intersect(strips, [u.region])) {
      const [low, high] = range(r, u.plane);
      if (low - top < 1 || regionArea([r]) < 1) continue;
      out.push({ ...of(face), profile: profileOf(r), z0: top, z1: high, ...(isLevel(u.plane) ? {} : { lo: level(top), hi: u.plane }) });
    }
  }
  return out;
}

const ringArea = (r: readonly Point2[]) => r.reduce((n, p, i) => n + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0) / 2;

/** 가장자리의 변 하나. quad(s0, s1, w) = 변을 따라 s0~s1, 안쪽으로 w(음수면 바깥으로)만큼의 네모 */
export interface RimEdge {
  readonly a: Point2;
  /** 안쪽 */
  readonly n: Point2;
  readonly L: number;
  readonly d: Point2;
  quad(s0: number, s1: number, w: number): Region;
  /** 도형들이 변을 따라 차지하는 범위 */
  spans(list: readonly Region[]): [number, number][];
}
/** 벽이나 옆 천장에 닿지 않은 범위: 바로 바깥을 살핀다 */
const PROBE = 2;
const outsideOpen = (solid: readonly Region[]) => (e: RimEdge) =>
  subtract([e.quad(0, e.L, -PROBE)], solid).flatMap((r): [number, number][] => ((s) => (regionArea([r]) < (s[1] - s[0]) * PROBE * 0.5 ? [] : [s]))(e.spans([r])[0]!));

/** 막히지 않은 가장자리(open)를 따라 안쪽으로 t만큼의 띠 */
export function edgeStrips(region: Region, solid: readonly Region[] | ((e: RimEdge) => readonly (readonly [number, number])[]), t: number): Region[] {
  const open = typeof solid === 'function' ? solid : outsideOpen(solid);
  const quads: Region[] = [];
  const add = (ring: readonly Point2[], hole: boolean) => {
    const side = ringArea(ring) > 0 !== hole ? 1 : -1; // 안쪽이 왼쪽이면 1
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < TOL) return;
      const d: Point2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const n: Point2 = [-d[1] * side, d[0] * side];
      const quad = (s0: number, s1: number, w: number): Region => {
        const at = (s: number, k: number): Point2 => [a[0] + d[0] * s + n[0] * k, a[1] + d[1] * s + n[1] * k];
        const pts = [at(s0, 0), at(s1, 0), at(s1, w), at(s0, w)];
        return { outer: ringArea(pts) > 0 ? pts : pts.reverse(), holes: [] };
      };
      const spans = (list: readonly Region[]) => list.map((r) => ((s): [number, number] => [Math.max(0, Math.min(...s)), Math.min(L, Math.max(...s))])(r.outer.map((p) => (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1])));
      for (const [s0, s1] of open({ a, n, L, d, quad, spans })) {
        if (s1 - s0 < 1) continue;
        // 모서리에서는 옆 변의 띠와 이어지게 늘인다 (넘친 부분은 아래에서 잘린다)
        quads.push(quad(s0 < 1 ? -t : s0, s1 > L - 1 ? L + t : s1, t));
      }
    });
  };
  add(region.outer, false);
  for (const h of region.holes) add(h, true);
  return quads.length ? intersect(unite(quads), [region]) : [];
}
