// 재료와 마감색을 어디서 쓰는가 (지우기 전 확인, 재료 창), 겉에 보이는 색
import type { GlobalId } from './globalId';
import { familyFinishes, familyMaterials } from './family';
import type { ModelQuery } from './query';
import type { View } from './types';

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

/** 마감색을 쓰는 곳의 이름들 */
export function finishUse(q: ModelQuery, id: GlobalId): string[] {
  return [
    ...q.all('type').filter((t) => t.layers?.some((l) => l.finish === id)).map((t) => t.name),
    ...q.families().filter((f) => familyFinishes(f).includes(id)).map((f) => f.name),
    ...q.all('type').filter((x) => x.family && Object.values(x.values ?? {}).includes(id)).map((x) => `${q.get(x.family!, 'family')?.name ?? ''} ${x.name}`),
    ...q.all('element').filter((e) => e.params.finish === id || (e.recipe.kind === 'family' && Object.values(e.recipe.values ?? {}).includes(id)) || (e.recipe.kind === 'inPlace' && e.recipe.forms.some((f) => f.finish === id))).map((e) => e.name),
  ];
}

/** 단열재인가 (재료의 이름으로 안다). 외벽의 법정 면적을 구조 중심선으로 잴지 정한다 */
export const isInsulation = (name: string | undefined): boolean => !!name && /단열|insul|스티로폼|비드법|압출법|우레탄|그라스울|글라스울|유리면|미네랄울|암면|페놀폼|\b(EPS|XPS|PIR|PF)\b/i.test(name);

export const COLOR_PATTERN = '^#[0-9a-f]{6}$';

/** 겉에 보이는 색: 마감색, 없으면 재료의 기본색. 둘 다 없으면 null (회색으로 그린다) */
export const surfaceColor = (q: ModelQuery, material: GlobalId | null, finish?: GlobalId | null): string | null =>
  (finish && q.get(finish, 'finish')?.color) || (material && q.get(material, 'material')?.color) || null;

/** 뷰를 재료의 색으로 그리는가 */
export const isColored = (v: Pick<View, 'viewType' | 'colored'> | null | undefined): boolean => v?.colored ?? v?.viewType === '3d';
