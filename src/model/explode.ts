// 익스플로드: 문·창은 부재마다 모델 인플레이스로 (맨 아래), 벽·바닥을 구조·마감 덩어리마다 따로 떨어진 벽·바닥으로 (결정사항 2026-12-26 (4)).
// 형상은 저장하지 않는다. 벽 조각은 나누기 전 벽의 선을 그대로 갖고(lineOffset) 접합은 wallJoin이 한 벽처럼 푼다.
// 바닥 조각은 경계가 같고 높이만 다르며, 벽과의 맞물림은 floorJoin이 한 바닥처럼 푼다.
import { stored as t, storedf as tf } from '../i18n';
import { newWallType, relation, type IdSource, type LayeredTypeClass } from './factory';
import { CLASS_OF, Families, onFloor, type FamilySolid, type FamilyElement, type NestedShape, type WallOpening } from './family';
import { namesIn } from './expr';
import { faceCount, isFloor } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import type { ModelQuery } from './query';
import type { Transaction } from './store';
import { storedPartName as partName } from './parts';
import { PART_ROLES } from './types';
import type { BuiltinPart, Element, ElementType, Expr, Family, FamilyDef, FamilyValues, InPlaceForm, Point2, WallLayer } from './types';
import { isHollow } from './types';
import { isWall, lineDepth, locationDepth, typeLayers, wallPlan, wallWidth, type WallLocation } from './wall';

/** 레이어 묶음 [시작, 끝). 구분이 바뀌는 자리에서, 구분이 하나뿐이면 레이어마다 나눈다. 빈 자리는 이웃과 함께 */
export function layerGroups(layers: readonly WallLayer[]): (readonly [number, number])[] {
  const cut = (same: (a: WallLayer, b: WallLayer) => boolean) => {
    const runs: { from: number; to: number; solid: boolean }[] = [];
    layers.forEach((l, i) => {
      const last = runs.at(-1);
      // 빈 자리는 구분이 같은 앞 묶음에, 앞이 다른 구분이면 새로 시작해 뒤 레이어와 함께
      if (last && (same(layers[i - 1]!, l) || (l.part === layers[i - 1]!.part && (isHollow(l) || !last.solid)))) Object.assign(last, { to: i + 1, solid: last.solid || !isHollow(l) });
      else runs.push({ from: i, to: i + 1, solid: !isHollow(l) });
    });
    // 구분이 이웃과 다른 빈 자리만 남았으면 앞(없으면 뒤) 묶음에 붙인다
    const out: typeof runs = [];
    for (const r of runs) {
      const last = out.at(-1);
      if (last && (!r.solid || !last.solid)) Object.assign(last, { to: r.to, solid: last.solid || r.solid });
      else out.push({ ...r });
    }
    return out.map((r) => [r.from, r.to] as const);
  };
  const byPart = cut((a, b) => a.part === b.part);
  return byPart.length > 1 ? byPart : cut(() => false);
}

/** 레이어가 같은 유형을 찾고, 없으면 만든다 */
function typeFor(tx: Transaction, layers: readonly WallLayer[], ifcClass: ElementType['ifcClass'], newId: IdSource): GlobalId {
  const q = tx.query();
  const types = q.all('type').filter((x) => x.ifcClass === ifcClass);
  const key = (ls: readonly WallLayer[]) => JSON.stringify(ls.map((l) => [l.material ?? null, l.finish ?? null, l.thickness, l.part, !!l.gap, !!l.air, !!l.variable, !!l.afterWalls]));
  const hit = types.find((x) => x.layers && key(x.layers) === key(layers));
  if (hit) return hit.id;
  const label = (l: WallLayer) => {
    const m = l.material ?? q.defaultMaterial(l.part);
    return `${(m && q.get(m, 'material')?.name) ?? partName(q, l.part)}${l.finish ? ` ${q.get(l.finish, 'finish')?.name ?? ''}` : ''} ${l.thickness}`;
  };
  const name = `${partName(q, layers.find((l) => !isHollow(l))!.part)} - ${layers.filter((l) => !isHollow(l)).map(label).join(' + ')}`;
  const type = newWallType({ name, layers: [...layers] }, newId, ifcClass as LayeredTypeClass);
  tx.add(types.some((x) => x.name === name) ? { ...type, name: `${name} · ${type.id.slice(0, 4)}` } : type);
  return type.id;
}

