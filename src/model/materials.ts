// 재료를 어디서 쓰는가 (지우기 전 확인, 재료 창)
import type { GlobalId } from './globalId';
import type { ModelQuery } from './query';

/** 재료를 쓰는 곳의 이름들: 벽 유형, 요소(솔리드 포함), 기본 재료(프로젝트) */
export function materialUse(q: ModelQuery, id: GlobalId): string[] {
  const p = q.project();
  return [
    ...(Object.values(p.defaultMaterials ?? {}).includes(id) ? [p.name] : []),
    ...q.all('type').filter((t) => t.layers?.some((l) => l.material === id)).map((t) => t.name),
    ...q.all('element').filter((e) => e.params.material === id || (e.recipe.kind === 'inPlace' && e.recipe.forms.some((f) => f.material === id))).map((e) => e.name),
  ];
}
