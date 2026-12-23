// 방향 스냅 (결정사항 2026-12-23 (8)): 그리는 선이 주변 선과 거의 평행하거나 직각이면 그 방향으로 맞춘다.
import { bulgeOf, xy } from '../model/profile';
import type { Point2 } from '../model/types';
import type { SnapLine } from './lineSnap';

export interface DirectionSnap {
  /** 맞춘 방향 (라디안) */
  readonly ang: number;
  /** extend = 앞 점에 닿은 선의 연장, tangent = 앞 호의 접선 */
  readonly kind: 'parallel' | 'perp' | 'extend' | 'tangent';
  /** 기준이 된 선 */
  readonly line: SnapLine | null;
  /** 원래 방향과의 차이 (라디안) */
  readonly diff: number;
}

const TAU = Math.PI * 2;
const norm = (a: number) => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;

/**
 * raw 방향에서 tol 안에 있는 가장 가까운 기준 방향. 차이가 같으면 lines의 앞쪽(가까운 선)이 먼저.
 * tangent = 앞 점까지 그린 호의 끝 접선 방향.
 */
export function snapDirection(o: { readonly anchor: Point2; readonly raw: number; readonly lines: readonly SnapLine[]; readonly tangent?: Point2 | null; readonly tol: number }): DirectionSnap | null {
  let best: DirectionSnap | null = null;
  const consider = (ang: number, kind: DirectionSnap['kind'], line: SnapLine | null) => {
    const d = Math.abs(norm(ang - o.raw));
    if (d <= o.tol && (!best || d < best.diff - 1e-9)) best = { ang: norm(ang), kind, line, diff: d };
  };
  if (o.tangent) consider(Math.atan2(o.tangent[1], o.tangent[0]), 'tangent', null);
  for (const line of o.lines) {
    if (bulgeOf(line.seg[0]!)) continue;
    const [a, b] = [xy(line.seg[0]!), xy(line.seg[1]!)];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.01) continue;
    const u: Point2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const th = Math.atan2(u[1], u[0]);
    const w: Point2 = [o.anchor[0] - a[0], o.anchor[1] - a[1]];
    const t = w[0] * u[0] + w[1] * u[1];
    // 앞 점이 이 선(의 연장) 위에 있나
    const onLine = Math.abs(w[0] * u[1] - w[1] * u[0]) < 0.02;
    for (const s of [0, 1]) {
      // 선 위로 겹쳐 되돌아가는 방향은 뺀다
      const into = onLine && (s === 0 ? t > -0.01 && t < L - 0.01 : t > 0.01 && t < L + 0.01);
      if (!into) consider(th + s * Math.PI, onLine ? 'extend' : 'parallel', line);
      consider(th + Math.PI / 2 + s * Math.PI, 'perp', line);
    }
  }
  return best;
}
