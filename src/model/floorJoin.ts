// 바닥과 벽이 만나는 부분 (결정사항 2026-12-26). 어느 바닥과 벽이 만나는지는 joins 관계(바닥 → 벽)로 저장하고, 모양은 여기서 푼다.
//
// - 슬라브(바닥의 구조)는 끊기지 않는다. 그 높이의 벽 구조와 외부마감을 슬라브 자리만큼 비운다
// - 바닥 마감(기포·몰탈·마루)은 벽의 구조와 외부마감에서 멈춘다
// - 벽의 내부마감은 바닥 전체 두께에서 비운다: 아래층 벽은 슬라브 밑까지, 위층 벽은 마감면 위부터
// - 마감 두께 안에서 끝나는 벽(레벨까지 올린 아래층 벽)은 슬라브 밑에서 멈춘다
// - 바닥이 기울면 벽도 조각조각 그 면을 따라 멈추고 내려온다 (마감은 마감면까지)
// - 건식벽(구조도 외부마감도 없는 벽)은 바닥 유형에서 afterWalls인 레이어(몰탈 등) 밑, 곧 슬라브나 무근 위에 서고
//   그 위의 바닥 레이어는 건식벽에서 멈춘다. 그런 레이어가 없으면 마감면 위에 선다 (결정사항 2026-12-28)
// - 익스플로드해 위아래로 맞붙은 바닥 조각들은 벽이 볼 때 한 바닥이다
// - 바닥 마감면에 세운 벽의 구조는 슬라브 윗면까지 내려온다 → 콘크리트끼리 붙는다
import { intersect, profileOf, regionArea, regionOf, subtract, unite, type Region } from '../geometry/clip';
import { apart, between, boxOf, isLevel, level, raised, range, prismVolume, subtractPrism, type Prism, type SlopePlane } from '../geometry/prism';
import { floorFacets, heightRange, isShaped, mapPoints, SAME } from './floorShape';
import { relation, type IdSource } from './factory';
import { Families, cutOf } from './family';
import { ceilingSolids, ceilingThickness, edgeStrips, lowestOver, type Underside } from './ceiling';
import { faceCount, SIDE_THICKNESS, isCeiling, isFloor, isPlate } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { arcInfo, checkProfile, loopToProfile, normalizeProfile, profileArea, profileHoleLoops, profileToLoop, type Loop, type LoopVertex } from './profile';
import type { ModelQuery } from './query';
import type { Transaction } from './store';
import type { CeilingRecipe, FloorRecipe, ModelDoc, PartRole, Point2, Profile, WallLayer } from './types';
import { AIR } from './types';
import { coreSpan, isWall, lineDepth, typeLayers, wallBand, wallBaseHeight, wallEdge, wallHeight, wallPlan, wallWidth } from './wall';
import { profileAt, wallCuts } from './wallProfile';
import { WallJoins, type WallShape, type WallSolid } from './wallJoin';

const TOL = 0.01;
/** 닿았다고 보는 높이 차 (mm) */
const TOUCH = 1;

interface Solid {
  readonly part: PartRole;
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly profile: Profile;
  /** 절대 높이 */
  readonly z0: number;
  readonly z1: number;
  /** 기운 아랫면·윗면 (둘 다 있거나 둘 다 없음). z0·z1은 그 범위 */
  readonly lo?: SlopePlane;
  readonly hi?: SlopePlane;
}
/** 경사 바닥의 조각마다: 높이 평면에 맞춘 바닥의 면들 (절대 높이) */
interface FloorFacet {
  readonly region: Region;
  readonly top: SlopePlane;
  readonly bottom: SlopePlane;
  readonly stand: SlopePlane;
  readonly slab: readonly [SlopePlane, SlopePlane] | null;
}
interface Floor {
  readonly profile: Profile;
  readonly region: Region;
  readonly layers: readonly Solid[];
  readonly top: number;
  readonly bottom: number;
  /** 건식벽이 서는 면 */
  readonly stand: number;
  /** 슬라브의 아래·위. 구조가 없으면 null */
  readonly slab: readonly [number, number] | null;
  /** 경사나 높이 점이 있으면 */
  readonly facets: readonly FloorFacet[] | null;
  /** 노출 측면: 맨 위 재료만의 도형과 높이 (없으면 null) */
  readonly face: { readonly region: Region; readonly lo: SlopePlane } | null;
  /** 옆면을 막는 판이 설 높이: 바닥 전체, 그리고 맨 위 재료 밑까지. 맨 위 재료의 레이어 수 */
  readonly rim: { readonly full: readonly Prism[]; readonly under: readonly Prism[]; readonly solids: number };
  /** 가장 높은 윗면, 가장 낮은 아랫면 (평평하면 top·bottom) */
  readonly max: number;
  readonly min: number;
}

const flat = (r: Region, p: Pick<Prism, 'lo' | 'hi'>): Pick<Solid, 'z0' | 'z1' | 'lo' | 'hi'> => {
  const [z0, z1] = [range(r, p.lo)[0], range(r, p.hi)[1]];
  return isLevel(p.lo) && isLevel(p.hi) ? { z0, z1 } : { z0, z1, lo: p.lo, hi: p.hi };
};
const asPrism = (s: Pick<Solid, 'profile' | 'z0' | 'z1' | 'lo' | 'hi'>): Prism => ({ region: regionOf(s.profile), lo: s.lo ?? level(s.z0), hi: s.hi ?? level(s.z1) });
const asSolid = (s: Solid, p: Prism): Solid => ({ part: s.part, material: s.material, ...(s.finish ? { finish: s.finish } : {}), profile: profileOf(p.region), ...flat(p.region, p) });
/** 솔리드에서 조각들을 뺀다. 안 닿으면 그대로 */
function carvePrisms(s: Solid, cuts: readonly Prism[]): Solid[] {
  const own = asPrism(s);
  let list = [own];
  for (const c of cuts) list = list.flatMap((p) => subtractPrism(p, c));
  return list.length === 1 && list[0] === own ? [s] : list.map((p) => asSolid(s, p));
}

