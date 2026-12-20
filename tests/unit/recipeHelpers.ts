// 테스트 도우미: 일반 익스트루전 요소의 프로파일 (인플레이스면 실패)
import type { Element, Profile } from '../../src/model/types';

export function profileOf(el: Element): Profile {
  if (el.recipe.kind !== 'extrusion') throw new Error(`일반 익스트루전이 아님: ${el.recipe.kind}`);
  return el.recipe.profile;
}
