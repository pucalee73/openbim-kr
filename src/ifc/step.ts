// ISO 10303-21 (STEP Physical File) 값 표기 유틸리티

/**
 * 문자열을 STEP 문자열 리터럴로. 작은따옴표 포함.
 * ASCII 출력 가능 문자 밖(한글 등)은 \X2\…\X0\ 로 UTF-16 코드 단위를 16진수 인코딩한다.
 */
export function stepString(text: string): string {
  let out = '';
  let buf = '';
  const flush = () => {
    if (buf) {
      out += `\\X2\\${buf}\\X0\\`;
      buf = '';
    }
  };
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      flush();
      const ch = text[i]!;
      out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch;
    } else {
      buf += code.toString(16).toUpperCase().padStart(4, '0');
    }
  }
  flush();
  return `'${out}'`;
}

/** 길이 값: 0.01 단위로 반올림한 STEP REAL ("3000." / "1234.56") */
export function stepLength(value: number): string {
  let n = Math.round(value * 100) / 100;
  if (Object.is(n, -0)) n = 0;
  let s = String(n);
  if (/e/i.test(s)) s = n.toFixed(2);
  if (!s.includes('.')) s += '.';
  return s;
}

/** 일반 실수 (면적·체적 등): 유효숫자 12자리, STEP 지수 표기 "1.E-7" */
export function stepReal(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`STEP REAL로 표기할 수 없는 값: ${value}`);
  const s = String(Number(value.toPrecision(12)));
  if (/e/i.test(s)) {
    let [mantissa, exponent] = s.split(/e/i) as [string, string];
    if (!mantissa.includes('.')) mantissa += '.';
    return `${mantissa}E${exponent}`;
  }
  return s.includes('.') ? s : `${s}.`;
}