interface Plan {
  readonly el: Element;
  readonly level: GlobalId;
  readonly ifcClass: ElementType['ifcClass'];
  readonly main: number;
  readonly pieces: readonly { readonly piece: Element; readonly layers: readonly WallLayer[] }[];
}

/** 요소들을 나눈다. 조각들의 id(바깥 → 안, 위 → 아래). 나눌 것이 없는 요소는 건너뛴다 */
export function explodeElements(tx: Transaction, els: readonly Element[], registry: ParameterRegistry, newId: IdSource): GlobalId[] {
  // 고칠 때마다 찾아보기 표를 다시 만들지 않게 읽기를 먼저 끝낸다
  const q = tx.query();
  const plans = els.flatMap((el) => planOf(el, q, registry) ?? []);
  const typed = new Map(q.all('relation').flatMap((r) => (r.relType === 'definesByType' ? [[r.related, r.id] as const] : [])));
  const types = new Map<string, GlobalId>();
  const typeOf = (layers: readonly WallLayer[], ifcClass: ElementType['ifcClass']) => {
    const k = ifcClass + JSON.stringify(layers);
    if (!types.has(k)) types.set(k, typeFor(tx, layers, ifcClass, newId));
    return types.get(k)!;
  };
  return plans.flatMap((p) =>
    p.pieces.map(({ piece, layers }, i) => {
      const typeId = typeOf(layers, p.ifcClass);
      if (i === p.main) {
        tx.put(piece);
        tx.remove(typed.get(p.el.id)!);
        tx.add(relation('definesByType', typeId, p.el.id, newId));
        return p.el.id;
      }
      // 일람 번호(mark)와 사용자 속성은 원래 요소에만 둔다
      const { psets: _p, ...rest } = piece;
      const { mark: _m, ...params } = piece.params;
      const added: Element = { ...rest, id: newId(), params };
      tx.add(added, relation('contains', p.level, added.id, newId), relation('definesByType', typeId, added.id, newId));
      return added.id;
    }),
  );
}

function planOf(el: Element, q: ModelQuery, registry: ParameterRegistry): Plan | null {
  const type = q.typeOf(el.id);
  const level = q.levelOf(el.id);
  const layers = typeLayers(type);
  const groups = layerGroups(layers);
  if (!type || !level || groups.length < 2) return null;
  const structural = ([a, b]: readonly [number, number]) => layers.slice(a, b).some((l) => l.part === 'structure');
  const main = Math.max(0, groups.findIndex(structural)); // 원래 id는 구조 조각이 이어받는다
  const plan = isWall(el) ? wallPlan(el, q, registry) : null;
  const vary = layers.findIndex((l) => l.variable);
  const place = (g: readonly [number, number], i: number): Element => {
    const own = layers.slice(...g);
    const from = wallWidth(layers.slice(0, g[0]));
    if (plan) {
      // 두께를 바꾸면 구조 쪽 면이 제자리에 남게: 바깥 조각은 안쪽 면, 안쪽 조각은 바깥쪽 면이 기준
      const location: WallLocation = structural(g) ? 'coreCenter' : i < main || (i === main && i === 0) ? 'finishInterior' : 'finishExterior';
      const { locationLine: _old, ...params } = el.params;
      const lineOffset = Math.round((lineDepth(plan) - from - locationDepth(own, location)) * 1e6) / 1e6;
      return { ...el, params: { ...params, ...(location === 'coreCenter' ? {} : { locationLine: location }), lineOffset } };
    }
    if (!isFloor(el)) return el;
    const { baseOffset, ...params } = el.params;
    const z = Math.round((Number(baseOffset ?? 0) - from) * 100) / 100;
    // 두께가 변하는 층보다 아래는 평평하다
    const flatRecipe = vary >= 0 && g[0] > vary ? { kind: 'floor' as const, profile: el.recipe.profile } : el.recipe;
    // 노출 측면은 맨 위 재료가 든 조각에만
    const { face, ...rest } = flatRecipe;
    const recipe = face && g[0] < faceCount(layers) ? { ...rest, face } : rest;
    return { ...el, recipe, params: z ? { ...params, baseOffset: z } : params };
  };
  return { el, level: level.id, ifcClass: type.ifcClass, main, pieces: groups.map((g, i) => ({ piece: place(g, i), layers: layers.slice(...g) })) };
}

