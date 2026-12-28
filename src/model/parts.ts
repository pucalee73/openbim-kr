// 요소 구분: 처음부터 있는 여덟(PART_ROLES)과 사용자가 만든 구분(kind: 'part'). 결정사항 2026-12-27 (8)
import { stored, t } from '../i18n';
import type { GlobalId } from './globalId';
import type { ModelQuery } from './query';
import { PART_ROLES, type BuiltinPart, type CustomPart, type PartRole } from './types';

/** 사용자가 만들 수 있는 구분의 수. 뷰 조절 막대가 좁은 화면에서도 두 줄을 넘지 않는 만큼 */
export const MAX_CUSTOM_PARTS = 8;
/** 구분 이름의 최대 글자 수 */
export const MAX_PART_NAME = 10;

export const isBuiltinPart = (p: string): p is BuiltinPart => (PART_ROLES as readonly string[]).includes(p);
/** 이름순 */
export const customParts = (q: ModelQuery): CustomPart[] => q.all('part').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
/** 고를 수 있는 모든 구분. 늘어놓는 순서: 기본 → 사용자가 만든 것 → 구분없음 */
export const allParts = (q: ModelQuery): PartRole[] => [...PART_ROLES.filter((p) => p !== 'none'), ...customParts(q).map((p) => p.id), 'none'];
export const isPart = (q: ModelQuery, p: unknown): p is PartRole => typeof p === 'string' && (isBuiltinPart(p) || !!q.get(p, 'part'));
/** 모델에 저장하는 이름을 지을 때 */
export const storedPartName = (q: ModelQuery, p: PartRole): string => (isBuiltinPart(p) ? stored(`part.${p}`) : (q.get(p, 'part')?.name ?? p));
export const partName = (q: ModelQuery, p: PartRole): string => (isBuiltinPart(p) ? t(`part.${p}`) : (q.get(p, 'part')?.name ?? p));

/** 한 요소 안에서 이기는 순서. 사용자가 만든 구분은 구분없음 바로 앞, 저희끼리는 id순 (이름을 바꿔도 형상이 바뀌지 않게) */
export function orderedParts(list: Iterable<PartRole>): PartRole[] {
  const set = new Set(list);
  return [...PART_ROLES.filter((p) => p !== 'none' && set.has(p)), ...[...set].filter((p) => !isBuiltinPart(p)).sort(), ...(set.has('none') ? (['none'] as const) : [])];
}

/** 구분을 적어 둔 곳들: [구분, 그것이 있는 객체의 id와 이름]. 뷰의 표시 필터는 빼고 */
export function* partRefs(q: ModelQuery): Generator<readonly [string, { readonly id: GlobalId; readonly name: string }]> {
  for (const e of q.all('element')) {
    if (typeof e.params?.part === 'string') yield [e.params.part, e];
    if (e.recipe?.kind === 'inPlace' && Array.isArray(e.recipe.forms)) for (const f of e.recipe.forms) if (f.part) yield [f.part, e];
  }
  for (const x of q.all('type')) if (Array.isArray(x.layers)) for (const l of x.layers) if (l.part) yield [l.part, x];
  for (const f of q.all('family')) if (Array.isArray(f.forms)) for (const x of f.forms) if (x.part) yield [x.part, f];
  for (const u of q.all('underlay')) for (const p of [u.part, ...Object.values(u.layerParts ?? {})]) if (p) yield [p, u];
}
/** 그 구분을 쓰는 것들의 이름 (같은 객체는 한 번) */
export const partUse = (q: ModelQuery, id: GlobalId): string[] => [...new Map([...partRefs(q)].filter(([p]) => p === id).map(([, e]) => [e.id, e.name])).values()];
