// 길이 단위는 mm. 반올림은 사용자 입력 단계에서만 한다.

export const INPUT_PRECISION = 0.01;

/** 사용자 입력 길이를 0.01 mm로 반올림. 계산 중간값에는 쓰지 않는다. */
export function roundInput(mm: number): number {
  const r = Math.round(mm * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

export const MM2_PER_M2 = 1e6;
export const MM3_PER_M3 = 1e9;