// ───────── 문·창 (결정사항 2026-12-27 (3)) ─────────
/**
 * 놓은 문·창 하나를 패밀리와 끊고, 지금 값으로 만든 부재마다 모델 인플레이스 하나로 바꾼다. 벽의 구멍은 구멍만 있는 개구부로 남는다.
 * 같은 유형의 다른 문·창은 그대로. 결과는 부재들의 id
 */
export function explodeFamily(tx: Transaction, el: FamilyElement, registry: ParameterRegistry, newId: IdSource): GlobalId[] {
  const q = tx.query();
  const all = Families.of(q, registry);
  const shape = all.shape(el);
  const type = q.typeOf(el.id);
  const family = type?.family ? q.get(type.family, 'family') : undefined;
  const level = q.levelOf(el.id);
  if (!shape || !type || !family || !level || family.category === 'opening') return [];
  const host = all.host(el.id);
  const { baseOffset } = el.params;
  const nameOf = new Map(family.forms.map((f) => [f.id, f.name]));
  // 되풀이한 형상(난간 살, 선반)은 부재 하나로 묶는다
  const own1 = new Map<GlobalId, FamilySolid[]>();
  for (const x of shape.own) own1.set(x.id, [...(own1.get(x.id) ?? []), x]);
  const pieces = [...own1].map(([formId, list]): Element => {
    const s = list[0]!;
    const forms = list.flatMap(({ solid: f }): InPlaceForm[] => {
      if (f.kind === 'sweep3d') return [{ id: newId(), kind: 'sweep3d', profile: f.profile, path: f.path, ...(f.endProfile ? { endProfile: f.endProfile } : {}) }];
      if (f.kind !== undefined && f.kind !== 'extrude') return [];
      const form = { id: newId(), profile: f.profile, start: f.z0, end: f.z1 };
      return [f.kind === 'extrude' ? { kind: 'extrude', plane: f.plane, ...form } : form];
    });
    return {
      kind: 'element', ifcClass: 'IfcBuildingElementProxy', id: newId(), name: `${el.name} - ${nameOf.get(formId) ?? ''}`,
      recipe: { kind: 'inPlace', forms },
      params: { ...(baseOffset ? { baseOffset } : {}), ...(s.part !== 'none' ? { part: s.part } : {}), ...(s.material ? { material: s.material } : {}), ...(s.finish ? { finish: s.finish } : {}) },
    };
  });
  // 창의 비워 둔 자리에 끼운 문처럼 다른 문·창이 이미 뚫은 자리면 구멍을 따로 남기지 않는다
  const holes = host ? all.openings(host.id) : [];
  const own = holes.find((o) => o.id === el.id);
  const along = all.frame(el)?.x ?? [1, 0];
  /** 그 구분에서 뚫는 자리 [왼쪽, 아래, 오른쪽, 위] */
  const cut = (o: WallOpening, part: BuiltinPart) => {
    const { region, z0, z1 } = o.cuts[part];
    const xs = region.outer.map((p) => p[0] * along[0] + p[1] * along[1]);
    return [Math.min(...xs), z0, Math.max(...xs), z1] as const;
  };
  const T = 0.01;
  const covers = (o: WallOpening) => PART_ROLES.every((part) => {
    const [a, b] = [cut(o, part), cut(own!, part)];
    return a[0] <= b[0] + T && a[1] <= b[1] + T && a[2] >= b[2] - T && a[3] >= b[3] - T;
  });
  // 뚫지 않는 것(own 없음)은 남길 구멍도 없다
  const covered = own && holes.some((o) => o.id !== el.id && covers(o));
  const typeId = host && own && !covered ? holeType(tx, family, type, newId) : null;
  // 안에 든 패밀리는 한 겹만 푼다: 제자리에 놓인 문·창이 된다. 벽은 바깥 것이 뚫은 자리를 그대로 쓴다
  const frame = all.frame(el)!;
  const { values: _values, noCut: _noCut, handFlipped: _hand, shift = 0, ...where } = el.recipe;
  const inner = shape.nested.map((n) => {
    const t2 = nestedType(tx, n, newId);
    const [x, y, z] = n.at;
    const [moved, up] = [shift + y, Number(baseOffset ?? 0) + z];
    const name = `${el.name} - ${n.item.name}${n.item.repeat ? ` ${n.turn + 1}` : ''}`;
    const params: Element['params'] = up ? { baseOffset: up } : {};
    if (onFloor(n.item.family.category)) {
      const angle = Math.round((((Math.atan2(frame.x[1], frame.x[0]) * 180) / Math.PI + n.angle) % 360 + 360) % 360 * 1e6) / 1e6 % 360;
      const at: Point2 = [frame.origin[0] + frame.x[0] * x + frame.y[0] * y, frame.origin[1] + frame.x[1] * x + frame.y[1] * y];
      const item: Element = { kind: 'element', ifcClass: CLASS_OF[n.item.family.category], id: newId(), name, recipe: { kind: 'family', at, ...(angle ? { angle } : {}), ...(n.handFlipped ? { handFlipped: true } : {}), ...(Object.keys(t2.instance).length ? { values: t2.instance } : {}) }, params };
      return { item, typeId: t2.typeId, wall: null };
    }
    const item: Element = {
      kind: 'element', ifcClass: CLASS_OF[n.item.family.category], id: newId(), name,
      recipe: {
        ...where, at: [frame.origin[0] - frame.y[0] * shift + frame.x[0] * x, frame.origin[1] - frame.y[1] * shift + frame.x[1] * x],
        ...(n.handFlipped ? { handFlipped: true } : {}), ...(moved ? { shift: moved } : {}), ...(host ? { noCut: true } : {}), ...(Object.keys(t2.instance).length ? { values: t2.instance } : {}),
      },
      params,
    };
    return { item, typeId: t2.typeId, wall: host?.id ?? null };
  });
  for (const r of q.all('relation')) if (r.related === el.id || r.relating === el.id) tx.remove(r.id);
  tx.remove(el.id);
  for (const p of pieces) tx.add(p, relation('contains', level.id, p.id, newId));
  for (const { item, typeId: ty, wall } of inner) tx.add(item, relation('contains', level.id, item.id, newId), relation('definesByType', ty, item.id, newId), ...(wall ? [relation('hosts', wall, item.id, newId)] : []));
  if (host && typeId) {
    const keys = new Set(tx.get(tx.get(typeId, 'type')!.family!, 'family')!.params.filter((p) => p.scope === 'instance').map((p) => p.key));
    const values = Object.fromEntries(Object.entries(el.recipe.values ?? {}).filter(([k]) => keys.has(k)));
    const { values: _v, ...recipe } = el.recipe;
    const hole: Element = { kind: 'element', ifcClass: 'IfcOpeningElement', id: newId(), name: `${el.name} - ${t('element.opening')}`, recipe: { ...recipe, ...(Object.keys(values).length ? { values } : {}) }, params: baseOffset ? { baseOffset } : {} };
    tx.add(hole, relation('contains', level.id, hole.id, newId), relation('definesByType', typeId, hole.id, newId), relation('hosts', host.id, hole.id, newId));
  }
  return [...pieces.map((p) => p.id), ...inner.map((x) => x.item.id)];
}