function floorInfo(id: GlobalId, q: ModelQuery, registry: ParameterRegistry): Floor | null {
  const el = q.get(id, 'element');
  if (!isFloor(el) || !q.levelOf(id)) return null;
  const top = q.baseZ(el, registry);
  const { profile } = el.recipe;
  const region = regionOf(profile);
  const list = typeLayers(q.typeOf(id));
  const depth = [0];
  for (const l of list) depth.push(depth.at(-1)! + l.thickness);
  const bottom = top - depth.at(-1)!;
  const [s0, s1] = [list.findIndex((l) => l.part === 'structure'), list.map((l) => l.part).lastIndexOf('structure')];
  const slab = s0 < 0 ? null : ([top - depth[s1 + 1]!, top - depth[s0]!] as const);
  const after = list.findIndex((l) => l.afterWalls) + 1; // 없으면 0 = 마감 윗면
  const stand = top - depth[after]!;
  const of = (l: WallLayer) => ({ part: l.part, material: l.material ?? q.defaultMaterial(l.part), ...(l.air ? { finish: AIR } : l.finish ? { finish: l.finish } : {}) });
  const own = el.recipe.face;
  const count = faceCount(list);
  const n = own ? count : 0;
  if (!isShaped(el.recipe)) {
    const layers = list.flatMap((l, i): Solid[] => (l.gap ? [] : [{ ...of(l), profile: i < n ? own! : profile, z0: top - depth[i + 1]!, z1: top - depth[i]! }]));
    return { profile, region, layers, top, bottom, stand, slab, facets: null, face: n ? { region: regionOf(own!), lo: level(top - depth[n]!) } : null, rim: { full: [{ region, lo: level(bottom), hi: level(top) }], under: [{ region, lo: level(bottom), hi: level(top - depth[count]!) }], solids: count }, max: top, min: bottom };
  }
  // 두께가 변하는 레이어가 있으면 그 윗면까지만 기울고 아래는 평평하다
  const shapes = floorFacets(el.recipe);
  const k = list.findIndex((l) => l.variable);
  const edge = (h: SlopePlane, i: number): SlopePlane => (k >= 0 && i > k ? level(top - depth[i]!) : raised(h, top - depth[i]!));
  const layers = list.flatMap((l, i): Solid[] =>
    l.gap ? [] : i < n && shapes[0] ? [{ ...of(l), profile: own!, ...flat(regionOf(own!), { lo: edge(shapes[0].h, i + 1), hi: edge(shapes[0].h, i) }) }] : shapes.map((f) => ({ ...of(l), profile: shapes.length > 1 ? profileOf(f.region) : profile, ...flat(f.region, { lo: edge(f.h, i + 1), hi: edge(f.h, i) }) })),
  );
  const [low, high] = heightRange(shapes);
  return {
    profile, region, layers, top, bottom, stand, slab,
    facets: shapes.map((f) => ({ region: f.region, top: edge(f.h, 0), bottom: edge(f.h, list.length), stand: edge(f.h, after), slab: slab && [edge(f.h, s1 + 1), edge(f.h, s0)] })),
    face: n && shapes[0] ? { region: regionOf(own!), lo: edge(shapes[0].h, n) } : null,
    rim: { full: shapes.map((f) => ({ region: f.region, lo: edge(f.h, list.length), hi: edge(f.h, 0) })), under: shapes.map((f) => ({ region: f.region, lo: edge(f.h, list.length), hi: edge(f.h, count) })), solids: count * shapes.length },
    max: top + high,
    min: k >= 0 ? bottom : bottom + low,
  };
}

