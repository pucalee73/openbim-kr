// 데이터 모델 → 임시 IFC 내보내기 입력. 작업 7에서 모델을 직접 읽는 내보내기로 교체한다.
import type { ParameterRegistry } from '../model/parameters';
import { elementMaterial, elementPart, elementParts, isExtrusionSolid, simpleVolume, type PartJob } from '../model/forms';
import { derivedGlobalId, type GlobalId } from '../model/globalId';
import { ModelQuery } from '../model/query';
import { arcInfo, profileArea, profileHoleLoops, profileToLoop, type Loop } from '../model/profile';
import { isCeiling, isPlate, type CeilingElement, type FloorElement } from '../model/floor';
import { ceilingThickness, fixedLayers } from '../model/ceiling';
import type { SolidForm } from '../geometry/kernel';
import { profileOf } from '../geometry/clip';
import { levelAreas } from '../model/floorArea';
import { Rooms } from '../model/room';
import { FloorJoins } from '../model/floorJoin';
import { openingsArea, VOID_PARTS, Families, bodySolids, sharedShapes, isFamily, type FamilyElement, type FamilyShape, type FamilySolid } from '../model/family';
import { WallJoins } from '../model/wallJoin';
import { profileAt } from '../model/wallProfile';
import type { SlopePlane } from '../geometry/prism';
import type { Element, FamilyDef, ModelDoc, PartRole, Point2, Profile, WallLayer, WallLine } from '../model/types';
import { isBuiltinPart, partName } from '../model/parts';
import { AIR } from '../model/types';
import { t } from '../i18n';
import { isWall, lineLength, lineOf, lineDepth, typeLayers, wallBaseHeight, wallEdge, wallHeight, wallPlan, wallWidth, type WallElement, type WallPlan } from '../model/wall';
import type { ElementSolids } from './kernelSolids';
import { surfaceColor } from '../model/materials';
import type { ExportJoin, ExportLevel, ExtrusionInput, OpeningProduct, SpaceInput, SurfaceStyle } from './exportExtrusions';

/**
 * @param solids 모델 인플레이스의 커널 결과(체적·높이 범위·스윕 메시). 없으면 그 요소의 Volume 물량을 쓰지 않는다. 스윕이 있는 요소는 반드시 있어야 한다
 */
export function extrusionInputsFromModel(doc: ModelDoc, registry: ParameterRegistry, solids?: ReadonlyMap<GlobalId, ElementSolids>): ExtrusionInput[] {
  const q = new ModelQuery(doc);
  /** 사용자가 만든 구분은 id라서 이름을 함께 준다 */
  const named = <T extends { readonly part?: PartRole }>(x: T): T => (x.part && !isBuiltinPart(x.part) ? { ...x, partName: partName(q, x.part) } : x);
  return q.levels().flatMap((level) =>
    q.elementsOn(level.id).map((el): ExtrusionInput => {
      const base = { globalId: el.id, name: el.name, baseElevation: q.baseZ(el, registry), levelId: level.id, part: elementPart(el, registry) };
      const nameOf = (id: GlobalId | null) => (id ? q.get(id, 'material')?.name : undefined);
      const r = el.recipe;
      if (r.kind === 'inPlace') {
        const parts = elementParts(el, registry, q);
        const { parts: ps, ...whole }: Partial<ElementSolids> = solids?.get(el.id) ?? {};
        const empty = { ...base, profile: [], height: 0 };
        if (parts.length === 1) return { ...empty, part: parts[0]!.part, material: nameOf(parts[0]!.material), ...lookOf(q, parts[0]!), forms: parts[0]!.forms, ...whole };
        // 다 잘려 나간 구성은 쓸 형상이 없다
        return { ...empty, parts: withKeys(parts).map((p, i) => ({ ...p, material: nameOf(p.material), ...lookOf(q, p), ...ps?.[i] })).filter((p) => p.volume === undefined || p.volume > 0), volume: ps ? whole.volume : undefined };
      }
      if (isWall(el)) return { ...base, profile: [], height: 0, ...wallInput(el, q, registry) };
      if (isPlate(el)) return { ...base, profile: [], height: 0, ...floorInput(el, q, registry) };
      if (isFamily(el)) return { ...base, profile: [], height: 0, ...openingInput(el, q, registry, solids?.get(el.id)?.sweepMeshes) };
      if (r.kind !== 'extrusion') throw new Error(`모르는 레시피: ${el.id}`);
      return { ...base, material: nameOf(elementMaterial(el, registry, q)), ...lookOf(q, elementParts(el, registry, q)[0]!), profile: r.profile.outer, arcs: r.profile.arcs, holes: r.profile.holes, height: Number(registry.valueOf(el.params, 'height')) };
    }).map((x) => named(x.parts ? { ...x, parts: x.parts.map(named) } : x)),
  );
}

