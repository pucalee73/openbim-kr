// 데이터 모델 → 임시 IFC 내보내기 입력. 작업 7에서 모델을 직접 읽는 내보내기로 교체한다.
import type { ParameterRegistry } from '../model/parameters';
import { elementPart, elementParts } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import { ModelQuery } from '../model/query';
import type { ModelDoc } from '../model/types';
import type { ElementSolids } from './kernelSolids';
import type { ExportLevel, ExtrusionInput } from './exportExtrusions';

/**
 * @param solids 모델 인플레이스의 커널 결과(체적·높이 범위·스윕 메시). 없으면 그 요소의 Volume 물량을 쓰지 않는다. 스윕이 있는 요소는 반드시 있어야 한다
 */
export function extrusionInputsFromModel(doc: ModelDoc, registry: ParameterRegistry, solids?: ReadonlyMap<GlobalId, ElementSolids>): ExtrusionInput[] {
  const q = new ModelQuery(doc);
  return q.levels().flatMap((level) =>
    q.elementsOn(level.id).map((el): ExtrusionInput => {
      const base = { globalId: el.id, name: el.name, baseElevation: q.baseZ(el, registry), levelId: level.id, part: elementPart(el, registry) };
      const r = el.recipe;
      if (r.kind === 'inPlace') {
        const parts = elementParts(el, registry);
        const { parts: ps, ...whole }: Partial<ElementSolids> = solids?.get(el.id) ?? {};
        const empty = { ...base, profile: [], height: 0 };
        if (parts.length === 1) return { ...empty, part: parts[0]!.part, forms: parts[0]!.forms, ...whole };
        // 다 잘려 나간 구성은 쓸 형상이 없다
        return { ...empty, parts: parts.map((p, i) => ({ ...p, ...ps?.[i] })).filter((p) => p.volume === undefined || p.volume > 0), volume: ps ? whole.volume : undefined };
      }
      return { ...base, profile: r.profile.outer, arcs: r.profile.arcs, holes: r.profile.holes, height: Number(registry.valueOf(el.params, 'height')) };
    }),
  );
}

/** 레벨 목록 → IFC 내보내기 옵션 */
export function levelsFromModel(doc: ModelDoc): ExportLevel[] {
  return new ModelQuery(doc).levels().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }));
}