/** 솔리드에서 [z0, z1] 높이의 regions 자리를 비운다 */
function carve(s: Solid, regions: readonly Region[], z0: number, z1: number): Solid[] {
  const [lo, hi] = [Math.max(s.z0, z0), Math.min(s.z1, z1)];
  if (hi - lo < TOL) return [s];
  if (s.lo) return carvePrisms(s, regions.map((region) => ({ region, lo: level(z0), hi: level(z1) })));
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

/** 재료와 마감색이 모두 같아야 이어진 면이다 */
export const surfaceKey = (s: { readonly material?: GlobalId | null; readonly finish?: GlobalId | undefined }): string => `${s.material ?? ''}|${s.finish ?? ''}`;

const lifted = <T extends WallSolid>(s: T, dz: number): T => ({ ...s, z0: s.z0 + dz, z1: s.z1 + dz, ...(s.lo && s.hi ? { lo: raised(s.lo, dz), hi: raised(s.hi, dz) } : {}) });

/** 위아래로 맞닿은 같은 도형은 하나로 */
function merged(list: readonly Solid[]): Solid[] {
  const out: Solid[] = [];
  const key = (s: Solid) => `${s.part}|${s.material}|${s.finish ?? ''}|${JSON.stringify(s.profile)}`;
  for (const s of list) {
    const k = key(s);
    const i = out.findIndex((o) => !o.lo && !s.lo && (Math.abs(o.z1 - s.z0) < TOL || Math.abs(o.z0 - s.z1) < TOL) && key(o) === k);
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

  private stackOf: Map<GlobalId, GlobalId[]> | null = null;
  /** 경계가 같고 위아래로 맞붙은 바닥들 (자기 포함, 위부터). 익스플로드한 바닥의 조각들 */
  private stack(id: GlobalId): readonly GlobalId[] {
    if (!this.stackOf) {
      this.stackOf = new Map();
      const groups = new Map<string, { id: GlobalId; f: Floor; shape: string }[]>();
      for (const el of this.q.all('element')) {
        const f = isFloor(el) ? this.info(el.id) : null;
        if (!f || !isFloor(el)) continue;
        const { profile, ...rest } = el.recipe;
        const k = JSON.stringify(profile);
        groups.set(k, [...(groups.get(k) ?? []), { id: el.id, f, shape: f.facets ? JSON.stringify(rest) : '' }]);
      }
      for (const list of groups.values()) {
        list.sort((a, b) => b.f.top - a.f.top);
        let run: typeof list = [];
        for (const x of list) {
          const up = run.at(-1);
          const fits = up && Math.abs(up.f.bottom - x.f.top) < TOL && !(x.f.slab && run.some((r) => r.f.slab)) && run.every((r) => !r.shape || !x.shape || r.shape === x.shape);
          run = fits ? [...run, x] : [x];
          for (const r of run) this.stackOf.set(r.id, run.map((y) => y.id));
        }
      }
    }
    return this.stackOf.get(id) ?? [id];
  }

  /** 맞붙은 조각들을 한 바닥으로 */
  private whole(id: GlobalId): Floor | null {
    const list = this.stack(id).flatMap((x) => this.info(x) ?? []);
    const first = list[0];
    if (!first || list.length < 2) return first ?? null;
    const last = list.at(-1)!;
    const slab = list.find((f) => f.slab)?.slab ?? null;
    const shaped = list.find((f) => f.facets);
    // 가장 아래에서 afterWalls인 조각이 정한다. 없으면 맨 위 조각의 윗면
    const low = [...list].reverse().find((f) => f.stand < f.top - TOL) ?? first;
    const facet = (f: Floor, i: number): Omit<FloorFacet, 'region'> => f.facets?.[i] ?? { top: level(f.top), bottom: level(f.bottom), stand: level(f.stand), slab: f.slab && [level(f.slab[0]), level(f.slab[1])] };
    return {
      ...first, bottom: last.bottom, stand: low.stand, slab,
      layers: list.flatMap((f) => f.layers),
      facets: shaped ? shaped.facets!.map((c, i) => ({ region: c.region, top: facet(first, i).top, bottom: facet(last, i).bottom, stand: facet(low, i).stand, slab: list.map((f) => facet(f, i).slab).find((s) => s) ?? null })) : null,
      max: Math.max(...list.map((f) => f.max)),
      min: Math.min(...list.map((f) => f.min)),
    };
  }

  /** 벽이나 바닥의 솔리드들 (높이는 요소의 기준면에서). 만들 수 없으면 null */
  shape(id: GlobalId): WallShape | null {
    if (isCeiling(this.q.get(id, 'element'))) return this.ceiling(id);
    return isFloor(this.q.get(id, 'element')) ? this.floor(id) : this.wall(id);
  }

  private wall(id: GlobalId): WallShape | null {
    let s = this.walls.get(id);
    if (s === undefined) this.walls.set(id, (s = this.buildWall(id)));
    return s;
  }

  /** 문·창 자리를 뚫는다 */
  private buildWall(id: GlobalId): WallShape | null {
    const s = this.profiled(id, this.wallOnFloors(id));
    const cuts = s ? Families.of(this.q, this.registry).openings(id) : [];
    if (!s || !cuts.length) return s;
    const base = this.q.baseZ(this.q.get(id, 'element')!, this.registry);
    const whole: Solid[] = s.solids.map((x) => lifted(x, base));
    let list = whole;
    // 바닥 속까지 내려간 건식벽: 문턱 아래도 비워 바닥 마감이 지나간다
    const under = (z: number) => (z <= base + TOUCH && this.dry(id) ? -1e6 : z);
    for (const c of cuts) list = list.flatMap((x) => carve(x, [cutOf(c, x.part).region], under(cutOf(c, x.part).z0), cutOf(c, x.part).z1));
    // 막는 판은 뚫은 뒤에: 벽의 몸이 있는 높이까지, 다른 문·창의 자리는 비우고
    const boards = cuts.flatMap((c) => {
      const o = c.lining;
      if (o?.owner !== id) return [];
      return o.boards.flatMap((b): Solid[] => {
        const box = boxOf(b.region);
        const beside = whole.filter((x) => !apart(box, boxOf(regionOf(x.profile)), o.thickness + 1));
        const own = beside.length ? beside : whole;
        const [z0, z1] = [Math.max(under(b.z0), Math.min(...own.map((x) => x.z0))), Math.min(b.z1, Math.max(...own.map((x) => x.z1)))];
        if (z1 - z0 < TOL) return [];
        let mine: Solid[] = [{ part: 'interior', material: o.material, ...(o.finish ? { finish: o.finish } : {}), profile: profileOf(b.region), z0, z1 }];
        for (const x of cuts) if (x.id !== c.id) mine = mine.flatMap((s) => carve(s, [cutOf(x, 'interior').region], under(cutOf(x, 'interior').z0), cutOf(x, 'interior').z1));
        return this.trimmed(id, mine, base);
      });
    });
    for (const d of cuts.flatMap((c) => c.deep)) list = list.flatMap((x) => (x.part === d.part ? carve(x, [d.region], under(d.z0), d.z1) : [x]));
    return { solids: merged([...list, ...boards]).map((x): WallSolid => lifted(x, -base)), seams: s.seams };
  }

  /** 고친 벽 프로파일 밖을 비운다 */
  private profiled(id: GlobalId, s: WallShape | null): WallShape | null {
    const el = this.q.get(id, 'element');
    if (!s || !isWall(el) || !el.recipe.profile) return s;
    const base = this.q.baseZ(el, this.registry);
    const list = this.trimmed(id, s.solids.map((x) => lifted(x, base)), base);
    return { solids: merged(list).map((x): WallSolid => lifted(x, -base)), seams: s.seams };
  }
  /** 솔리드들에서 벽 프로파일 밖을 뺀다 (절대 높이) */
  private trimmed(id: GlobalId, solids: readonly Solid[], base: number): Solid[] {
    const el = this.q.get(id, 'element');
    let list = [...solids];
    if (!isWall(el) || !el.recipe.profile) return list;
    const cuts = wallCuts(el.recipe.line, profileAt(el.recipe.profile, wallBaseHeight(el, this.q, this.registry)), base);
    // 반듯한 자리부터: 문·창처럼 높이로 나눠 비운다
    const even = (c: Prism) => isLevel(c.lo) && isLevel(c.hi);
    for (const c of cuts.filter(even)) list = list.flatMap((x) => carve(x, [c.region], c.lo[2], c.hi[2]));
    const slanted = cuts.filter((c) => !even(c));
    if (slanted.length) list = list.flatMap((x) => carvePrisms(x, slanted));
    return list;
  }

  /** 건식벽인가: 구조와 외부마감이 없고, 익스플로드한 구조 벽의 마감 조각도 아닌 벽 */
  private dry(id: GlobalId): boolean {
    const own = (x: GlobalId) => typeLayers(this.q.typeOf(x));
    const layers = own(id);
    return layers.length > 0 && !layers.some((l) => l.part === 'structure' || l.part === 'exterior') && !WallJoins.of(this.q, this.registry).mates(id).some((m) => own(m.id).some((l) => l.part === 'structure'));
  }

  private wallOnFloors(id: GlobalId): WallShape | null {
    const raw = WallJoins.of(this.q, this.registry).shape(id);
    const floors = [...new Set(this.q.relatingOf('joins', id).filter((x) => isFloor(this.q.get(x, 'element'))).map((x) => this.stack(x)[0]!))].flatMap((x) => this.whole(x) ?? []);
    if (!raw || !floors.length) return raw;
    const base = this.q.baseZ(this.q.get(id, 'element')!, this.registry);
    let list: Solid[] = raw.solids.map((s) => ({ ...s, z0: s.z0 + base, z1: s.z1 + base }));
    const dry = this.dry(id);
    // 바닥 마감 위에 선 구조를 슬라브까지, 건식벽을 서는 면까지 내린다
    const top = base + Math.max(...raw.solids.map((x) => x.z1));
    let low = base;
    for (const f of floors) {
      // 벽이 노출 측면으로 내민 재료에만 걸쳐 있으면 바닥 위에 선 것이 아니다
      if (f.face && !raw.solids.some((s) => regionArea(intersect([regionOf(s.profile)], [f.region])) > 1)) continue;
      const to = dry ? f.stand : f.slab ? f.slab[1] : f.bottom;
      if (base > f.max + TOUCH || base < (f.facets ? f.min : dry ? to - TOL : to + TOL)) continue;
      low = Math.min(low, f.facets ? f.min : to);
      if (f.facets) {
        // 구조는 기운 슬라브 윗면에, 마감과 칸막이는 기운 마감면에 닿게
        for (const c of f.facets) {
          list = list.flatMap((s) => {
            if (s.part === 'exterior' || Math.abs(s.z0 - base) > TOL) return [s];
            const own = asPrism(s);
            const on = intersect([own.region], [c.region]);
            if (regionArea(on) < 1) return [s];
            const lo = dry ? c.stand : s.part === 'structure' ? (c.slab?.[1] ?? c.bottom) : c.top;
            return [...subtract([own.region], [c.region]).map((region) => asSolid(s, { ...own, region })), ...between(on, [lo], [own.hi]).map((p) => asSolid(s, p))];
          });
        }
        continue;
      }
      if (base - to < TOL) continue;
      list = list.flatMap((s) => {
        if ((!dry && s.part !== 'structure') || Math.abs(s.z0 - base) > TOL) return [s];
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
        if (f.facets) {
          const ends = top <= f.max + TOUCH;
          return carvePrisms(s, f.facets.flatMap((c): Prism[] => (hard ? (c.slab ? [{ region: c.region, lo: c.slab[0], hi: ends ? level(top + f.max + 1e6) : c.slab[1] }] : []) : [{ region: c.region, lo: c.bottom, hi: ends ? level(top + f.max + 1e6) : dry ? c.stand : c.top }])));
        }
        const range = hard && f.slab ? ([f.slab[0], top > f.top + TOUCH ? f.slab[1] : f.top] as const) : hard ? null : ([f.bottom, dry && top > f.top + TOUCH ? f.stand : f.top] as const);
        return range ? carve(s, [f.region], ...range) : [s];
      });
    }
    // 노출 측면으로 내민 재료 밑에 세운 벽은 그 밑에서 멈춘다. 바닥보다 높이 올라가는 벽은 바닥 재료가 멈춘다
    for (const f of floors) {
      if (!f.face || top > f.max + TOUCH) continue;
      const out = subtract([f.face.region], [f.region]);
      const { lo } = f.face;
      if (regionArea(out) > 1) list = list.flatMap((s) => (dry || s.part !== 'structure' ? carvePrisms(s, out.map((region): Prism => ({ region, lo, hi: level(f.max + 1e6) }))) : [s]));
    }
    const solids = merged(list).map((s): WallSolid => lifted(s, -base));
    return solids.length ? { solids, seams: raw.seams.map((s) => (s.z0 < TOL ? { ...s, z0: low - base } : s)) } : raw;
  }

  private boxes: { id: GlobalId; box: ReturnType<typeof boxOf>; z0: number; z1: number }[] | null = null;
  private wallBoxes() {
    return (this.boxes ??= this.q.all('element').filter(isWall).flatMap((el) => {
      const w = wallPlan(el, this.q, this.registry);
      const band = this.q.levelOf(el.id) && wallBand(w, 0, wallWidth(w.layers));
      const z0 = band ? this.q.baseZ(el, this.registry) : 0;
      return band ? [{ id: el.id, box: boxOf(regionOf(band)), z0, z1: z0 + wallHeight(el, this.q, this.registry) }] : [];
    }));
  }

  /**
   * 벽과 만나지 않는 옆면 막기 (콜리, 결정사항 2026-12-30): 맨 위 재료는 두고, 그 밑을 안으로 들인 자리에 내부마감의 기본 재료로 판을 세운다.
   * 벽이 붙은 자리, 높이가 겹치는 옆 바닥이 닿은 자리에는 없다. 노출 측면을 따로 그린 바닥은 그대로 둔다
   */
  private closedSides(id: GlobalId, f: Floor): readonly Solid[] {
    const s = this.openSides(id, f);
    if (!s) return f.layers;
    const material = this.q.defaultMaterial('interior');
    const inner = f.layers.flatMap((l, i) => {
      if (i < s.keep) return [l];
      return subtract([regionOf(l.profile)], s.strips).map((r): Solid => ({ ...l, profile: profileOf(r), ...(l.lo && l.hi ? flat(r, { lo: l.lo, hi: l.hi }) : {}) }));
    });
    const boards = s.rims.flatMap((p) => intersect(s.strips, [p.region]).filter((r) => regionArea([r]) > 1).map((r): Solid => ({ part: 'interior', material, profile: profileOf(r), ...flat(r, p) })));
    return [...inner, ...boards];
  }

  /** 막은 옆면이 있는가 */
  hasSides(id: GlobalId): boolean {
    const f = this.info(id);
    return !!f && !!this.openSides(id, f);
  }

  /**
   * 막은 옆면을 벽으로 나눌 때: 변마다의 선(왼쪽이 바깥, 경계선 위), 아래와 위(바닥 윗면에서), 판만큼 들인 나머지 재료의 경계.
   * 기운 바닥, 휜 변이 있는 바닥, 들이면 나뉘는 바닥은 부호로 알린다. 막은 옆면이 없으면 null
   */
  sidesAsWalls(id: GlobalId): { lines: { a: Point2; b: Point2; corners: readonly [boolean, boolean] }[]; z0: number; z1: number; inner: Profile; top: boolean } | 'shaped' | 'arc' | 'split' | null {
    const f = this.info(id);
    const s = f && this.openSides(id, f);
    if (!f || !s) return null;
    if (f.facets) return 'shaped';
    if (f.profile.arcs?.length || f.profile.holes?.some((h) => h.arcs?.length)) return 'arc';
    const left = subtract([f.region], s.strips);
    if (left.length !== 1) return 'split';
    const ends = s.spans.map((x) => [x.a, x.b] as const);
    const corner = (p: Point2, i: number) => ends.some((e, j) => j !== i && e.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1));
    const lines = s.spans.map((x, i) => {
      const [p, q] = x.d[0] * x.n[1] - x.d[1] * x.n[0] > 0 ? [x.b, x.a] : [x.a, x.b]; // 안쪽이 왼쪽이면 거꾸로
      return { a: p, b: q, corners: [corner(p, i), corner(q, i)] as const };
    });
    const [rim] = s.rims;
    return { lines, z0: rim!.lo[2] - f.top, z1: rim!.hi[2] - f.top, inner: profileOf(left[0]!), top: s.keep > 0 };
  }

  private openSides(id: GlobalId, f: Floor): { strips: Region[]; spans: { a: Point2; b: Point2; d: Point2; n: Point2 }[]; keep: number; rims: readonly Prism[] } | null {
    const el = this.q.get(id, 'element');
    if (!isFloor(el) || el.recipe.face || this.registry.valueOf(el.params, 'closeSides') !== true) return null;
    const stack = this.stack(id);
    const first = stack[0] === id; // 익스플로드한 아래 조각은 맨 위 재료가 없다
    const keep = first ? f.rim.solids : 0;
    const rims = first ? f.rim.under : f.rim.full;
    if (!rims.some((p) => range(p.region, p.hi)[1] - range(p.region, p.lo)[0] > 1)) return null;
    const box = boxOf(f.region);
    // 겹쳐 만난 벽(joins)뿐 아니라 마감면까지만 그린 바닥에 맞닿은 벽도
    const walls = this.wallBoxes().flatMap(({ id: w, box: b, z0, z1 }) => {
      const x = this.q.get(w, 'element');
      if (apart(box, b, 5) || z1 < f.min - TOUCH || z0 > f.max + TOUCH || !isWall(x)) return [];
      const shape = WallJoins.of(this.q, this.registry).shape(w);
      if (!shape) return [];
      const { a, b: e, mid } = x.recipe.line;
      const L = Math.hypot(e[0] - a[0], e[1] - a[1]);
      const dry = this.dry(w);
      const of = (list: typeof shape.solids) => unite(list.map((s) => regionOf(s.profile)));
      // 벽의 내부마감은 바닥 두께에서 비므로 바닥의 옆면을 가리지 못한다
      return [{ dry, d: mid ? null : ([(e[0] - a[0]) / L, (e[1] - a[1]) / L] as Point2), regions: of(shape.solids), hard: of(shape.solids.filter((s) => dry || s.part === 'structure' || s.part === 'exterior')) }];
    });
    const beside = this.q.all('element').flatMap((x) => {
      const o = isFloor(x) && !stack.includes(x.id) ? this.info(x.id) : null;
      return o && Math.min(o.max, f.max) - Math.max(o.min, f.min) > (f.max - f.min) / 2 && !apart(box, boxOf(o.region), 5) ? [o.region] : [];
    });
    const all = walls.flatMap((w) => w.hard);
    const spans: { a: Point2; b: Point2; d: Point2; n: Point2 }[] = [];
    const strips = edgeStrips(f.region, (e) => {
      // 구조가 있는 벽은 어느 방향이든, 칸막이는 변과 나란할 때만 옆면을 가린다 (칸막이의 끝이 닿은 것은 막힌 것이 아니다)
      const along = (w: (typeof walls)[number]) => !w.d || Math.abs(w.d[0] * e.d[0] + w.d[1] * e.d[1]) > 0.999;
      const by = walls.filter((w) => !w.dry || along(w));
      const on = (list: readonly Region[], w: number) => {
        const quad = e.quad(0, e.L, w);
        const near = list.filter((r) => !apart(boxOf(quad), boxOf(r), 1));
        return near.length ? e.spans(intersect([quad], unite(near)).filter((r) => regionArea([r]) > 1)) : [];
      };
      const shut = [...on([...beside, ...by.flatMap((w) => (along(w) ? w.regions : w.hard))], -3), ...on(by.flatMap((w) => w.hard), 3)].sort((p, q) => p[0] - q[0]);
      let open: [number, number][] = [[0, e.L]];
      for (const [s0, s1] of shut) open = open.flatMap(([p, q]): [number, number][] => (s1 <= p || s0 >= q ? [[p, q]] : ([[p, s0], [s1, q]] as [number, number][]).filter(([x, y]) => y - x > 5)));
      // 모서리에서 옆 변의 벽이 차지한 만큼
      for (const [s0, s1] of on(all, 3)) open = open.map(([p, q]): [number, number] => [p < 5 && s0 < 5 ? Math.max(p, s1) : p, q > e.L - 5 && s1 > e.L - 5 ? Math.min(q, s0) : q]).filter(([p, q]) => q - p > 5);
      const at = (s: number): Point2 => [e.a[0] + e.d[0] * s, e.a[1] + e.d[1] * s];
      for (const [p, q] of open) spans.push({ a: at(p), b: at(q), d: e.d, n: e.n });
      return open;
    }, SIDE_THICKNESS);
    return strips.length ? { strips, spans, keep, rims } : null;
  }

  private floor(id: GlobalId): WallShape | null {
    let s = this.shapes.get(id);
    if (s !== undefined) return s;
    const f = this.info(id);
    if (!f) s = null;
    else {
      const stops = this.partners(id).flatMap((w) => {
        const el = this.q.get(w, 'element');
        if (!isWall(el)) return [];
        const base = this.q.baseZ(el, this.registry);
        return (this.wall(w)?.solids ?? []).filter((x) => this.dry(w) || x.part === 'structure' || x.part === 'exterior').map((x) => lifted(x, base));
      });
      const solids = this.closedSides(id, f).flatMap((l) => {
        let list: Solid[] = [l];
        if (l.part === 'structure') return list;
        if (l.lo || stops.some((w) => w.lo)) return carvePrisms(l, stops.map(asPrism));
        // 같은 높이 범위의 벽들은 한 번에 뺀다 (벽이 많은 넓은 바닥)
        const groups = new Map<string, { z0: number; z1: number; regions: Region[] }>();
        for (const w of stops) {
          const [z0, z1] = [Math.max(l.z0, w.z0), Math.min(l.z1, w.z1)];
          if (z1 - z0 < TOL) continue;
          const k = `${z0.toFixed(2)}|${z1.toFixed(2)}`;
          const g = groups.get(k) ?? { z0, z1, regions: [] };
          groups.set(k, g);
          g.regions.push(regionOf(w.profile));
        }
        for (const g of groups.values()) list = list.flatMap((x) => carve(x, g.regions, g.z0, g.z1));
        return list;
      });
      s = { solids: merged(solids).map((x) => lifted(x, -f.top)), seams: [] };
    }
    this.shapes.set(id, s);
    return s;
  }

  // ── 천장 ──
  private readonly over = new Map<GlobalId, Underside[]>();
  /** 천장 위의 슬라브 밑면들 (자리마다 가장 낮은 것, 절대 높이). 위에 바닥이 없는 자리는 빠진다 */
  undersides(id: GlobalId): Underside[] {
    let out = this.over.get(id);
    if (out) return out;
    const el = this.q.get(id, 'element');
    if (!isCeiling(el) || !this.q.levelOf(id)) return [];
    const base = this.q.baseZ(el, this.registry);
    const region = regionOf(el.recipe.profile);
    const box = boxOf(region);
    const all = this.q.all('element').flatMap((x): Underside[] => {
      if (!isFloor(x) || this.stack(x.id)[0] !== x.id) return [];
      const f = this.whole(x.id);
      if (!f || f.max < base + TOUCH || apart(box, boxOf(f.region))) return [];
      return f.facets ? f.facets.map((c) => ({ region: c.region, plane: c.bottom })) : [{ region: f.region, plane: level(f.bottom) }];
    });
    this.over.set(id, (out = lowestOver(region, all)));
    return out;
  }

  /** 플레넘의 두께: 천장 윗면에서 슬라브 밑면까지의 가장 작은 값과 큰 값. 위에 바닥이 없으면 null. 음수면 천장이 슬라브를 뚫은 것 */
  plenum(id: GlobalId): { min: number; max: number; /** 위에 바닥이 없는 자리가 있음 */ open: boolean } | null {
    const el = this.q.get(id, 'element');
    const over = this.undersides(id);
    if (!isCeiling(el) || !over.length) return null;
    const top = this.q.baseZ(el, this.registry) + ceilingThickness(typeLayers(this.q.typeOf(id)));
    const zs = over.flatMap((u) => range(u.region, u.plane));
    const all = regionArea([regionOf(el.recipe.profile)]);
    return { min: Math.min(...zs) - top, max: Math.max(...zs) - top, open: all - regionArea(over.map((u) => u.region)) > all * 1e-4 };
  }

  private ceiling(id: GlobalId): WallShape | null {
    let s = this.shapes.get(id);
    if (s !== undefined) return s;
    const el = this.q.get(id, 'element');
    if (!isCeiling(el) || !this.q.levelOf(id)) s = null;
    else {
      const layers = typeLayers(this.q.typeOf(id));
      const span = (x: typeof el) => ((z) => [z, z + ceilingThickness(typeLayers(this.q.typeOf(x.id)))] as const)(this.q.baseZ(x, this.registry));
      const [base, top] = span(el);
      const box = boxOf(regionOf(el.recipe.profile));
      const walls = this.q.relatedOf('joins', id).flatMap((w) => {
        const b = this.q.baseZ(this.q.get(w, 'element')!, this.registry);
        return (this.wall(w)?.solids ?? []).filter((x) => x.z0 + b < top - TOL && x.z1 + b > base + TOL).map((x) => regionOf(x.profile));
      });
      const beside = this.q.all('element').flatMap((x) => {
        if (!isCeiling(x) || x.id === id || !this.q.levelOf(x.id)) return [];
        const [z0, z1] = span(x);
        const r = regionOf(x.recipe.profile);
        return z0 < top - TOL && z1 > base + TOL && !apart(box, boxOf(r), 5) ? [r] : [];
      });
      const closeEdges = this.registry.valueOf(el.params, 'closeEdges') === true;
      const list = ceilingSolids({ profile: el.recipe.profile, layers, base, walls, beside, closeEdges, over: closeEdges ? this.undersides(id) : [], material: (l) => l.material ?? this.q.defaultMaterial(l.part), ...(el.recipe.face ? { face: el.recipe.face } : {}) });
      s = { solids: merged(list).map((x) => lifted(x, -base)), seams: [] };
    }
    this.shapes.set(id, s);
    return s;
  }

  /** 맞물린 상대(벽이면 바닥들, 바닥이면 벽들) */
  partners(id: GlobalId): GlobalId[] {
    if (isCeiling(this.q.get(id, 'element'))) return [];
    if (isFloor(this.q.get(id, 'element'))) return [...new Set(this.stack(id).flatMap((x) => this.q.relatedOf('joins', x)))];
    return [...new Set(this.q.relatingOf('joins', id).filter((x) => isFloor(this.q.get(x, 'element'))).flatMap((x) => this.stack(x)))];
  }

  /** 기운 면이 있어 조각으로 그려야 하는 요소인가 (맞물린 상대가 기울어도) */
  sloped(id: GlobalId): boolean {
    const own = (x: GlobalId) => !!this.shape(x)?.solids.some((s) => s.lo);
    return own(id) || this.partners(id).some(own);
  }

  /** 그 레벨 바닥들의 윗면에서 가장 낮은 높이 (limit보다 낮은 바닥은 빼고). 없으면 Infinity */
  lowestTop(levelId: GlobalId, limit: number): number {
    return Math.min(...this.q.elementsOn(levelId).flatMap((el) => {
      const f = isFloor(el) ? this.whole(el.id) : null;
      const z = f && (f.facets ? Math.min(...f.facets.map((c) => range(c.region, c.top)[0])) : f.top);
      return z !== null && z >= limit ? [z] : [];
    }));
  }

  /** 벽에 잘리기 전 바닥의 체적: 구멍을 메우고 두께는 그대로 */
  grossVolume(id: GlobalId): number {
    const f = this.info(id);
    if (!f) return 0;
    const net = Math.abs(profileArea(f.profile));
    const all = Math.abs(profileArea({ outer: f.profile.outer, ...(f.profile.arcs ? { arcs: f.profile.arcs } : {}) }));
    const own = (this.q.get(id, 'element') as { recipe: FloorRecipe }).recipe.face;
    const n = own ? faceCount(typeLayers(this.q.typeOf(id))) : 0;
    const more = n ? (Math.abs(profileArea({ outer: own!.outer, ...(own!.arcs ? { arcs: own!.arcs } : {}) })) - all) * wallWidth(typeLayers(this.q.typeOf(id)).slice(0, n)) : 0;
    if (!f.facets) return all * (f.top - f.bottom) + more;
    return f.facets.reduce((n, c) => n + prismVolume({ region: c.region, lo: c.bottom, hi: c.top }), 0) + (all - net) * (f.top - f.bottom) + more;
  }

  /** 조각들 (절대 높이, 재료와 마감색마다. 열쇠 = surfaceKey). 필터에 보이는 구분만 */
  prisms(id: GlobalId, want: (p: PartRole) => boolean = () => true): Map<string, { readonly material: GlobalId | null; readonly finish?: GlobalId; readonly prisms: Prism[] }> {
    const base = this.q.baseZ(this.q.get(id, 'element')!, this.registry);
    const out: ReturnType<FloorJoins['prisms']> = new Map();
    for (const s of this.shape(id)?.solids ?? []) {
      if (!want(s.part)) continue;
      const k = surfaceKey(s);
      const g = out.get(k) ?? { material: s.material, ...(s.finish ? { finish: s.finish } : {}), prisms: [] };
      out.set(k, g);
      g.prisms.push(asPrism(lifted(s, base)));
    }
    return out;
  }

  /** 맞물린 상대의 가로 모서리들 (재료와 마감색(surfaceKey) → 선분들, 절대 좌표): 같은 재료·색의 모서리가 겹친 자리는 이어진 면이라 그리지 않는다 */
  partnerEdges(id: GlobalId): Map<string, number[]> {
    const out = new Map<string, number[]>();
    for (const x of this.partners(id)) {
      const base = this.q.baseZ(this.q.get(x, 'element')!, this.registry);
      for (const s of this.shape(x)?.solids ?? []) {
        if (!s.material) continue;
        const list = out.get(surfaceKey(s)) ?? [];
        out.set(surfaceKey(s), list);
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
    if (!core.length && joins.mates(el.id).some((m) => joins.shape(m.id)?.solids.some((s) => s.part === 'structure'))) return []; // 익스플로드한 마감: 구조 조각이 대신한다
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

/** 그 높이의 벽들로 둘러싸인 방 가운데 점이 든 것: 벽의 마감면을 따라 간 경계와 안의 구멍(떨어져 선 벽). 없으면 null */
export function roomAt(q: ModelQuery, registry: ParameterRegistry, p: Point2, z: number): { outer: Loop; holes: Loop[] } | null {
  const joins = FloorJoins.of(q, registry);
  const profiles = q.all('element').filter(isWall).flatMap((el) => {
    const base = q.levelOf(el.id) ? q.baseZ(el, registry) : Infinity;
    return (joins.shape(el.id)?.solids ?? []).filter((s) => s.z0 + base < z && s.z1 + base > z).map((s) => s.profile);
  });
  const solid = unite(profiles.map(regionOf));
  const inside = (ring: readonly Point2[]) => ring.reduce((c, a, i) => ((b) => (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !c : c))(ring[(i + 1) % ring.length]!), false);
  // 점을 품은 가장 작은 안마당
  const yard = solid.flatMap((r) => r.holes).filter(inside).sort((a, b) => regionArea([{ outer: a, holes: [] }]) - regionArea([{ outer: b, holes: [] }]))[0];
  if (!yard) return null;
  const room = subtract([{ outer: yard, holes: [] }], solid).find((r) => inside(r.outer) && !r.holes.some(inside));
  if (!room) return null;
  const circles = profiles.flatMap((f) => profileToLoop(f).flatMap((v, i, l) => (v[2] ? [arcInfo(v, l[(i + 1) % l.length]!, v[2])] : [])));
  const snapTo = profiles.flatMap((f) => f.outer);
  const loop = (ring: readonly Point2[]) => rounded(ring.map((a): Point2 => snapTo.find((s) => Math.hypot(s[0] - a[0], s[1] - a[1]) < 0.02) ?? a), circles);
  return { outer: loop(room.outer), holes: room.holes.map(loop) };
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
const offLine = (l: { p: Point2; d: Point2 }, x: Point2 | LoopVertex) => (x[1]! - l.p[1]) * l.d[0] - (x[0]! - l.p[0]) * l.d[1];

/** 벽을 옮겼을 때: 벽의 면(전체와 구조의 안팎)에 놓인 바닥과 천장의 경계가 따라간다. 바뀐 바닥 → 새 레시피 (높이 점도 함께) */
export function movedFloors(before: ModelQuery, after: ModelQuery, registry: ParameterRegistry, skip: ReadonlySet<GlobalId>): Map<GlobalId, FloorRecipe | CeilingRecipe> {
  const out = new Map<GlobalId, FloorRecipe | CeilingRecipe>();
  const joins = WallJoins.of(before, registry);
  for (const el of before.all('element')) {
    if (!isPlate(el) || skip.has(el.id)) continue;
    const faces = before.relatedOf('joins', el.id).flatMap((id): Face[] => {
      const [a, b] = [before.get(id, 'element'), after.get(id, 'element')];
      if (!isWall(a) || !isWall(b) || a === b) return [];
      const [pa, pb] = [wallPlan(a, before, registry), wallPlan(b, after, registry)];
      // 익스플로드한 마감만 옮기면, 남은 조각이 물고 있는 면의 경계는 그대로 둔다
      const left = (typeLayers(before.typeOf(id)).some((l) => l.part === 'structure') ? [] : joins.mates(id)).filter((m) => before.get(m.id, 'element') === after.get(m.id, 'element')).map((m) => ({ shift: m.shift, ...wallPlan(before.get(m.id, 'element') as typeof a, before, registry) }));
      const held = (d: number) => {
        const o = (pa.flipped ? -1 : 1) * (lineDepth(pa) - d);
        return left.some((m) => ((x) => x > -0.05 && x < wallWidth(m.layers) + 0.05)(lineDepth(m) - (m.flipped ? -1 : 1) * (o - m.shift)));
      };
      return [...new Set([0, ...coreSpan(pa.layers), wallWidth(pa.layers)])].filter((d) => !held(d)).flatMap((d): Face[] => {
        const [x, y] = [wallEdge(pa, d), wallEdge(pb, d)];
        if (!x || !y) return [];
        const [from, to] = [curveOf(x), curveOf(y)];
        if ('c' in from) return 'c' in to ? [{ from, ends: [[x[0]![0], x[0]![1]], [x[1]![0], x[1]![1]]], move: [to.c[0] - from.c[0], to.c[1] - from.c[1]] }] : [];
        const off = offLine(from, y[0]!);
        return [{ from, ends: [[x[0]![0], x[0]![1]], [x[1]![0], x[1]![1]]], move: [-from.d[1] * off, from.d[0] * off] }];
      });
    });
    if (!faces.some((f) => Math.hypot(...f.move) > 1e-6)) continue;
    const moved = (p: Profile) => {
      const rings = [profileToLoop(p), ...profileHoleLoops(p)].map((l) => movedRing(l, faces));
      if (rings.every((r) => !r)) return null;
      const loops = [profileToLoop(p), ...profileHoleLoops(p)].map((l, i) => loopToProfile(rings[i]?.loop ?? l));
      const input = (r: Profile) => ({ profile: r.outer, ...(r.arcs ? { arcs: r.arcs } : {}) });
      const next = normalizeProfile(loops[0]!.outer, loops[0]!.arcs, loops.slice(1).map(input));
      return checkProfile(next).length ? null : { next, rings }; // 모양이 깨지면 그대로 둔다
    };
    const own = moved(el.recipe.profile);
    if (!own) continue;
    const { next, rings } = own;
    const face = el.recipe.face && { face: moved(el.recipe.face)?.next ?? el.recipe.face };
    if (isCeiling(el)) out.set(el.id, { kind: 'ceiling', profile: next, ...face });
    else out.set(el.id, mapPoints({ ...el.recipe, ...face }, next, (at) => rings.reduce<Point2 | null>((r, x) => r ?? x?.move(at) ?? null, null) ?? at));
  }
  return out;
}

function movedRing(loop: Loop, faces: readonly Face[]): { loop: Loop; /** 경계 위의 점이 옮겨 갈 자리 */ move(p: Point2): Point2 | null } | null {
  const n = loop.length;
  const edges = loop.map((v, i) => {
    const w = loop[(i + 1) % n]!;
    const cur = curveOf([v, w]);
    const f = faces.find(({ from, ends }) => {
      if ('c' in cur) return 'c' in from && Math.abs(cur.r - from.r) < 0.5 && Math.hypot(cur.c[0] - from.c[0], cur.c[1] - from.c[1]) < 0.5;
      if ('c' in from || Math.abs(offLine(from, v)) > 0.5 || Math.abs(offLine(from, w)) > 0.5) return false;
      const t = (x: Point2 | LoopVertex) => (x[0]! - from.p[0]) * from.d[0] + (x[1]! - from.p[1]) * from.d[1];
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
  const next = loop.flatMap((v, i): LoopVertex[] => {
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
  });  return {
    loop: next,
    move: (p) => {
      const i = loop.findIndex((v) => Math.hypot(v[0] - p[0], v[1] - p[1]) < SAME);
      if (i >= 0) return nodes[i]![0];
      const k = loop.findIndex((v, j) => !v[2] && segmentDistance(p, v, loop[(j + 1) % n]!) < SAME);
      return k < 0 ? null : [p[0] + edges[k]!.m[0], p[1] + edges[k]!.m[1]];
    },
  };
}

const segmentDistance = (p: Point2, a: Point2 | LoopVertex, b: Point2 | LoopVertex) => {
  const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]!) * dx + (p[1] - a[1]!) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0]! - dx * t, p[1] - a[1]! - dy * t);
};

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

/** 겹치거나 2 mm 안에 있는가 */
function near(a: Region, b: Region): boolean {
  if (regionArea(intersect([a], [b])) > 1) return true;
  const ends = (r: Region) => [r.outer, ...r.holes].flatMap((l) => l.map((p, i) => [p, l[(i + 1) % l.length]!] as const));
  const [ea, eb] = [ends(a), ends(b)];
  const close = (ps: typeof ea, es: typeof eb) => ps.some(([p]) => es.some(([s, e]) => segmentDistance(p, s, e) < 2));
  return close(ea, eb) || close(eb, ea);
}

/** 명령이 건드린 바닥·천장과 벽의 맞물림 관계를 맞춘다. syncWallJoins 다음에 부른다 */
export function syncFloorJoins(tx: Transaction, registry: ParameterRegistry, newId: IdSource): void {
  const patches = tx.patches();
  if (!patches.length) return;
  const q = tx.query();
  const floors = q.all('element').filter(isPlate);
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
    const ceiling = isCeiling(el) && q.levelOf(el.id) ? ((z) => ({ region: regionOf(el.recipe.profile), min: z, max: z + ceilingThickness(typeLayers(q.typeOf(el.id))) }))(q.baseZ(el, registry)) : null;
    const f = ceiling ?? floorInfo(el.id, q, registry);
    if (!f) continue;
    // 노출 측면으로 내민 재료에 걸친 벽도 만난 것이다
    const own = isPlate(el) && el.recipe.face ? regionOf(el.recipe.face) : null;
    const regions = own ? [f.region, own] : [f.region];
    for (const w of walls) {
      if (!touched.has(el.id) && !touched.has(w.id)) continue;
      // 천장은 벽의 마감면에 닿기만 해도 만난 것이다
      const meets = ceiling ? w.z1 > f.min + TOL && w.z0 < f.max - TOL && regions.some((r) => !apart(boxOf(r), w.box, 2) && near(r, w.region)) : w.z1 > f.min - TOUCH && w.z0 < f.max + TOUCH && regions.some((r) => !apart(boxOf(r), w.box) && regionArea(intersect([w.region], [r])) > 1);
      const old = have.get(`${el.id}|${w.id}`);
      if (meets && !old) tx.add(relation('joins', el.id, w.id, newId));
      else if (!meets && old) tx.remove(old);
    }
  }
}
