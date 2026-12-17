// 화면 숫자 표기. 길이는 mm, 0.01 단위.
export const fmt = (v: number): string => (Math.round(v * 100) / 100 + 0).toFixed(2);
/** 끝의 0과 소수점을 뺀 표기: 3000.50 → 3000.5, 3000.00 → 3000 */
export const fmtS = (v: number): string => fmt(v).replace(/\.?0+$/, '');
/** 증분으로 반올림 (inc 0이면 0.01) */
export const roundTo = (v: number, inc: number): number => {
  const r = inc > 0 ? Math.round(v / inc) * inc : v;
  const out = Math.round(r * 100) / 100;
  return Object.is(out, -0) ? 0 : out;
};
