// 오브젝트 스냅의 점: 중간점, 중심점, 사분점 (결정사항 2026-12-29 (9)). 접점은 앞 점이 있어야 해서 lineSnap.ts에서.
import { arcInfo, arcMid, bulgeOf, bulgeThrough, type Loop } from '../model/profile';
import type { Point2 } from '../model/types';
import type { ModelEdge } from './modelEdges';
import { cross3, toLocal, toWorld, type Frame, type Vec3 } from './workPlane';

export type OsnapKind = 'mid' | 'center' | 'quad';

const TAU = Math.PI * 2;

/** 호가 각도 th를 지나는가 */
export function onArc(startAngle: number, sweep: number, th: number): boolean {
  const s = Math.sign(sweep);
  const d = ((((th - startAngle) * s) % TAU) + TAU) % TAU;
  return d <= Math.abs(sweep) + 1e-9 || d > TAU - 1e-9;
}

/** 변 하나 [시작(벌지), 끝]의 중간점, 중심점, 사분점. 원을 이루는 반원의 중간점은 뜻이 없어 뺀다 */
export function edgeOsnaps(seg: Loop): { readonly p: Point2; readonly kind: OsnapKind }[] {
  const [a, b] = [seg[0]!, seg[1]!];
  const bu = bulgeOf(a);
  if (!bu) return [{ p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], kind: 'mid' }];
  const c = arcInfo(a, b, bu);
  const out: { p: Point2; kind: OsnapKind }[] = [{ p: c.center, kind: 'center' }];
  if (Math.abs(Math.abs(c.sweep) - Math.PI) > 1e-3) out.push({ p: arcMid(a, b, bu), kind: 'mid' });
  for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) if (onArc(c.startAngle, c.sweep, Math.atan2(y, x))) out.push({ p: [c.center[0] + x * c.radius, c.center[1] + y * c.radius], kind: 'quad' });
  return out;
}

/** 모델 모서리의 스냅 점 (모델 좌표). 사분점은 누운 원이면 X·Y 방향, 선 원이면 가로와 가장 높은·낮은 점 */
export function modelOsnaps(e: ModelEdge): { readonly p: Vec3; readonly kind: OsnapKind }[] {
  const [a, m, b] = [e.pts[0]!, e.pts[1]!, e.pts[2]];
  if (!b) return [{ p: [(a[0] + m[0]) / 2, (a[1] + m[1]) / 2, (a[2] + m[2]) / 2], kind: 'mid' }];
  const unit = (v: Vec3): Vec3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const w = unit(cross3([m[0] - a[0], m[1] - a[1], m[2] - a[2]], [b[0] - a[0], b[1] - a[1], b[2] - a[2]]));
  const u: Vec3 = Math.abs(w[2]) > 0.9999 ? [1, 0, 0] : unit(cross3([0, 0, 1], w));
  const f: Frame = { o: a, u, v: cross3(w, u), w };
  const [la, lm, lb] = [a, m, b].map((p) => toLocal(f, p)) as [Point2, Point2, Point2];
  return edgeOsnaps([[la[0], la[1], bulgeThrough(la, lb, lm)], lb]).map((x) => ({ p: toWorld(f, x.p), kind: x.kind }));
}
