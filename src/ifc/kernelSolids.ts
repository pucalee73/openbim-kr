// IFC 내보내기에 필요한 커널 결과: 인플레이스의 체적·높이 범위, 스윕 형상의 메시.
import type { GeometryKernel, SolidForm, SolidResult } from '../geometry/kernel';
import type { SolidMesh } from './exportExtrusions';

export interface ElementSolids {
  /** mm³ */
  readonly volume: number;
  /** 요소 기준면에서 아래·위 높이 (mm) */
  readonly zRange?: readonly [number, number];
  readonly sweepMeshes?: readonly (SolidMesh | undefined)[];
  /** 스윕이 다른 형상과 섞인 요소: 합치고 뺀 전체 결과의 메시 */
  readonly mesh?: SolidMesh;
}

const isSweep = (f: SolidForm) => f.kind === 'sweep' || f.kind === 'sweep3d';

/** 스윕이 있어 커널 결과 없이는 내보낼 수 없는가 */
export const needsMesh = (forms: readonly SolidForm[]): boolean => forms.some(isSweep);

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
