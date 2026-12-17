// 용어 사전: 모든 UI 문구는 이 모듈을 거친다.
// 기본은 레빗 한국어판 용어, IFC 이름은 툴팁 등에 함께 보여 준다.
import terms from './terms.ko.json';

export interface Term {
  /** 화면에 보이는 한국어 용어 */
  label: string;
  /** 대응하는 IFC 엔티티 이름 (있을 때만) */
  ifc?: string;
}

const dictionary: Record<string, Term> = terms;

export type TermKey = keyof typeof terms;

/** 화면 용어를 돌려준다. 사전에 없는 키는 개발 중 바로 보이도록 키 자체를 표시한다. */
export function t(key: TermKey): string {
  return dictionary[key]?.label ?? `⟦${key}⟧`;
}

/** 자리 표시자 채우기: "높이 {h}" + { h: 3000 } → "높이 3000" */
export function tf(key: TermKey, vars: Readonly<Record<string, string | number>>): string {
  return t(key).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** 툴팁용: "레벨 (IfcBuildingStorey)" 형태 */
export function tWithIfc(key: TermKey): string {
  const term = dictionary[key];
  if (!term) return `⟦${key}⟧`;
  return term.ifc ? `${term.label} (${term.ifc})` : term.label;
}

export function allTerms(): Readonly<Record<string, Term>> {
  return dictionary;
}
