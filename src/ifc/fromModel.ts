// 데이터 모델 → 임시 IFC 내보내기 입력. 작업 7에서 모델을 직접 읽는 내보내기로 교체한다.
import type { ParameterRegistry } from '../model/parameters';
import { elementPart, elementParts } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import { ModelQuery } from '../model/query';
import { profileArea } from '../model/profile';
import { PART_ROLES, type ModelDoc, type PartRole, type WallLine } from '../model/types';
import { isWall, lineLength, lineOf, locationDepth, wallBands, wallEdge, wallHeight, wallPlan, wallWidth, type WallElement, type WallPlan } from '../model/wall';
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
        const parts = elementParts(el, registry, q);
        const { parts: ps, ...whole }: Partial<ElementSolids> = solids?.get(el.id) ?? {};
        const empty = { ...base, profile: [], height: 0 };
        if (parts.length === 1) return { ...empty, part: parts[0]!.part, forms: parts[0]!.forms, ...whole };
        // 다 잘려 나간 구성은 쓸 형상이 없다
        return { ...empty, parts: parts.map((p, i) => ({ ...p, ...ps?.[i] })).filter((p) => p.volume === undefined || p.volume > 0), volume: ps ? whole.volume : undefined };
      }
      if (isWall(el)) return { ...base, profile: [], height: 0, ...wallInput(el, q, registry) };
      if (r.kind !== 'extrusion') throw new Error(`모르는 레시피: ${el.id}`);
      return { ...base, profile: r.profile.outer, arcs: r.profile.arcs, holes: r.profile.holes, height: Number(registry.valueOf(el.params, 'height')) };
    }),
  );
}

/** 벽 → 자기 좌표계(원점 = 선의 시작, X = 시작 → 끝)의 레이어 띠와 치수 */
function wallInput(el: WallElement, q: ModelQuery, registry: ParameterRegistry): Pick<ExtrusionInput, 'wall' | 'forms' | 'parts' | 'part' | 'volume'> {
  const w = wallPlan(el, q, registry);
  const { a, b, mid } = w.line;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [cx, cy] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const m = mid && ([(mid[0] - a[0]) * cx + (mid[1] - a[1]) * cy, (mid[1] - a[1]) * cx - (mid[0] - a[0]) * cy] as const);
  const line: WallLine = { a: [0, 0], b: [L, 0], ...(m ? { mid: m } : {}) };
  const local: WallPlan = { ...w, line };
  const height = wallHeight(el, q, registry);
  const bands = wallBands(local)!;
  const volumeOf = (part: PartRole) => bands.reduce((n, x) => n + (x.part === part ? Math.abs(profileArea(x.profile)) * height : 0), 0);
  const bodies = PART_ROLES.flatMap((part) => {
    const forms = bands.filter((x) => x.part === part).map((x) => ({ void: false, profile: x.profile, z0: 0, z1: height }));
    return forms.length ? [{ part, forms, separate: true as const, volume: volumeOf(part) }] : [];
  });
  const width = wallWidth(w.layers);
  const ref = locationDepth(w.layers, w.location);
  const type = q.typeOf(el.id)!;
  return {
    wall: {
      type: { id: type.id, name: type.name, layers: w.layers },
      origin: a,
      dir: [cx, cy],
      line,
      // 레이어는 바깥 → 안. 뒤집지 않았으면 바깥이 +Y쪽이라 −Y로 쌓는다
      offset: w.flipped ? -ref : ref,
      sense: w.flipped ? 'POSITIVE' : 'NEGATIVE',
      length: lineLength(lineOf(wallEdge(local, width / 2)!)),
      width,
      height,
    },
    volume: bodies.reduce((n, x) => n + x.volume, 0),
    ...(bodies.length > 1 ? { parts: bodies } : { part: bodies[0]!.part, forms: bodies[0]!.forms }),
  };
}

/** 레벨 목록 → IFC 내보내기 옵션 */
export function levelsFromModel(doc: ModelDoc): ExportLevel[] {
  return new ModelQuery(doc).levels().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }));
}
