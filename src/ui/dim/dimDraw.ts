// 치수의 그림 (SVG 조각). 크기는 모두 출력 mm로 정하고, 뷰의 축척과 화면 배율로 픽셀을 구한다.
// 글자는 치수선의 위쪽, 세로 치수는 왼쪽에 아래에서 위로 읽게 쓴다.
import { dimensionText, type DimensionLayout } from '../../model/dimension';
import type { DimensionType, Point2 } from '../../model/types';

export const BUNDLED_FONT = 'BIMBLY Pretendard';
/** 화면과 출력에 쓰는 글꼴 차례: 유형의 글꼴 → 프로그램에 든 글꼴 */
export const fontFamily = (type: Pick<DimensionType, 'font'>): string => `${type.font ? `"${type.font.replace(/["\\<>&;]/g, '')}", ` : ''}"${BUNDLED_FONT}", sans-serif`;

const GAP = 1; // 재는 자리와 치수보조선 사이
const OVER = 1.5; // 치수보조선이 치수선을 넘는 길이
const TICK = 2; // 끝 표시의 크기
const LIFT = 0.7; // 글자와 치수선 사이
export const LINE = 0.13;
/** 점 끝 표시의 반지름 */
export const DOT = 0.45;

type P = readonly [number, number];
const n2 = (v: number) => v.toFixed(2);
let pen: CanvasRenderingContext2D | null = null;
/** 글자의 폭 (글자 높이 1에 대한 비율) */
function textWidth(text: string, type: DimensionType): number {
  pen ??= document.createElement('canvas').getContext('2d')!;
  pen.font = `${type.bold ? 700 : 400} 100px ${fontFamily(type)}`;
  return (pen.measureText(text).width / 100) * type.widthFactor;
}

export interface DimDrawing {
  readonly svg: string;
  /** 클릭할 치수선의 양 끝 */
  readonly line: readonly [P, P];
}

/** 치수의 도형들 (y가 아래로 가는 좌표). 화면과 도면 파일이 함께 쓴다 */
export interface DimensionShapes {
  readonly line: readonly [P, P];
  readonly lines: readonly (readonly [P, P])[];
  /** 굵은 사선 */
  readonly slashes: readonly (readonly [P, P])[];
  readonly dots: readonly P[];
  readonly arrows: readonly (readonly [P, P, P])[];
  /** at에서 angle(도)만큼 돌린 뒤 up만큼 위가 글자의 아랫줄 가운데 */
  readonly texts: readonly { readonly at: P; readonly up: number; readonly angle: number; readonly size: number; readonly text: string }[];
}