/** 내용이 같은가. 적힌 순서는 보지 않는다 */
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const freeName = (name: string, taken: (n: string) => boolean): string => {
  let n = name;
  while (taken(n)) n = tf('wallType.copyName', { name: n });
  return n;
};

/** 안에 들어 있던 패밀리를 문서의 패밀리와 유형으로. 내용이 같은 것이 있으면 그것을 쓴다. 값은 모두 적어 두므로 기본값은 견주지 않는다 */
function nestedType(tx: Transaction, n: NestedShape, newId: IdSource): { typeId: GlobalId; instance: FamilyValues } {
  const q = tx.query();
  const { name, sourceId, ...def } = n.item.family;
  const shape = (f: FamilyDef) => [f.params.map((p) => [p.key, p.name, p.dataType, p.scope, p.formula ?? null]), f.forms, f.voids ?? null, f.symbol ?? null, f.nested ?? null, !!f.shared];
  const valuesOf = (scope: 'type' | 'instance'): FamilyValues => Object.fromEntries(def.params.filter((p) => p.scope === scope && !p.formula).map((p) => [p.key, Object.hasOwn(n.values, p.key) ? n.values[p.key]! : p.value]));
  const mine = q.families(def.category);
  const same = mine.find((f) => equal(shape(f), shape(def)));
  let family: Family;
  if (same) family = same;
  else {
    // 원본이 문서에 있으면(그 뒤에 고친 것) 다른 패밀리다: 파일을 다시 불러올 때 헷갈리지 않게 원본 표시를 뺀다
    const known = q.families().some((f) => f.id === sourceId || f.sourceId === sourceId);
    family = { kind: 'family', id: newId(), name: freeName(name, (x) => mine.some((f) => f.name === x)), ...(known ? {} : { sourceId }), ...def };
    tx.add(family);
  }
  const values = valuesOf('type');
  const types = q.familyTypes(family.id);
  const full = (x: ElementType) => Object.fromEntries(family.params.filter((p) => p.scope === 'type' && !p.formula).map((p) => [p.key, x.values && Object.hasOwn(x.values, p.key) ? x.values[p.key]! : p.value]));
  const old = types.find((x) => equal(full(x), values));
  if (old) return { typeId: old.id, instance: valuesOf('instance') };
  const type: ElementType = { kind: 'type', ifcClass: `${CLASS_OF[def.category]}Type`, id: newId(), name: freeName(n.item.typeName, (x) => types.some((y) => y.name === x)), family: family.id, values, params: {} };
  tx.add(type);
  return { typeId: type.id, instance: valuesOf('instance') };
}

