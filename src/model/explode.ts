// 익스플로드: 벽·바닥을 구조·마감 덩어리마다 따로 떨어진 벽·바닥으로 (결정사항 2026-12-26 (4)).
// 형상은 저장하지 않는다. 벽 조각은 나누기 전 벽의 선을 그대로 갖고(lineOffset) 접합은 wallJoin이 한 벽처럼 푼다.
// 바닥 조각은 경계가 같고 높이만 다르며, 벽과의 맞물림은 floorJoin이 한 바닥처럼 푼다.
import { t } from '../i18n';
import { newWallType, relation, type IdSource, type LayeredTypeClass } from './factory';
import { isFloor } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import type { ModelQuery } from './query';
import type { Transaction } from './store';
import type { Element, ElementType, WallLayer } from './types';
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
  const key = (ls: readonly WallLayer[]) => JSON.stringify(ls.map((l) => [l.material ?? null, l.finish ?? null, l.thickness, l.part, !!l.gap, !!l.air, !!l.variable]));
  const hit = types.find((x) => x.layers && key(x.layers) === key(layers));
  if (hit) return hit.id;
  const label = (l: WallLayer) => {
    const m = l.material ?? q.defaultMaterial(l.part);
    return `${(m && q.get(m, 'material')?.name) ?? t(`part.${l.part}`)}${l.finish ? ` ${q.get(l.finish, 'finish')?.name ?? ''}` : ''} ${l.thickness}`;
  };
  const name = `${t(`part.${layers.find((l) => !isHollow(l))!.part}`)} - ${layers.filter((l) => !isHollow(l)).map(label).join(' + ')}`;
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
    const recipe = vary >= 0 && g[0] > vary ? { kind: 'floor' as const, profile: el.recipe.profile } : el.recipe;
    return { ...el, recipe, params: z ? { ...params, baseOffset: z } : params };
  };
  return { el, level: level.id, ifcClass: type.ifcClass, main, pieces: groups.map((g, i) => ({ piece: place(g, i), layers: layers.slice(...g) })) };
}
