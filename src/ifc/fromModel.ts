// 데이터 모델 → 임시 IFC 내보내기 입력. 작업 7에서 모델을 직접 읽는 내보내기로 교체한다.
import type { ParameterRegistry } from '../model/parameters';
import { ModelQuery } from '../model/query';
import type { ModelDoc } from '../model/types';
import type { ExportLevel, ExtrusionInput } from './exportExtrusions';

export function extrusionInputsFromModel(doc: ModelDoc, registry: ParameterRegistry): ExtrusionInput[] {
  const q = new ModelQuery(doc);
  return q.levels().flatMap((level) =>
    q.elementsOn(level.id).map((el) => ({
      globalId: el.id,
      name: el.name,
      profile: el.recipe.profile.outer,
      arcs: el.recipe.profile.arcs,
      holes: el.recipe.profile.holes,
      baseElevation: q.baseZ(el, registry),
      levelId: level.id,
      height: Number(registry.valueOf(el.params, 'height')),
    })),
  );
}

/** 레벨 목록 → IFC 내보내기 옵션 */
export function levelsFromModel(doc: ModelDoc): ExportLevel[] {
  return new ModelQuery(doc).levels().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }));
}