/** 겉모습: 색은 마감색, 없으면 재료의 기본색 */
function lookOf(q: ModelQuery, p: { readonly material: GlobalId | null; readonly finish?: GlobalId }): { style?: SurfaceStyle; finish?: string } {
  const m = p.material ? q.get(p.material, 'material') : undefined;
  const f = p.finish ? q.get(p.finish, 'finish') : undefined;
  if (!m && !f) return { finish: undefined };
  const color = surfaceColor(q, p.material, p.finish);
  return { style: { name: [m?.name, f?.name].filter(Boolean).join(' - '), ...(color ? { color } : {}), ...(m?.transparency ? { transparency: m.transparency } : {}) }, finish: f?.name };
}

/** 같은 구분에 재료나 마감색이 여럿이면 그 id로 부분을 가린다 (하나뿐이면 예전과 같은 GlobalId) */
const withKeys = (parts: readonly PartJob[]): (PartJob & { key?: string })[] =>
  parts.map((p) => (parts.filter((x) => x.part === p.part).length > 1 ? { ...p, key: `${p.material ?? 'none'}${p.finish ? `:${p.finish}` : ''}` } : p));

const layerName = (l: WallLayer, q: ModelQuery): string => {
  const id = l.material ?? q.defaultMaterial(l.part);
  return (id && q.get(id, 'material')?.name) || partName(q, l.part);
};

/** 벽·바닥·천장의 구분·재료마다의 솔리드들. 공기로 채운 자리는 레이어로만 쓴다 (자재가 아니라 체적이 부풀지 않게) */
const layerBodies = (el: Element, q: ModelQuery, registry: ParameterRegistry, map: (f: SolidForm) => SolidForm = (f) => f) =>
  withKeys(elementParts(el, registry, q).filter((p) => p.finish !== AIR)).map((p) => ({
    ...p,
    forms: p.forms.map(map),
    material: p.material ? q.get(p.material, 'material')?.name : undefined,
    ...lookOf(q, p),
    separate: true as const,
    volume: p.forms.reduce((n, f) => n + simpleVolume(f), 0),
  }));

/** 문·창 → 자기 좌표계의 솔리드들과 값 */
function openingInput(el: FamilyElement, q: ModelQuery, registry: ParameterRegistry, meshes?: ElementSolids['sweepMeshes']): Pick<ExtrusionInput, 'opening' | 'forms'> {
  const all = Families.of(q, registry);
  const frame = all.frame(el)!;
  const s = all.build(el, true);
  const host = all.host(el.id);
  // 개구부의 크기: 벽의 모든 구분이 함께 뚫린 네모. 읽는 프로그램이 이것으로 벽의 부분들을 다시 뚫어도 더 깎이지 않는다
  const parts = new Set(host ? wallPlan(host, q, registry).layers.map((l) => l.part) : []);
  const cuts = VOID_PARTS.filter((p) => parts.has(p) || (p === 'structure' && [...parts].some((x) => x !== 'interior' && x !== 'exterior'))).map((p) => s.voids[frame.swapped && p !== 'structure' ? (p === 'interior' ? 'exterior' : 'interior') : p]);
  const type = q.typeOf(el.id)!;
  const family = q.get(type.family!, 'family')!;
  const nameOf = (id: GlobalId | null) => (id ? q.get(id, 'material')?.name : undefined);
  /** 문·창 하나로 나가는 것: 크기, 겉모습, 재료, 값 */
  const product = (f: FamilyDef & { readonly name: string }, typeOf: { readonly id: GlobalId; readonly name: string }, shape: FamilyShape, solids: readonly FamilySolid[]): OpeningProduct => ({
    category: f.category,
    type: { id: typeOf.id, name: `${f.name} : ${typeOf.name}` },
    width: shape.width,
    height: shape.height,
    formStyles: solids.map((x) => lookOf(q, { material: x.material ?? q.defaultMaterial(x.part), ...(x.finish ? { finish: x.finish } : {}) }).style),
    materials: [...new Set(solids.flatMap((x) => nameOf(x.material ?? q.defaultMaterial(x.part)) ?? []))],
    props: f.params.flatMap((p) => {
      const v = shape.get(p.key);
      const value = p.dataType === 'material' ? nameOf(v as GlobalId | null) : p.dataType === 'finish' ? (v ? q.get(String(v), 'finish')?.name : undefined) : v;
      return value === undefined || value === null || value === '' ? [] : [{ name: p.name, kind: p.dataType === 'material' || p.dataType === 'finish' ? ('text' as const) : p.dataType, value }];
    }),
  });
  // 따로 세는 안의 패밀리들. 자리는 이 문·창의 좌표계로 더해 간다. id는 바깥 것에서 정해지므로 다시 내보내도 같다
  const solids = family.category === 'opening' ? [] : bodySolids(s);
  let from = solids.length;
  const shared = sharedShapes(s).map(({ nested: { item }, at, angle, path, label, shape, solids: own }) => ({
    ...product(item.family, { id: derivedGlobalId(item.family.sourceId, item.typeName, 'type'), name: item.typeName }, shape, own),
    id: derivedGlobalId(el.id, ...path), name: `${el.name}${label}`, at, angle, forms: own.map((x) => x.solid), sweepMeshes: meshes?.slice(from, (from += own.length)),
  }));
  // 뚫지 않는 문·창은 벽과 이어지지 않는다
  const cut = host && !el.recipe.noCut;
  return {
    forms: solids.map((x) => x.solid),
    opening: {
      ...product(family, type, s, solids),
      sweepMeshes: meshes?.slice(0, solids.length),
      ...(cut ? { hostId: host.id, hole: [Math.max(...cuts.map((v) => v[0])), Math.max(...cuts.map((v) => v[1])), Math.min(...cuts.map((v) => v[2])), Math.min(...cuts.map((v) => v[3]))] as const } : {}),
      origin: frame.origin,
      dir: frame.x,
      through: [frame.wallIn - (frame.shift ?? 0), frame.wallOut - (frame.shift ?? 0)],
      ...(shared.length ? { shared } : {}),
    },
  };
}

