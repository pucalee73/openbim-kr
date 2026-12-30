// IFC 내보내기에 필요한 커널 결과: 인플레이스의 체적·높이 범위, 스윕 형상의 메시.
import type { GeometryKernel, SolidForm, SolidResult } from '../geometry/kernel';
import type { SolidMesh } from './exportExtrusions';
import { elementParts } from '../model/forms';
import { bodySolids, Families, isFamily, sharedShapes } from '../model/family';
import type { ParameterRegistry } from '../model/parameters';
import type { ModelQuery } from '../model/query';
import type { Element } from '../model/types';

export interface ElementSolids {
  /** 구성이 섞인 요소: 구성마다 (elementParts와 같은 순서) */
  readonly parts?: readonly ElementSolids[];
  /** mm³ */
  readonly volume: number;
  /** 요소 기준면에서 아래·위 높이 (mm) */
  readonly zRange?: readonly [number, number];
  readonly sweepMeshes?: readonly (SolidMesh | undefined)[];
  /** 스윕이 다른 형상과 섞인 요소: 합치고 뺀 전체 결과의 메시 */
  readonly mesh?: SolidMesh;
}

const isSweep = (f: SolidForm) => f.kind === 'sweep' || f.kind === 'sweep3d' || f.kind === 'mesh';

/** 스윕이 있어 커널 결과 없이는 내보낼 수 없는가 */
export const needsMesh = (forms: readonly SolidForm[]): boolean => forms.some((f) => isSweep(f) || !!f.carve?.some(isSweep));

export async function elementSolids(kernel: GeometryKernel, forms: readonly SolidForm[]): Promise<ElementSolids> {
  const [whole, ...parts] = await Promise.all([
    kernel.build({ forms }),
    // 스윕은 형상 하나씩 따로 (불리언은 IFC에서 하므로 보이드도 솔리드로)
    ...forms.map((f): Promise<SolidResult | undefined> => (isSweep(f) ? kernel.build({ forms: [{ ...f, void: false }] }) : Promise.resolve(undefined))),
  ]);
  const curved = forms.some((f) => f.kind !== undefined);
  const mesh = forms.length > 1 && needsMesh(forms) && whole.indices.length ? { mesh: whole } : {};
  return { volume: whole.volume, ...(curved ? { zRange: whole.zRange ?? undefined, sweepMeshes: parts } : {}), ...mesh };
}

/** 요소 하나: 구성이 섞였으면 구성마다 따로 */
export async function solidsOf(kernel: GeometryKernel, el: Element, registry: ParameterRegistry, q: ModelQuery): Promise<ElementSolids> {
  // 패밀리: 자기 좌표계의 스윕만. 순서는 몸의 솔리드들, 그다음 따로 세는 안의 패밀리들 (fromModel과 같게)
  if (isFamily(el)) {
    const shape = Families.of(q, registry).build(el, true);
    const forms = [...bodySolids(shape), ...sharedShapes(shape).flatMap((x) => x.solids)].map((x) => x.solid);
    return { volume: 0, sweepMeshes: await Promise.all(forms.map((f) => (isSweep(f) ? kernel.build({ forms: [f] }) : undefined))) };
  }
  const parts = await Promise.all(elementParts(el, registry, q).map((p) => elementSolids(kernel, p.forms)));
  return parts.length === 1 ? parts[0]! : { volume: parts.reduce((n, p) => n + p.volume, 0), parts };
}
