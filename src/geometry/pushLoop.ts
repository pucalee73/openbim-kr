// 밀고 당기는 그립의 옆면 계산: 직선 변은 물론 사선, 호에 닿은 변, 호 변까지 (결정사항 2026-12-29 (9)).
import { arcInfo, arcMid, bulgeOf, bulgeThrough, loopArea, tessellateLoop, withBulge, xy, type Loop, type LoopVertex } from '../model/profile';
import type { Point2 } from '../model/types';
import { isSimplePolygon } from '../model/geometry2d';
import { pushEdge } from './sketch2d';
import { pushEdgeBy } from './sketchEdges';

const sub = (a: Point2 | LoopVertex, b: Point2 | LoopVertex): Point2 => [a[0] - b[0], a[1] - b[1]];
const cross = (a: Point2, b: Point2) => a[0] * b[1] - a[1] * b[0];
const dot = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
const unit = (a: Point2): Point2 => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
const round = (p: Point2): Point2 => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];

/** i번 변의 가운데와 바깥 법선 (반시계 루프) */
export function edgeFace(loop: Loop, i: number): { p: Point2; n: Point2 } {
  const a = loop[i]!;
  const b = loop[(i + 1) % loop.length]!;
  const bu = bulgeOf(a);
  if (!bu) {
    const d = unit(sub(b, a));
    return { p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n: [d[1], -d[0]] };
  }
  const p = arcMid(a, b, bu);
  const r = unit(sub(p, arcInfo(a, b, bu).center));
  return { p, n: bu > 0 ? r : [-r[0], -r[1]] };
}

/** 올바른 반시계 루프인가 */
const sound = (l: Loop): boolean => loopArea(l) >= 1 && isSimplePolygon(tessellateLoop(l)) && l.every((v, i) => Math.hypot(...sub(v, l[(i + 1) % l.length]!)) > 0.01);

/**
 * i번 변을 바깥 법선 방향으로 s만큼 민다. 만들 수 없으면 null.
 * - 직선(사선 포함): 평행 이동하고 이웃 직선은 방향을 유지한 채 늘거나 준다. 접하는 호는 함께 옮긴다
 * - 호: 양옆이 미는 방향과 나란한 직선이면(아치, 반원 끝) 그대로 옮기고, 양옆에 접하면(둥근 모서리) 접한 채 반지름을 바꾸고,
 *   그 밖에는 중심을 두고 반지름을 바꾼다
 */
export function pushLoopEdge(loop: Loop, i: number, s: number): LoopVertex[] | null {
  const m = loop.length;
  const h = (i - 1 + m) % m;
  const j = (i + 1) % m;
  if (!bulgeOf(loop[h]!) && !bulgeOf(loop[i]!) && !bulgeOf(loop[j]!)) return pushEdge(loop, i, s);
  if (!s) return [...loop];
  if (bulgeOf(loop[i]!)) return pushArc(loop, i, s);
  const r = pushEdgeBy({ loops: [loop], opens: [] }, { set: 'loops', i: 0, ei: i }, s)?.loops;
  const out = r?.length === 1 && r[0]!.length === m ? r[0]! : null;
  return out && sound(out) ? [...out] : null;
}

function pushArc(loop: Loop, i: number, s: number): LoopVertex[] | null {
  const m = loop.length;
  const j = (i + 1) % m;
  const h = (i - 1 + m) % m;
  const [a, b] = [xy(loop[i]!), xy(loop[j]!)];
  const bu = bulgeOf(loop[i]!);
  const { center, radius } = arcInfo(a, b, bu);
  const { p: mid, n } = edgeFace(loop, i);
  const [prev, next] = [xy(loop[h]!), xy(loop[(j + 1) % m]!)];
  const straight = m > 2 && !bulgeOf(loop[h]!) && !bulgeOf(loop[j]!);
  /** 이웃 직선의 방향: 바깥 점에서 호 쪽으로 */
  const [da, db] = [unit(sub(a, prev)), unit(sub(b, next))];
  const put = (A: Point2, B: Point2, M: Point2): LoopVertex[] | null => {
    // 이웃 직선이 뒤집히면 안 된다
    if (straight && (dot(sub(A, prev), da) <= 0.01 || dot(sub(B, next), db) <= 0.01)) return null;
    const [ra, rb] = [round(A), round(B)];
    const out: LoopVertex[] = [...loop];
    out[i] = withBulge(ra, bulgeThrough(ra, rb, M));
    out[j] = withBulge(rb, bulgeOf(loop[j]!));
    return bulgeOf(out[i]!) && Math.sign(bulgeOf(out[i]!)) === Math.sign(bu) && sound(out) ? out : null;
  };
  const M: Point2 = [mid[0] + n[0] * s, mid[1] + n[1] * s];
  if (straight) {
    if (Math.abs(cross(da, n)) < 1e-4 && Math.abs(cross(db, n)) < 1e-4) return put([a[0] + n[0] * s, a[1] + n[1] * s], [b[0] + n[0] * s, b[1] + n[1] * s], M);
    const touches = (d: Point2, p: Point2) => Math.abs(dot(d, unit(sub(p, center)))) < 0.01;
    const den = cross(da, db);
    if (touches(da, a) && touches(db, b) && Math.abs(den) > 1e-6) {
      // 둥근 모서리: 두 직선이 만나는 점을 중심으로 줄이거나 키우면 접한 채로 남는다
      const t = cross(sub(b, a), db) / den;
      const X: Point2 = [a[0] + da[0] * t, a[1] + da[1] * t];
      const to = sub(X, mid);
      const L = Math.hypot(...to);
      const k = 1 - (s * dot(n, unit(to))) / L;
      if (!(k * radius >= 0.5)) return null;
      const at = (p: Point2): Point2 => [X[0] + (p[0] - X[0]) * k, X[1] + (p[1] - X[1]) * k];
      return put(at(a), at(b), at(mid));
    }
  }
  const R = radius + (bu > 0 ? s : -s);
  if (!(R >= 0.5)) return null;
  /** 이웃 직선(의 연장)과 새 원이 만나는 점 가운데 가까운 것. 이웃이 호이거나 만나지 않으면 중심에서 곧게 */
  const meet = (p: Point2, d: Point2): Point2 | null => {
    if (!straight) return [center[0] + ((p[0] - center[0]) * R) / radius, center[1] + ((p[1] - center[1]) * R) / radius];
    const w = sub(p, center);
    const k = dot(w, d);
    const D = k * k - (dot(w, w) - R * R);
    if (D < 0) return null;
    const t = [-k + Math.sqrt(D), -k - Math.sqrt(D)].sort((x, y) => Math.abs(x) - Math.abs(y))[0]!;
    return [p[0] + d[0] * t, p[1] + d[1] * t];
  };
  const [A, B] = [meet(a, da), meet(b, db)];
  return A && B ? put(A, B, M) : null;
}