/** to = 뷰의 2D 좌표 → 그릴 좌표(y가 아래), mm = 출력 1 mm의 길이 */
export function dimensionShapes(l: DimensionLayout, type: DimensionType, to: (p: Point2) => P, mm: number): DimensionShapes {
  const feet = l.marks.map((m) => to(m.foot));
  const [a, b] = [feet[0]!, feet.at(-1)!];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const px = (p: P, x: number, d: P = u): P => [p[0] + d[0] * x, p[1] + d[1] * x];
  const lines: [P, P][] = [];
  l.marks.forEach((m, i) => {
    const [f, s] = [feet[i]!, to(m.from)];
    const d = Math.hypot(f[0] - s[0], f[1] - s[1]);
    // 치수선이 재는 자리를 지나가면 보조선 없이 끝 표시만
    if (d < GAP * mm) return;
    const v: P = [(f[0] - s[0]) / d, (f[1] - s[1]) / d];
    lines.push([px(s, GAP * mm, v), px(f, OVER * mm, v)]);
  });
  const [slashes, dots, arrows]: [[P, P][], P[], [P, P, P][]] = [[], [], []];
  const t = (TICK / 2) * mm;
  feet.forEach((f, i) => {
    if (type.tick === 'dot') dots.push(f);
    else if (type.tick === 'slash') {
      // 치수선에서 45° 기운 굵은 선
      const d: P = [(u[0] + u[1]) * Math.SQRT1_2, (u[1] - u[0]) * Math.SQRT1_2];
      slashes.push([px(f, -t, d), px(f, t, d)]);
    } else {
      for (const dir of [i < feet.length - 1 ? 1 : 0, i > 0 ? -1 : 0]) {
        if (!dir) continue;
        const c = px(f, dir * TICK * mm);
        const k: P = [-u[1] * 0.35 * mm, u[0] * 0.35 * mm];
        arrows.push([f, [c[0] + k[0], c[1] + k[1]], [c[0] - k[0], c[1] - k[1]]]);
      }
    }
  });
  // 글자 방향: 오른쪽으로, 세로면 위로
  let angle = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
  if (angle > 89.9) angle -= 180;
  else if (angle <= -90.1) angle += 180;
  const size = type.textSize * mm;
  let [ext0, ext1] = [type.tick === 'slash' ? t : 0, type.tick === 'slash' ? t : 0];
  let raised = false;
  const texts: { at: P; up: number; angle: number; size: number; text: string }[] = [];
  if (size >= 2) {
    l.values.forEach((v, i) => {
      const text = dimensionText(v, type);
      const [p, q] = [feet[i]!, feet[i + 1]!];
      const room = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const tw = textWidth(text, type) * size;
      let at: P = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      let up = LIFT * mm;
      if (tw + 0.6 * mm > room) {
        // 좁은 칸: 양 끝 칸은 밖으로, 가운데 칸은 하나 걸러 위로
        const out = tw / 2 + (type.tick === 'arrow' ? TICK : 1) * mm;
        if (i === l.values.length - 1) (at = px(q, out)), (ext1 = Math.max(ext1, out + tw / 2));
        else if (i === 0) (at = px(p, -out)), (ext0 = Math.max(ext0, out + tw / 2));
        else if (!raised) (up += size * 1.15), (raised = true);
        else raised = false;
      } else raised = false;
      texts.push({ at, up, angle, size, text });
    });
  }
  lines.push([px(a, -ext0), px(b, ext1)]);
  return { line: [a, b], lines, slashes, dots, arrows, texts };
}

/** to = 뷰의 2D 좌표 → 픽셀, mm = 출력 1 mm의 픽셀 */
export function drawDimension(l: DimensionLayout, type: DimensionType, to: (p: Point2) => P, mm: number, color: string): DimDrawing {
  const s = dimensionShapes(l, type, to, mm);
  const w = Math.max(0.8, LINE * mm);
  const path = ([p, q]: readonly [P, P]) => `M${n2(p[0])} ${n2(p[1])}L${n2(q[0])} ${n2(q[1])}`;
  let out = '';
  for (const f of s.dots) out += `<circle cx="${n2(f[0])}" cy="${n2(f[1])}" r="${n2(Math.max(1.4, DOT * mm))}" fill="${color}"/>`;
  for (const x of s.slashes) out += `<path d="${path(x)}" stroke="${color}" stroke-width="${n2(w * 2)}"/>`;
  for (const [p, q, r] of s.arrows) out += `<path d="${path([p, q])}L${n2(r[0])} ${n2(r[1])}z" fill="${color}"/>`;
  const scale = type.widthFactor === 1 ? '' : ` scale(${type.widthFactor} 1)`;
  for (const x of s.texts) out += `<text transform="translate(${n2(x.at[0])} ${n2(x.at[1])}) rotate(${n2(x.angle)})${scale}" y="${n2(-x.up)}" text-anchor="middle" fill="${color}" style="font:${type.bold ? 700 : 400} ${n2(x.size)}px ${fontFamily(type).replace(/"/g, '&quot;')}">${x.text}</text>`;
  return { svg: `<path d="${s.lines.map(path).join('')}" stroke="${color}" stroke-width="${n2(w)}" fill="none"/>${out}`, line: s.line };
}