/** 그 문·창과 똑같이 벽을 뚫는 개구부 유형. 크기와 보이드에 쓰는 파라미터만 남긴 패밀리로, 같은 것이 있으면 그것을 쓴다 */
function holeType(tx: Transaction, family: Family, type: ElementType, newId: IdSource): GlobalId {
  const q = tx.query();
  const need = new Set<string>(['W', 'H']);
  const visit = (e: Expr | undefined): void => {
    if (typeof e !== 'string') return;
    for (const n of namesIn(e)) {
      if (need.has(n)) continue;
      need.add(n);
      visit(family.params.find((p) => p.key === n)?.formula);
    }
  };
  for (const k of ['W', 'H']) visit(family.params.find((p) => p.key === k)?.formula);
  for (const v of family.voids ?? []) for (const x of [v, ...(v.deep ?? [])]) x.rect.forEach(visit);
  for (const d of (family.voids ?? []).flatMap((v) => v.deep ?? [])) [d.from, d.to, d.when].forEach(visit);
  const params = family.params.filter((p) => need.has(p.key));
  const values = Object.fromEntries(Object.entries(type.values ?? {}).filter(([k]) => params.some((p) => p.key === k)));
  // 기본값은 유형의 값이 가리므로 견주지 않는다
  const shape = (f: Family) => [f.params.map((p) => [p.key, p.scope, p.formula ?? null]), f.voids ?? null];
  let hole = q.families('opening').find((f) => equal(shape(f), shape({ ...family, params })) && params.every((p) => Object.hasOwn(values, p.key) || f.params.find((x) => x.key === p.key)?.value === p.value));
  if (!hole) {
    hole = { kind: 'family', id: newId(), name: freeName(tf('explode.holeName', { name: family.name }), (n) => q.families('opening').some((f) => f.name === n)), category: 'opening', params, forms: [], ...(family.voids ? { voids: family.voids } : {}) };
    tx.add(hole);
  }
  const types = q.familyTypes(hole.id);
  const old = types.find((x) => equal(x.values ?? {}, values));
  if (old) return old.id;
  const made: ElementType = { kind: 'type', ifcClass: 'IfcOpeningElementType', id: newId(), name: freeName(type.name, (n) => types.some((x) => x.name === n)), family: hole.id, values, params: {} };
  tx.add(made);
  return made.id;
}
