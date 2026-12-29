// 숫자를 넣는 칸의 간단한 셈: 사칙연산과 괄호 (결정사항 2026-12-29 (14)). 수식을 저장하지는 않고 답만 쓴다.
import { evaluate } from '../model/expr';

/** "3600/2+150" → 1950. 셈할 수 없으면 NaN. 천 단위 쉼표와 끝의 mm는 무시한다 */
export function calc(input: string): number {
  const s = input.trim().replace(/\s*mm$/i, '').replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/^[=+]/, '').replace(/(?<![\d.])(\d{1,3}(?:,\d{3})+)(?!\d)/g, (x) => x.replace(/,/g, ''));
  if (!/^[-+*/().\d]+$/.test(s)) return NaN;
  try {
    const v = evaluate(s, () => null);
    return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}

/** 이 글쇠를 누르면 숫자 입력창이 열린다 */
export const STARTS_NUMBER = /^[0-9.\-@(]$/;
