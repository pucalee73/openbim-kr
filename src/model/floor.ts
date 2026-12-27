// 바닥 (IfcSlab, 결정사항 2026-12-26): 경계선 + 유형의 레이어(위 → 아래). 윗면 = 레벨 + 기준 간격띄우기. 형상은 저장하지 않는다.
import type { CeilingRecipe, Element, FloorRecipe, WallLayer } from './types';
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
