// IFC 가져오기 3단계: 읽은 것으로 우리 모델을 짓는다 (결정사항 2026-12-30 (9)).
// 벽·바닥·개구부는 벽·바닥·개구부 요소로, 나머지는 모델 인플레이스로. 다 지은 뒤 우리 규칙으로 검사해, 걸리는 벽과 바닥은 인플레이스로 바꿔 담는다.
import { createDefaultCommands } from '../commands/builtin';
import { CommandExecutor } from '../commands/executor';
import { meshVolume } from '../geometry/meshSolid';
import { AIR_NAME, readFloor, readForms, readWall, type ReadFloor, type ReadForm, type ReadWall } from '../ifc/recognize';
import type { RawIfc, RawMaterial, RawProduct } from '../ifc/readIfc';
import { createEmptyModel, newFloor, newLevel, newMaterial, newPlanView, newWall, newWallType, normalizeForms, relation, type InPlaceFormInput } from '../model/factory';
import { FloorJoins } from '../model/floorJoin';
import { simpleVolume } from '../model/forms';
import { newGlobalId, type GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import { ModelQuery } from '../model/query';
import { ModelStore } from '../model/store';
import { AIR } from '../model/types';
import type { BuiltinPart, Element, ElementType, Entity, ModelDoc, Point2, WallLayer } from '../model/types';
import { roundInput } from '../model/units';
import { withLine } from '../model/wallProfile';

export interface IfcImport {
  readonly doc: ModelDoc;
  readonly walls: number;
  readonly floors: number;
  readonly openings: number;
  /** 나머지 요소: 모두 스케치로 고칠 수 있는 것과, 면 덩어리가 든 것 */
  readonly sketched: number;
  readonly meshes: number;
  /** 담지 못한 요소 */
  readonly dropped: number;
  /** 원점에서 너무 멀어 옮긴 거리 (mm). 옮기지 않았으면 null */
  readonly moved: readonly [number, number] | null;
}

/** 이보다 멀면 화면과 계산의 자릿수가 모자라 원점 가까이로 옮긴다 (1 km) */
const FAR = 1e6;

const CLASS_NAMES: Readonly<Record<string, string>> = {
  IFCWALL: '벽', IFCSLAB: '바닥', IFCROOF: '지붕', IFCCOLUMN: '기둥', IFCBEAM: '보', IFCDOOR: '문', IFCWINDOW: '창', IFCSTAIR: '계단', IFCSTAIRFLIGHT: '계단', IFCRAILING: '난간', IFCRAMP: '경사로', IFCRAMPFLIGHT: '경사로', IFCCOVERING: '마감', IFCCURTAINWALL: '커튼월', IFCPLATE: '패널', IFCMEMBER: '부재', IFCFURNISHINGELEMENT: '가구', IFCFURNITURE: '가구', IFCSITE: '대지', IFCFOOTING: '기초', IFCPILE: '말뚝',
};
const PARTS: Readonly<Record<string, BuiltinPart>> = {
  IFCWALL: 'structure', IFCSLAB: 'structure', IFCROOF: 'structure', IFCCOLUMN: 'structure', IFCBEAM: 'structure', IFCSTAIR: 'structure', IFCSTAIRFLIGHT: 'structure', IFCRAMP: 'structure', IFCRAMPFLIGHT: 'structure', IFCFOOTING: 'structure', IFCPILE: 'structure', IFCCOVERING: 'interior',
  IFCDOOR: 'fenestration', IFCWINDOW: 'fenestration', IFCCURTAINWALL: 'fenestration', IFCPLATE: 'fenestration', IFCFURNISHINGELEMENT: 'furniture', IFCFURNITURE: 'furniture', IFCSYSTEMFURNITUREELEMENT: 'furniture', IFCSANITARYTERMINAL: 'furniture', IFCFLOWTERMINAL: 'furniture', IFCSITE: 'site', IFCGEOGRAPHICELEMENT: 'site',
};
const plain = (cls: string) => cls.replace(/(STANDARDCASE|ELEMENTEDCASE)$/, '');

const BONES = [/concrete|beton|콘크리트|\brc\b/i, /steel|철골|structur|구조|\bclt\b/i, /block|cmu|블록|masonry|조적|kalkzand|mauerwerk/i, /brick|벽돌|metselwerk/i];
const DRY = /stud|스터드|각상|gypsum|plaster ?board|석고/i;

/** 레이어마다의 구분: 뼈대가 되는 레이어를 구조로, 그 바깥은 외부마감, 안은 내부마감. 뼈대가 없는 건식벽은 모두 내부마감 */
export function layerParts(layers: readonly { readonly name: string; readonly thickness: number; readonly air: boolean }[], onlyInside: boolean): BuiltinPart[] {
  const solid = layers.map((l, i) => ({ ...l, i })).filter((l) => !l.air);
  const thickest = (list: typeof solid) => list.reduce<(typeof solid)[number] | undefined>((a, b) => (!a || b.thickness > a.thickness ? b : a), undefined);
  const core = BONES.map((r) => thickest(solid.filter((l) => r.test(l.name) && !/insul|단열/i.test(l.name) && l.thickness >= 40))).find(Boolean) ?? (solid.some((l) => DRY.test(l.name)) ? undefined : thickest(solid));
  if (!core) return layers.map(() => 'interior');
  const isCore = (l: (typeof layers)[number]) => !l.air && l.name === core.name && Math.abs(l.thickness - core.thickness) < 0.1;
  const first = layers.findIndex(isCore);
  return layers.map((l, i) => (isCore(l) ? 'structure' : i < first && !onlyInside ? 'exterior' : 'interior'));
}

const stripId = (s: string) => s.replace(/:\d+$/, '').replace(/^Basic (Wall|Roof|Ceiling):|^Floor:|^기본 (벽|지붕|천장):|^바닥:/, '').trim();

interface Item {
  readonly raw: RawProduct;
  readonly cls: string;
  wall: ReadWall | null;
  floor: ReadFloor | null;
}

/** 벽 끝을 이웃 벽의 가운데 선까지 줄이거나 늘린다: 파일의 벽은 모서리에서 이미 잘려 있어, 선이 만나야 우리 접합이 맞물린다 */
function meetEnds(walls: readonly { readonly wall: ReadWall }[]): (readonly [Point2, Point2])[] {
  const cross = (a: Point2, b: Point2) => a[0] * b[1] - a[1] * b[0];
  const info = walls.map(({ wall: w }) => {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    return { w, L, d: [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L] as Point2 };
  });
  return info.map(({ w, L, d }, i) => {
    // 끝에서 잰 거리(바깥 +)로 가장 가까운 만남
    const end = (atB: boolean): number => {
      const p = atB ? w.b : w.a;
      const out: Point2 = atB ? d : [-d[0], -d[1]];
      let best: number | null = null;
      info.forEach((o, j) => {
        if (i === j || Math.min(w.z + w.height, o.w.z + o.w.height) - Math.max(w.z, o.w.z) < 10) return;
        const k = cross(out, o.d);
        if (Math.abs(k) < 0.05) return;
        const r: Point2 = [o.w.a[0] - p[0], o.w.a[1] - p[1]];
        const t = cross(r, o.d) / k;
        const s = cross(r, out) / k;
        const reach = (o.w.thickness / 2 + (w.thickness / 2) * Math.sqrt(1 - k * k)) / Math.abs(k) + 2;
        if (Math.abs(t) > reach || s < -w.thickness / 2 / Math.abs(k) - reach || s > o.L + w.thickness / 2 / Math.abs(k) + reach) return;
        if (best === null || Math.abs(t) < Math.abs(best)) best = t;
      });
      return best ?? 0;
    };
    let [ta, tb] = [end(false), end(true)];
    if (L + ta + tb < 10) [ta, tb] = [0, 0];
    // 개구부가 벽 밖으로 나가게 되면 그 끝은 그대로 둔다
    if (w.openings.some((o) => o.x0 < -ta + 1)) ta = 0;
    if (w.openings.some((o) => o.x1 > L + tb - 1)) tb = 0;
    return [[w.a[0] - d[0] * ta, w.a[1] - d[1] * ta], [w.b[0] + d[0] * tb, w.b[1] + d[1] * tb]] as const;
  });
}

export function buildIfcModel(raw: RawIfc, registry: ParameterRegistry, at: { readonly shift?: readonly [number, number] } = {}): IfcImport {
  // ── 자리 ──
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of raw.products) if (p.cls !== 'IFCSITE' || raw.products.length === 1) for (const { pos } of p.pieces) for (let i = 0; i < pos.length; i += 3) (x0 = Math.min(x0, pos[i]!)), (x1 = Math.max(x1, pos[i]!)), (y0 = Math.min(y0, pos[i + 1]!)), (y1 = Math.max(y1, pos[i + 1]!));
  const far = Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) > FAR && x1 >= x0;
  const shift: readonly [number, number] = at.shift ?? (far ? [-Math.round((x0 + x1) / 2000) * 1000, -Math.round((y0 + y1) / 2000) * 1000] : [0, 0]);
  if (shift[0] || shift[1]) for (const p of raw.products) for (const { pos } of p.pieces) for (let i = 0; i < pos.length; i += 3) (pos[i]! += shift[0]), (pos[i + 1]! += shift[1]);
  const center: Point2 = [(x0 + x1) / 2 + shift[0], (y0 + y1) / 2 + shift[1]];

  // ── 알아보기 ──
  const items = raw.products.map((p): Item => {
    const cls = plain(p.cls);
    return { raw: p, cls, wall: cls === 'IFCWALL' ? readWall(p, center) : null, floor: cls === 'IFCSLAB' || cls === 'IFCROOF' ? readFloor(p) : null };
  });

  // ── 바탕: 레벨만 바꾼 빈 모델 ──
  const empty = createEmptyModel();
  const q0 = new ModelQuery(empty);
  const old = new Set<string>(q0.levels().map((l) => l.id));
  const base: Record<string, Entity> = Object.fromEntries(Object.entries(empty.entities).filter(([id, e]) => !(old.has(id) || (e.kind === 'relation' && (old.has(e.related) || old.has(e.relating))) || (e.kind === 'view' && e.viewType === 'plan'))));
  const put = (list: readonly Entity[]) => {
    for (const e of list) base[e.id] = e;
  };
  const building = q0.all('building')[0]!.id;
  const levels: { id: GlobalId; elevation: number }[] = [];
  const names = new Set<string>();
  const wanted = raw.levels.length ? raw.levels : [{ name: '', elevation: 0 }];
  const levelIds = wanted.map((l, i) => {
    const elevation = roundInput(l.elevation);
    const same = levels.find((x) => Math.abs(x.elevation - elevation) < 1);
    if (same) return same.id;
    let name = l.name || `레벨 ${i + 1}`;
    for (let n = 2; names.has(name); n++) name = `${l.name || '레벨'} ${n}`;
    names.add(name);
    const made = newLevel({ buildingId: building, name, elevation });
    const level = made.find((e) => e.kind === 'level')!;
    put([...made, newPlanView(level)]);
    levels.push({ id: level.id, elevation });
    return level.id;
  });
  const elevationOf = new Map(levels.map((l) => [l.id, l.elevation]));
  const levelFor = (p: RawProduct, z: number): GlobalId => {
    if (p.level >= 0 && levelIds[p.level]) return levelIds[p.level]!;
    const below = levels.filter((l) => l.elevation <= z + 1).sort((a, b) => b.elevation - a.elevation)[0];
    return (below ?? [...levels].sort((a, b) => a.elevation - b.elevation)[0]!).id;
  };

  // ── 재료 ──
  const materials = new Map<string, { id: GlobalId; color?: string | undefined }>(q0.materials().map((m) => [m.name, { id: m.id, color: m.color }]));
  const presets = new Set(materials.keys());
  const material = (m: RawMaterial): GlobalId | undefined => {
    if (!m.name && !m.color) return undefined;
    let name = m.name || `IFC ${m.color}`;
    const had = materials.get(name);
    if (had && (presets.has(name) || !m.color || !had.color || had.color === m.color)) return had.id;
    if (had) name = `${name} ${m.color}`;
    const again = materials.get(name);
    if (again) return again.id;
    const e = newMaterial({ name, cutWeight: BONES[0]!.test(name) ? 0.25 : 0.1, ...(m.color ? { color: m.color } : {}), ...(m.transparency ? { transparency: m.transparency } : {}) });
    put([e]);
    materials.set(name, { id: e.id, color: e.color });
    return e.id;
  };

  // ── 유형 ──
  const types = new Map<string, GlobalId>();
  const typeNames = new Set(q0.all('type').map((x) => `${x.ifcClass}|${x.name}`));
  const layered = (cls: 'IfcWallType' | 'IfcSlabType', p: RawProduct, thickness: number, bodies?: ReadWall['bodies']): GlobalId => {
    const mine = p.layers?.layers.filter((l) => l.thickness > 0.05) ?? [];
    const fits = mine.length > 0 && Math.abs(mine.reduce((n, l) => n + l.thickness, 0) - thickness) < 1;
    let list: { name: string; color?: string | undefined; transparency?: number | undefined; thickness: number; air: boolean }[];
    if (fits) {
      list = mine.map((l) => ({ ...l, air: l.air || AIR_NAME.test(l.name) }));
      // 레이어마다 몸을 따로 그린 파일에서 몸이 없는 레이어는 공기층이다 (스터드, 각상 사이)
      if (bodies) {
        let d = 0;
        list = list.map((l) => {
          const mid = d + l.thickness / 2;
          d += l.thickness;
          return { ...l, air: l.air || !bodies.some((b) => b[0] < mid && mid < b[1]) };
        });
      }
      if (list.every((l) => l.air)) list = list.map((l) => ({ ...l, air: false })); // 공기만으로 된 벽은 만들 수 없다
      // 바닥은 위 → 아래. 위로 쌓인 것은 뒤집는다
      if (cls === 'IfcSlabType' && (p.layers!.dir?.[2] ?? -1) > 0) list.reverse();
    } else {
      const m = p.pieces.reduce((a, b) => (b.idx.length > a.idx.length ? b : a)).material;
      list = [{ ...m, thickness: roundInput(thickness), air: false }];
    }
    const parts = layerParts(list, cls === 'IfcSlabType');
    const layers = list.map((l, i): WallLayer => {
      const id = material({ name: l.name, ...(l.color ? { color: l.color } : {}), ...(l.transparency ? { transparency: l.transparency } : {}) });
      return { ...(id ? { material: id } : {}), thickness: l.thickness, part: parts[i]!, ...(l.air ? { air: true as const } : {}) };
    });
    const label = stripId(p.typeName) || (cls === 'IfcWallType' ? '벽' : '바닥');
    const key = `${cls}|${label}|${JSON.stringify(layers.map((l) => [l.material, roundInput(l.thickness), l.part, l.air]))}`;
    const had = types.get(key);
    if (had) return had;
    let name = label;
    if (typeNames.has(`${cls}|${name}`)) name = `${label} ${roundInput(Math.round(thickness * 10) / 10)}`;
    for (let n = 2; typeNames.has(`${cls}|${name}`); n++) name = `${label} ${n}`;
    typeNames.add(`${cls}|${name}`);
    const type = newWallType({ name, layers }, newGlobalId, cls);
    put([type]);
    types.set(key, type.id);
    return type.id;
  };
  const family = q0.families().find((f) => f.category === 'opening')!;
  const sample = q0.all('type').find((x) => x.family === family.id)!;
  const openingType = (w: number, h: number): GlobalId => {
    const name = `${w} × ${h}`;
    const key = `opening|${name}`;
    let id = types.get(key) ?? q0.all('type').find((x) => x.family === family.id && x.name === name)?.id;
    if (!id) {
      const type: ElementType = { ...sample, id: newGlobalId(), name, values: { W: w, H: h } };
      put([type]);
      id = type.id;
    }
    types.set(key, id);
    return id;
  };

  // ── 요소 ──
  const made = new Map<Item, Entity[]>();
  const ownerOf = new Map<string, Item>();
  const keep = (it: Item, list: Entity[]) => {
    made.set(it, list);
    for (const e of list) ownerOf.set(e.id, it);
  };
  const nameOf = (it: Item) => {
    const n = it.raw.name.replace(/:\d+$/, '').trim() || CLASS_NAMES[it.cls] || '가져온 요소';
    return n.slice(0, 200);
  };

  const inPlace = (it: Item): Entity[] => {
    const forms = readForms(it.raw.pieces);
    if (!forms.length) return [];
    const zs = forms.map((f) => (f.kind === 'extrude' ? f.z0 : f.kind === 'plane' ? f.origin[2] : Math.min(...sampleZ(f.points))));
    const levelId = levelFor(it.raw, Math.min(...zs));
    const e0 = elevationOf.get(levelId)!;
    const input = forms.map((f): InPlaceFormInput => {
      const m = material(f.material);
      const own = m ? { material: m } : {};
      if (f.kind === 'extrude') return { ...own, profile: f.profile.outer, ...ringInput(f), start: f.z0 - e0, end: f.z1 - e0 };
      if (f.kind === 'plane') return { ...own, kind: 'extrude', plane: { origin: [f.origin[0], f.origin[1], f.origin[2] - e0], normal: f.normal, xDir: f.xDir }, profile: f.profile.outer, ...ringInput(f), start: 0, end: f.depth };
      return { ...own, kind: 'mesh', points: f.points.map((v, i) => (i % 3 === 2 ? v - e0 : v)), triangles: f.triangles };
    });
    const part = partOf(it.cls);
    const el: Element = { kind: 'element', ifcClass: 'IfcBuildingElementProxy', id: newGlobalId(), name: nameOf(it), recipe: { kind: 'inPlace', forms: normalizeForms(input) }, params: part === 'none' ? {} : { part } };
    return [el, relation('contains', levelId, el.id)];
  };

  const build = (it: Item, line?: readonly [Point2, Point2]): Entity[] => {
    const { raw: p, wall: w, floor: f } = it;
    if (w) {
      const levelId = levelFor(p, w.z);
      const typeId = layered('IfcWallType', p, w.thickness, w.bodies);
      const [a, b] = line ?? [w.a, w.b];
      const list = newWall({ levelId, typeId, line: { a: w.a, b: w.b }, locationLine: 'wallCenter', baseOffset: w.z - elevationOf.get(levelId)!, height: w.height, name: nameOf(it) });
      let el = list[0] as Element;
      if (el.recipe.kind === 'wall') {
        const r = w.profile ? { ...el.recipe, profile: { ...w.profile, height: roundInput(w.height) } } : el.recipe;
        el = { ...el, recipe: withLine(r, { a: [roundInput(a[0]), roundInput(a[1])], b: [roundInput(b[0]), roundInput(b[1])] }) };
        list[0] = el;
      }
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      for (const o of w.openings) {
        const [ow, oh] = [roundInput(o.x1 - o.x0), roundInput(o.z1 - o.z0)];
        const t = (o.x0 + o.x1) / 2 / L;
        const sill = roundInput(w.z + o.z0 - elevationOf.get(levelId)!);
        const e: Element = {
          kind: 'element', ifcClass: 'IfcOpeningElement', id: newGlobalId(), name: '개구부',
          recipe: { kind: 'family', at: [roundInput(w.a[0] + (w.b[0] - w.a[0]) * t), roundInput(w.a[1] + (w.b[1] - w.a[1]) * t)] },
          params: sill ? { baseOffset: sill } : {},
        };
        list.push(e, relation('contains', levelId, e.id), relation('definesByType', openingType(ow, oh), e.id), relation('hosts', el.id, e.id));
      }
      return list;
    }
    if (f) {
      const levelId = levelFor(p, f.z1);
      const h = f.profile;
      return newFloor({ levelId, typeId: layered('IfcSlabType', p, f.z1 - f.z0), profile: h.outer, ...(h.arcs ? { arcs: h.arcs } : {}), ...(h.holes ? { holes: h.holes.map((x) => ({ profile: x.outer, ...(x.arcs ? { arcs: x.arcs } : {}) })) } : {}), baseOffset: f.z1 - elevationOf.get(levelId)!, name: nameOf(it) });
    }
    return inPlace(it);
  };

  // ── 짓고 검사하기 ──
  const walls = items.filter((i): i is Item & { wall: ReadWall } => !!i.wall);
  const ends = meetEnds(walls);
  walls.forEach((it, i) => keep(it, build(it, ends[i])));
  for (const it of items) if (!it.wall) keep(it, build(it));
  const demote = (it: Item) => {
    (it.wall = null), (it.floor = null);
    keep(it, inPlace(it));
  };
  const doc = (): ModelDoc => ({ ...empty, entities: { ...base, ...Object.fromEntries([...made.values()].flat().map((e) => [e.id, e])) } });
  let store: ModelStore | null = null;
  for (let round = 0; round < 6; round++) {
    // 접합까지 맞추려고 명령으로 넣는다. 재료와 유형은 바탕에 두고 요소만
    const start = new ModelStore({ ...empty, entities: { ...base } }, registry);
    const entities = [...made.values()].flat();
    if (!entities.length) return { doc: start.doc, walls: 0, floors: 0, openings: 0, sketched: 0, meshes: 0, dropped: items.length, moved: null };
    const r = new CommandExecutor(start, createDefaultCommands()).execute({ command: 'model.import', args: { entities: entities as never } });
    const bad = new Set<Item>();
    if (r.ok) {
      store = start;
      // 접합을 푼 모양이 원본과 많이 다르면 본디 모양대로 담는다
      const q = start.query();
      const joins = FloorJoins.of(q, registry);
      for (const [it, list] of made) if (it.wall || it.floor) {
        const s = joins.shape(list[0]!.id as GlobalId);
        const v = it.raw.pieces.reduce((n, x) => n + Math.abs(meshVolume(x.pos, x.idx)), 0);
        // 공기층을 그린 파일도, 비운 파일도 있어 둘 다와 견준다
        const sum = (air: boolean) => s?.solids.reduce((n, x) => n + (x.finish === AIR && !air ? 0 : simpleVolume({ void: false, profile: x.profile, z0: x.z0, z1: x.z1 })), 0) ?? 0;
        const off = Math.min(Math.abs(sum(true) - v), Math.abs(sum(false) - v));
        if (!s || (!s.solids.some((x) => x.lo) && off > v * 0.25 + 1e6)) bad.add(it);
      }
      if (!bad.size) break;
    } else if (r.reason === 'invalidModel') {
      for (const i of r.issues ?? []) {
        const it = i.entityId ? ownerOf.get(i.entityId) : undefined;
        if (it) bad.add(it);
      }
      if (!bad.size) throw new Error(`가져온 모델이 검사를 통과하지 못함: ${r.issues?.[0]?.message}`);
    } else throw new Error(r.message);
    for (const it of bad) {
      if (it.wall || it.floor) demote(it);
      else made.set(it, []); // 덩어리로도 담지 못함
    }
    if (r.ok && round === 5) break;
  }
  const out = store?.doc ?? doc();
  const n = { walls: 0, floors: 0, openings: 0, sketched: 0, meshes: 0, dropped: 0 };
  for (const [it, list] of made) {
    const el = list[0] as Element | undefined;
    if (!el) n.dropped++;
    else if (it.wall) (n.walls++), (n.openings += it.wall.openings.length);
    else if (it.floor) n.floors++;
    else if (el.recipe.kind === 'inPlace' && el.recipe.forms.some((f) => f.kind === 'mesh')) n.meshes++;
    else n.sketched++;
  }
  return { doc: out, ...n, moved: !at.shift && (shift[0] || shift[1]) ? shift : null };
}

const partOf = (cls: string): BuiltinPart => PARTS[cls] ?? 'none';
const sampleZ = (points: readonly number[]): number[] => {
  let lo = Infinity;
  for (let i = 2; i < points.length; i += 3) lo = Math.min(lo, points[i]!);
  return [lo];
};
const ringInput = (f: Extract<ReadForm, { kind: 'extrude' | 'plane' }>) => ({
  ...(f.profile.arcs ? { arcs: f.profile.arcs } : {}),
  ...(f.profile.holes ? { holes: f.profile.holes.map((h) => ({ profile: h.outer, ...(h.arcs ? { arcs: h.arcs } : {}) })) } : {}),
});