/** 바닥·천장 → 레이어 솔리드들과 치수. 바닥은 윗면, 천장은 밑면이 자기 좌표계의 Z = 0 */
function floorInput(el: FloorElement | CeilingElement, q: ModelQuery, registry: ParameterRegistry): Pick<ExtrusionInput, 'floor' | 'forms' | 'parts' | 'part' | 'material' | 'style' | 'finish' | 'volume'> {
  const type = q.typeOf(el.id)!;
  const p = el.recipe.profile;
  const bodies = layerBodies(el, q, registry);
  const layers = isCeiling(el) ? fixedLayers(typeLayers(type)) : typeLayers(type);
  const plenum = isCeiling(el) ? FloorJoins.of(q, registry).plenum(el.id) : null;
  return {
    floor: {
      ...(isCeiling(el) ? { ceiling: { height: Number(registry.valueOf(el.params, 'baseOffset')), thickness: ceilingThickness(layers), ...(plenum && plenum.min > 0 ? { plenum: plenum.min } : {}) } } : {}),
      type: { id: type.id, name: type.name, layers: layers.map((l) => ({ ...l, name: layerName(l, q) })) },
      width: wallWidth(layers),
      perimeter: [profileToLoop(p), ...profileHoleLoops(p)].reduce((n, l) => n + loopLength(l), 0),
      gross: Math.abs(profileArea({ outer: p.outer, ...(p.arcs ? { arcs: p.arcs } : {}) })),
      net: Math.abs(profileArea(p)),
      grossVolume: FloorJoins.of(q, registry).grossVolume(el.id),
    },
    volume: bodies.reduce((n, x) => n + x.volume, 0),
    ...(bodies.length > 1 ? { parts: bodies } : { part: bodies[0]?.part ?? 'none', material: bodies[0]?.material, style: bodies[0]?.style, finish: bodies[0]?.finish, forms: bodies[0]?.forms ?? [] }),
  };
}

const loopLength = (l: Loop): number =>
  l.reduce((n, v, i) => {
    const w = l[(i + 1) % l.length]!;
    const a = v[2] ? arcInfo(v, w, v[2]) : null;
    return n + (a ? a.radius * Math.abs(a.sweep) : Math.hypot(w[0] - v[0], w[1] - v[1]));
  }, 0);

