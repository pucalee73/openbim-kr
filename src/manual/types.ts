// 사용법과 업데이트의 형식 (결정사항 2026-12-29 (13)). 화면, 클로드의 도구, 웹 문서(manual.md)가 같은 데이터를 쓴다.
export const MANUAL_GROUPS = ['start', 'view', 'build', 'inplace', 'modify', 'output', 'claude', 'more'] as const;
export type ManualGroup = (typeof MANUAL_GROUPS)[number];

/** 글 속의 [단추]는 화면에 있는 이름과 같아야 하고, `키`는 누르는 키나 넣는 값 (tests/unit/manual.test.ts가 확인) */
export interface ManualText {
  readonly title: string;
  readonly lead: string;
  readonly steps: readonly string[];
  readonly notes: readonly string[];
  /** 안 되는 것 */
  readonly limits: readonly string[];
  readonly keys?: readonly (readonly string[])[];
}
export interface ManualSection extends ManualText {
  readonly id: string;
  readonly group: ManualGroup;
}

export interface UpdateText {
  readonly title: string;
  readonly items: readonly string[];
}
/** 최신이 맨 앞. id = 날짜-그날의 순서(두 자리)라 글자 순서로 견줄 수 있다 */
export interface Update extends UpdateText {
  readonly id: string;
  /** 관련 사용법의 id */
  readonly see: readonly string[];
}
export const updateDate = (u: { readonly id: string }): string => u.id.slice(0, 10);
