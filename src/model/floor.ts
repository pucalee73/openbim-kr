// 바닥 (IfcSlab, 결정사항 2026-12-26): 경계선 + 유형의 레이어(위 → 아래). 윗면 = 레벨 + 기준 간격띄우기. 형상은 저장하지 않는다.
import { isHollow, type CeilingRecipe, type Element, type FloorRecipe, type WallLayer } from './types';
import { isWall, type MaterialPreset } from './wall';

export type FloorElement = Element & { readonly recipe: FloorRecipe };
export const isFloor = (el: Element | undefined): el is FloorElement => el?.recipe.kind === 'floor';
export type CeilingElement = Element & { readonly recipe: CeilingRecipe };
export const isCeiling = (el: Element | undefined): el is CeilingElement => el?.recipe.kind === 'ceiling';
/** 경계선으로 그리는 판: 바닥과 천장 */
export const isPlate = (el: Element | undefined): el is FloorElement | CeilingElement => isFloor(el) || isCeiling(el);
/** 구분과 재료를 유형의 레이어마다 정하는 요소 */
export const isLayered = (el: Element | undefined): boolean => isWall(el) || isPlate(el);
/** 익스플로드할 수 있는 요소 */
export const canExplode = (el: Element | undefined): boolean => isWall(el) || isFloor(el) || (el?.recipe.kind === 'family' && el.ifcClass !== 'IfcOpeningElement');

/** 노출 측면을 따로 그리는 맨 위(천장은 맨 아래) 재료의 레이어 수: 재료와 마감색이 같은 이웃 레이어는 함께 */
export function faceCount(layers: readonly WallLayer[], ceiling = false): number {
  const list = ceiling ? [...layers].reverse() : layers;
  const first = list[0];
  if (!first || isHollow(first) || first.part === 'structure') return 0;
  const n = list.findIndex((l) => isHollow(l) || l.material !== first.material || l.finish !== first.finish || l.part !== first.part);
  return n < 0 ? list.length : n;
}

/** 옆면을 막는 판의 두께 (콜리, 결정사항 2026-12-30) */
export const SIDE_THICKNESS = 50;
/** 새 바닥의 옆면을 막을 유형인가: 가릴 마감 재료가 있는 것. 콘크리트뿐인 슬라브는 그대로 */
export const hidesSides = (layers: readonly WallLayer[]): boolean => layers.some((l) => l.part !== 'structure');

export interface FloorTypePreset {
  readonly name: string;
  readonly layers: readonly (Omit<WallLayer, 'material'> & { readonly material: MaterialPreset })[];
}
const slab = { material: '콘크리트', thickness: 150, part: 'structure' } as const;
/** 처음 들어 있는 바닥 유형 (12-26 콜리: 주택 바닥 마감 120 = 경량기포 60 + 시멘트몰탈(온수난방) 50 + 지정마루 10, 슬라브 150) */
export const FLOOR_PRESETS: readonly FloorTypePreset[] = [
  {
    name: '주택 바닥 - 마감 120 + 슬라브 150',
    layers: [
      { material: '지정마루', thickness: 10, part: 'interior' },
      { material: '시멘트몰탈(온수난방)', thickness: 50, part: 'interior' },
      { material: '경량기포', thickness: 60, part: 'interior', afterWalls: true },
      slab,
    ],
  },
  { name: '콘크리트 슬라브 150', layers: [slab] },
];