/** 벽 → 자기 좌표계(원점 = 선의 시작, X = 시작 → 끝)의 레이어 띠와 치수 */
function wallInput(el: WallElement, q: ModelQuery, registry: ParameterRegistry): Pick<ExtrusionInput, 'wall' | 'forms' | 'parts' | 'part' | 'material' | 'style' | 'finish' | 'volume'> {
  const w = wallPlan(el, q, registry);
  const { a, b, mid } = w.line;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [cx, cy] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const m = mid && ([(mid[0] - a[0]) * cx + (mid[1] - a[1]) * cy, (mid[1] - a[1]) * cx - (mid[0] - a[0]) * cy] as const);
  const line: WallLine = { a: [0, 0], b: [L, 0], ...(m ? { mid: m } : {}) };
  const local: WallPlan = { ...w, line };
  const height = wallHeight(el, q, registry);
  // 구분·재료마다의 묶음과 접합은 화면과 같고, 도형만 벽 좌표계로
  const toLocal = (p: Point2): Point2 => [(p[0] - a[0]) * cx + (p[1] - a[1]) * cy, (p[1] - a[1]) * cx - (p[0] - a[0]) * cy];
  const localProfile = (p: Profile): Profile => ({
    outer: p.outer.map(toLocal),
    ...(p.arcs ? { arcs: p.arcs.map((x) => ({ edge: x.edge, mid: toLocal(x.mid) })) } : {}),
    ...(p.holes ? { holes: p.holes.map((h) => ({ outer: h.outer.map(toLocal) })) } : {}),
  });
  const localPlane = ([p, q, r]: SlopePlane): SlopePlane => [p * cx + q * cy, q * cx - p * cy, r + p * a[0] + q * a[1]];
  const localForm = (f: SolidForm): SolidForm =>
    isExtrusionSolid(f) ? { ...f, profile: localProfile(f.profile) } : f.kind === 'prism' ? { ...f, profile: localProfile(f.profile), lo: localPlane(f.lo), hi: localPlane(f.hi) } : f;
  const bodies = layerBodies(el, q, registry, localForm);
  const width = wallWidth(w.layers);
  const ref = lineDepth(w);
  const type = q.typeOf(el.id)!;
  const length = lineLength(lineOf(wallEdge(local, width / 2)!));
  const z = q.baseZ(el, registry);
  const holes = openingsArea(Families.of(q, registry).openings(el.id), [z, z + height]);
  return {
    wall: {
      type: { id: type.id, name: type.name, layers: w.layers.map((l) => ({ ...l, name: layerName(l, q) })) },
      origin: a,
      dir: [cx, cy],
      line,
      // 레이어는 바깥 → 안. 뒤집지 않았으면 바깥이 +Y쪽이라 −Y로 쌓는다
      offset: w.flipped ? -ref : ref,
      sense: w.flipped ? 'POSITIVE' : 'NEGATIVE',
      length,
      width,
      height,
      netSide: Math.max(0, (el.recipe.profile ? Math.abs(profileArea(profileAt(el.recipe.profile, wallBaseHeight(el, q, registry)))) : length * height) - holes),
    },
    volume: bodies.reduce((n, x) => n + x.volume, 0),
    ...(bodies.length > 1 ? { parts: bodies } : { part: bodies[0]?.part ?? 'none', material: bodies[0]?.material, style: bodies[0]?.style, finish: bodies[0]?.finish, forms: bodies[0]?.forms ?? [] }), // 접합으로 다 사라진 벽은 형상 없이
  };
}

/** 벽 접합 → IfcRelConnectsPathElements */
export function joinsFromModel(doc: ModelDoc, registry: ParameterRegistry): ExportJoin[] {
  const q = ModelQuery.of(doc);
  const joins = WallJoins.of(q, registry);
  return q.all('relation').flatMap((r) => {
    if (r.relType === 'joins' && isPlate(q.get(r.relating, 'element'))) return [{ id: r.id, relating: r.relating, related: r.related }];
    const at = r.relType === 'joins' ? joins.places(r.relating, r.related) : null;
    return at ? [{ id: r.id, relating: r.relating, related: r.related, at }] : [];
  });
}

/** 실 → IfcSpace */
export function spacesFromModel(doc: ModelDoc, registry: ParameterRegistry): SpaceInput[] {
  const q = ModelQuery.of(doc);
  const rooms = Rooms.of(q, registry);
  return q.levels().flatMap((l) =>
    levelAreas(q, registry, l).rows.map(({ room: r, counted }): SpaceInput => {
      const s = rooms.of(r);
      return { id: r.id, name: r.name, ...(r.number ? { number: r.number } : {}), levelId: l.id, use: t(`room.use.${r.use ?? 'room'}`), habitable: !!r.habitable, counted, ...(s ? { shape: { profile: profileOf(s.region), height: rooms.heightOf(s), perimeter: s.perimeter, net: s.net, legal: s.legal } } : {}) };
    }),
  );
}

/** 레벨 목록 → IFC 내보내기 옵션 */
export function levelsFromModel(doc: ModelDoc): ExportLevel[] {
  return new ModelQuery(doc).levels().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }));
}
