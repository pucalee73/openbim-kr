// 재료를 어디서 쓰는가 (지우기 전 확인, 재료 창)
import type { GlobalId } from './globalId';
import { familyMaterials } from './family';
import type { ModelQuery } from './query';

/** 재료를 쓰는 곳의 이름들: 벽 유형, 패밀리와 그 유형, 요소(솔리드 포함), 기본 재료(프로젝트) */
export function materialUse(q: ModelQuery, id: GlobalId): string[] {
  const p = q.project();
  return [
    ...(Object.values(p.defaultMaterials ?? {}).includes(id) ? [p.name] : []),
    ...q.all('type').filter((t) => t.layers?.some((l) => l.material === id)).map((t) => t.name),
    ...q.families().filter((f) => familyMaterials(f).includes(id)).map((f) => f.name),
    ...q.all('type').filter((x) => x.family && Object.values(x.values ?? {}).includes(id)).map((x) => `${q.get(x.family!, 'family')?.name ?? ''} ${x.name}`),
    ...q.all('element').filter((e) => e.params.material === id || (e.recipe.kind === 'family' && Object.values(e.recipe.values ?? {}).includes(id)) || (e.recipe.kind === 'inPlace' && e.recipe.forms.some((f) => f.material === id))).map((e) => e.name),
  ];
}
