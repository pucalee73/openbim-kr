// 참조 평면 스냅 (결정사항 2026-12-27 (11)): 참조 평면을 작업면에서 보이는 선으로 바꾸고, 그 선에 물체의 옆면이나 가운데를 맞춘다.
import type { Point2 } from '../model/types';
import type { SnapLine } from './lineSnap';
import { cross3, dot3, toLocal, type Frame, type Vec3 } from './workPlane';

/** 참조 평면의 네 귀퉁이 → 작업면에서 옆으로 보이는 선. 옆에서 보이지 않으면(비스듬하거나 나란하면) null */
export function traceOf(corners: readonly Vec3[], frame: Frame, name: string): SnapLine | null {
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const [a, b, c] = [corners[0]!, corners[1]!, corners[2]!];
  const n = cross3(sub(b, a), sub(c, a));
  if (Math.abs(dot3(n, frame.w)) > 2e-3 * Math.hypot(...n)) return null;
  const pts = corners.map((p) => toLocal(frame, p));
  let best: readonly [Point2, Point2] | null = null;
  let far = 1;
  for (const p of pts) for (const q of pts) {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d > far + 1e-6) [best, far] = [[p, q], d];
  }
  return best && { seg: [[best[0][0], best[0][1]], [best[1][0], best[1][1]]], name };
}

/** 선들이 서로 만나는 점 */
export function refCrossings(lines: readonly SnapLine[]): Point2[] {
  const out: Point2[] = [];
  lines.forEach((l, i) => lines.slice(i + 1).forEach((m) => {
    const p = cross2(ends(l), ends(m));
    if (p && !(l.infinite && m.infinite) && [l, m].every((x) => x.infinite || within(ends(x), p, 0.01, 0))) out.push(p);
  }));
  return out;
}

type Seg = readonly [Point2, Point2];
const ends = (l: SnapLine): Seg => [[l.seg[0]![0], l.seg[0]![1]], [l.seg[1]![0], l.seg[1]![1]]];
const unit = ([a, b]: Seg): Point2 => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
};
const dot = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
/** p를 선에 내린 자리가 선의 길이(양쪽으로 lo·hi만큼 넉넉히) 안인가 */
const within = (s: Seg, p: Point2, lo: number, hi: number): boolean => {
  const u = unit(s);
  const t = dot([p[0] - s[0][0], p[1] - s[0][1]], u);
  return t >= -lo - hi && t <= Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) + lo + hi;
};
function cross2(l: Seg, m: Seg): Point2 | null {
  const [u, v] = [unit(l), unit(m)];
  const den = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(den) < 1e-3) return null;
  const w: Point2 = [m[0][0] - l[0][0], m[0][1] - l[0][1]];
  const t = (w[0] * v[1] - w[1] * v[0]) / den;
  return [l[0][0] + u[0] * t, l[0][1] + u[1] * t];
}

export interface BodySnap {
  readonly at: Point2;
  /** 붙은 선들 (하나 또는 둘) */
  readonly lines: readonly SnapLine[];
}

/**
 * 물체를 raw에 놓을 때, 옆면(점들의 끝)이나 원점이 선에서 near 안이면 거기에 붙인다. 서로 다른 방향의 두 선이면 둘 다.
 * points = 원점에서 잰 물체의 바닥 점들. 선을 따라가는 쪽은 선의 시작에서 increment 간격
 */
export function snapBody(o: { readonly raw: Point2; readonly points: readonly Point2[]; readonly lines: readonly SnapLine[]; readonly near: number; readonly increment: number }): BodySnap | null {
  const size = Math.max(0, ...o.points.map((p) => Math.hypot(p[0], p[1])));
  const hits = o.lines.flatMap((line) => {
    const s = ends(line);
    const u = unit(s);
    const n: Point2 = [-u[1], u[0]];
    if (!within(s, o.raw, o.near, size)) return [];
    const side = o.points.map((p) => dot(p, n));
    const plane = dot(s[0], n);
    const now = dot(o.raw, n);
    // 옆면이 먼저, 거리가 같으면 가운데보다 옆면
    return [...(side.length ? [Math.min(...side), Math.max(...side)] : []), 0].map((k) => ({ line, s, u, n, to: plane - k, d: Math.abs(plane - k - now) })).filter((h) => h.d <= o.near);
  }).sort((a, b) => a.d - b.d);
  const first = hits[0];
  if (!first) return null;
  const second = hits.find((h) => Math.abs(h.u[0] * first.u[1] - h.u[1] * first.u[0]) > 0.02);
  if (second) {
    // n1·p = to1, n2·p = to2
    const den = first.n[0] * second.n[1] - first.n[1] * second.n[0];
    return { at: [(first.to * second.n[1] - second.to * first.n[1]) / den, (first.n[0] * second.to - second.n[0] * first.to) / den], lines: [first.line, second.line] };
  }
  const t0 = dot(o.raw, first.u);
  const zero = dot(first.s[0], first.u);
  const t = o.increment > 0 ? zero + Math.round((t0 - zero) / o.increment) * o.increment : t0;
  return { at: [first.u[0] * t + first.n[0] * first.to, first.u[1] * t + first.n[1] * first.to], lines: [first.line] };
}

/** 벽 선 위의 자리 s(가운데)를, 폭 width인 문·창의 옆이나 가운데가 선과 만나는 곳에 맞춘다. 곧은 벽만 */
export function snapAlong(o: { readonly a: Point2; readonly b: Point2; readonly s: number; readonly width: number; readonly lines: readonly SnapLine[]; readonly near: number }): { s: number; line: SnapLine } | null {
  const wall: Seg = [o.a, o.b];
  const u = unit(wall);
  let best: { s: number; line: SnapLine; d: number } | null = null;
  for (const line of o.lines) {
    const p = cross2(wall, ends(line));
    // 벽 두께의 가운데까지 긋지 않은 선도 벽에 닿을 만큼(300)이면 만난 것으로 본다
    if (!p || !within(ends(line), p, 300, 0)) continue;
    const at = dot([p[0] - o.a[0], p[1] - o.a[1]], u);
    for (const k of [o.width / 2, -o.width / 2, 0]) {
      const d = Math.abs(at + k - o.s);
      if (d <= o.near && (!best || d < best.d - 1e-6)) best = { s: at + k, line, d };
    }
  }
  return best;
}
