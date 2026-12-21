// 요소 → 압출 형상 목록 (요소 기준면 = 레벨 + 기준 간격띄우기에서 높이 mm).
// 일반 익스트루전은 솔리드 하나, 모델 인플레이스는 솔리드·보이드 여러 개. 화면·스냅·IFC·커널이 함께 쓴다.
import type { SolidForm } from '../geometry/kernel';
import type { ParameterRegistry } from './parameters';
import type { Element } from './types';

export function elementForms(el: Element, registry: ParameterRegistry): SolidForm[] {
  const r = el.recipe;
  if (r.kind === 'extrusion') return [{ void: false, profile: r.profile, z0: 0, z1: Number(registry.valueOf(el.params, 'height')) }];
  return r.forms.map((f) => ({ void: !!f.void, profile: f.profile, ...formSpan(f) }));
}

/** 형상의 아래·위 높이: 끝이 시작보다 낮으면(아래로 압출) 뒤집어서 */
export const formSpan = (f: { readonly start: number; readonly end: number }): { z0: number; z1: number } => ({ z0: Math.min(f.start, f.end), z1: Math.max(f.start, f.end) });

/** 불리언이 필요한가 (형상 커널을 거쳐야 하는가) */
export const needsKernel = (el: Element): boolean => el.recipe.kind === 'inPlace' && (el.recipe.forms.length > 1 || !!el.recipe.forms[0]?.void);
