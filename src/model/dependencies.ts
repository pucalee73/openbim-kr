// 의존성: 변경된 객체로부터 형상을 다시 계산해야 하는 요소를 찾는다.
//
// 규칙 (관계가 곧 의존성 그래프의 간선)
// - 요소 자체가 바뀜 → 그 요소
// - 레벨이 바뀜(높이 등) → 그 레벨에 속한 요소 전부 + 상단 구속이 그 레벨인 벽
// - 유형이 바뀜 → 그 유형의 인스턴스 전부
// - contains / definesByType 관계가 생기거나 없어짐 → 그 관계의 요소
// - 프로젝트의 기본 재료가 바뀜 → 모든 요소 (재료 자체의 이름·굵기는 형상과 무관)
// - 벽이 바뀌거나 joins 관계가 바뀜 → 접합한 벽들도 (모서리). 벽과 바닥이 만나면 서로
// - 문·창과 붙은 벽은 서로 (벽을 뚫고, 벽을 따라간다). 익스플로드한 벽은 맞붙은 조각까지. 패밀리가 바뀜 → 그 유형들의 문·창 전부
// - 바닥이나 천장이 바뀜 → 그 자리와 겹치거나 닿은 천장 (막음판)
// - aggregates 관계 → 형상 영향 없음
// 변경 전과 후 모델을 모두 살펴서, 옮겨 간 요소와 떠난 요소를 함께 잡는다.
import { regionOf } from '../geometry/clip';
import { apart, boxOf } from '../geometry/prism';
import { isCeiling, isFloor, isPlate } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { ModelQuery } from './query';
import type { Element, Entity, ModelDoc } from './types';
import { isWall, wallBand, wallPlan, wallWidth } from './wall';
import { WallJoins } from './wallJoin';

export interface EntityPatch {
  readonly id: string;
  /** 변경 전 값. 없으면 새로 생긴 객체 */
  readonly before: Entity | undefined;
  /** 변경 후 값. 없으면 삭제된 객체 */
  readonly after: Entity | undefined;
}

export interface AffectedSet {
  /** 형상을 다시 계산할 요소 (현재 모델에 있는 것) */
  readonly regenerate: Set<GlobalId>;
  /** 삭제되어 화면에서 지울 요소 */
  readonly removed: Set<GlobalId>;
}

/** 층 높이를 읽는 패밀리로 만든 것인가: 다른 레벨이 움직여도 다시 만들어야 한다 */
const readsLevelH = (q: ModelQuery, el: Element): boolean => /\blevelH\b/.test(JSON.stringify(q.get(q.typeOf(el.id)?.family ?? ('' as GlobalId), 'family') ?? ''));

export function affectedElements(beforeDoc: ModelDoc, afterDoc: ModelDoc, patches: readonly EntityPatch[], registry: ParameterRegistry): AffectedSet {
  const qb = ModelQuery.of(beforeDoc);
  const qa = ModelQuery.of(afterDoc);
  const hit = new Set<GlobalId>();

  const visit = (e: Entity | undefined, q: ModelQuery) => {
    if (!e) return;
    switch (e.kind) {
      case 'element':
        hit.add(e.id);
        break;
      case 'level':
        for (const el of q.elementsOn(e.id)) hit.add(el.id);
        for (const el of q.all('element')) if (el.params.topLevel === e.id || (el.recipe.kind === 'family' && readsLevelH(q, el))) hit.add(el.id);
        break;
      case 'type':
        for (const el of q.instancesOf(e.id)) hit.add(el.id);
        break;
      case 'family':
        for (const type of q.familyTypes(e.id)) for (const el of q.instancesOf(type.id)) hit.add(el.id);
        break;
      case 'project': // 기본 재료가 바뀌면 재료를 따로 정하지 않은 곳이 모두 바뀐다
        for (const el of q.all('element')) hit.add(el.id);
        break;
      case 'relation':
        if (e.relType === 'contains' || e.relType === 'definesByType') hit.add(e.related);
        if (e.relType === 'joins' || e.relType === 'hosts') hit.add(e.relating), hit.add(e.related);
        break;
      default:
        break;
    }
  };
  for (const p of patches) {
    if (p.before?.kind === 'project' && p.after?.kind === 'project' && p.before.defaultMaterials === p.after.defaultMaterials) continue; // 이름만
    visit(p.before, qb);
    visit(p.after, qa);
  }

  // 접합한 벽, 그리고 같은 점에서 만나는 그 이웃까지 모서리가 달라진다. 바닥은 만나는 벽과 서로 맞물린다
  for (const q of [qb, qa]) {
    const kind = (id: GlobalId) => q.get(id, 'element')?.recipe.kind;
    const near = (id: GlobalId) => [...q.relatedOf('joins', id), ...q.relatingOf('joins', id)];
    let edge = [...hit].filter((id) => kind(id) === 'wall' || kind(id) === 'floor');
    for (let k = 0; k < 2; k++) edge = edge.flatMap(near).filter((id) => kind(id) === 'wall' && !hit.has(id) && hit.add(id));
    for (const id of [...hit]) if (kind(id) === 'wall') for (const f of near(id)) if (kind(f) === 'floor' || kind(f) === 'ceiling') hit.add(f);
  }

  // 천장의 막음판은 위 슬라브 밑면까지 서고 옆 천장에 닿으면 없다 → 바닥이나 천장이 바뀌면 겹치거나 닿은 천장도
  // 옆면을 막는 바닥도 옆 바닥이 닿으면 그 자리의 판이 없어진다
  const ceilings = [...new Map([qb, qa].flatMap((q) => q.all('element').filter((e) => isCeiling(e) || (isFloor(e) && e.params.closeSides === true)).filter(isPlate)).map((e) => [e.id, e])).values()];
  if (ceilings.length) {
    const boxes = [qb, qa].flatMap((q) => [...hit].flatMap((id) => ((e) => {
      if (isPlate(e)) return [boxOf(regionOf(e.recipe.profile))];
      if (!isWall(e) || !q.typeOf(e.id)) return [];
      const w = wallPlan(e, q, registry);
      const band = wallBand(w, 0, wallWidth(w.layers));
      return band ? [boxOf(regionOf(band))] : [];
    })(q.get(id, 'element'))));
    if (boxes.length) for (const c of ceilings) if (!hit.has(c.id) && ((b) => boxes.some((x) => !apart(b, x, 5)))(boxOf(regionOf(c.recipe.profile)))) hit.add(c.id);
  }

  for (const q of [qb, qa]) {
    if (!q.all('element').some((e) => e.recipe.kind === 'family')) continue;
    const joins = WallJoins.of(q, registry);
    const pieces = (w: GlobalId) => [w, ...joins.mates(w).map((m) => m.id)];
    const now = [...hit];
    for (const id of now) {
      const kind = q.get(id, 'element')?.recipe.kind;
      if (kind === 'wall') for (const w of pieces(id)) for (const x of q.relatedOf('hosts', w)) hit.add(x);
      if (kind === 'family') for (const host of q.relatingOf('hosts', id)) for (const w of pieces(host)) hit.add(w);
    }
  }

  const regenerate = new Set<GlobalId>();
  const removed = new Set<GlobalId>();
  for (const id of hit) {
    if (qa.get(id, 'element')) regenerate.add(id);
    else if (qb.get(id, 'element')) removed.add(id);
  }
  return { regenerate, removed };
}
