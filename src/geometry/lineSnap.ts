// 선에 붙는 스냅 (결정사항 2026-12-23 (4)): 직각(기준점에서 선에 내린 수선의 발)과 근처점(선 위의 가장 가까운 점).
// 끝점 스냅이 없을 때만 쓴다. 가까움은 화면 픽셀로 재고, 결과는 작업면 좌표다.
import { arcInfo, bulgeOf, xy, type Loop } from '../model/profile';
import type { Point2 } from '../model/types';

export interface SnapLine {
  /** [시작(벌지), 끝] */
  readonly seg: Loop;
  /** 양쪽으로 끝없이 이어지는 선 (옆에서 본 레벨 면) */
  readonly infinite?: boolean;
  /** 스냅 표시에 붙일 이름 (레벨 이름) */
  readonly name?: string;
}

export interface LineSnap {
  readonly p: Point2;
  /** perp = 직각, near = 근처점, cross = Ortho 방향과 선이 만나는 점 */
  readonly kind: 'perp' | 'near' | 'cross';
  readonly line: SnapLine;
}

export interface LineSnapInput {
  readonly lines: readonly SnapLine[];
  /** 마우스 (화면 픽셀) */
  readonly mouse: { readonly x: number; readonly y: number };
  /** 마우스가 가리키는 작업면 위 점 */
  readonly at: Point2;
  readonly toScreen: (p: Point2) => { readonly x: number; readonly y: number };
  /** 앞 점(기준점). 있으면 직각 스냅 */
  readonly anchor?: Point2 | null;
  /** Ortho로 고정된 방향 (라디안). 있으면 그 방향을 벗어나지 않는다 */
  readonly ortho?: number | null;
  /** 근처점을 선의 시작에서 이 간격으로 (0 = 그대로) */
  readonly increment?: number;
  /** 앞 점이 놓인 선은 뺀다 (선을 따라 겹쳐 그리지 않게) */
  readonly skipAnchorLine?: boolean;
}

/** 선과의 거리 (px) */
const NEAR_PX = 8;
/** 수선의 발·교점과의 거리 (px) */
const POINT_PX = 11;
const TAU = Math.PI * 2;

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const near = (a: Point2, b: Point2, eps = 0.01) => Math.hypot(a[0] - b[0], a[1] - b[1]) < eps;

/** 호가 각도 th를 지나는가 */
function onArc(startAngle: number, sweep: number, th: number): boolean {
  const s = Math.sign(sweep);
  const d = ((((th - startAngle) * s) % TAU) + TAU) % TAU;
  return d <= Math.abs(sweep) + 1e-9 || d > TAU - 1e-9;
}

/** 점 q에서 선에 내린 수선의 발. 선을 벗어나면 null (원호는 둘까지) */
function feet(l: SnapLine, q: Point2): Point2[] {
  const [a, b] = [l.seg[0]!, l.seg[1]!];
  const bu = bulgeOf(a);
  if (bu) {
    const c = arcInfo(a, b, bu);
    const [dx, dy] = [q[0] - c.center[0], q[1] - c.center[1]];
    const L = Math.hypot(dx, dy);
    if (L < 1e-6) return [];
    return [1, -1].flatMap((s): Point2[] => (onArc(c.startAngle, c.sweep, Math.atan2(s * dy, s * dx)) ? [[c.center[0] + (s * dx * c.radius) / L, c.center[1] + (s * dy * c.radius) / L]] : []));
  }
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy);
  return l.infinite || (t >= -1e-9 && t <= 1 + 1e-9) ? [[a[0] + dx * t, a[1] + dy * t]] : [];
}

/** 선 위에서 at에 가장 가까운 점 */
function nearest(l: SnapLine, at: Point2, inc: number, from: Point2 | null): Point2 {
  const [a, b] = [l.seg[0]!, l.seg[1]!];
  if (bulgeOf(a)) return feet(l, at).sort((p, q) => Math.hypot(p[0] - at[0], p[1] - at[1]) - Math.hypot(q[0] - at[0], q[1] - at[1]))[0] ?? (near(at, xy(a), Math.hypot(at[0] - b[0], at[1] - b[1])) ? xy(a) : xy(b));
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const L = Math.hypot(dx, dy);
  const along = (p: Point2) => ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L;
  // 끝없는 선은 앞 점의 발에서, 보통 선은 시작점에서 스냅 증분으로 잰다
  const zero = l.infinite && from ? along(from) : 0;
  let t = along(at);
  if (inc > 0) t = zero + Math.round((t - zero) / inc) * inc;
  if (!l.infinite) t = Math.min(L, Math.max(0, t));
  return [a[0] + (dx * t) / L, a[1] + (dy * t) / L];
}

/** 직선(p, 방향 th)과 선의 교점들 */
function crossings(l: SnapLine, p: Point2, th: number): Point2[] {
  const [a, b] = [l.seg[0]!, l.seg[1]!];
  const u: Point2 = [Math.cos(th), Math.sin(th)];
  const bu = bulgeOf(a);
  if (bu) {
    const c = arcInfo(a, b, bu);
    const w: Point2 = [p[0] - c.center[0], p[1] - c.center[1]];
    const h = w[0] * u[0] + w[1] * u[1];
    const D = h * h - (w[0] * w[0] + w[1] * w[1] - c.radius * c.radius);
    if (D < 0) return [];
    return [-h + Math.sqrt(D), -h - Math.sqrt(D)].map((t): Point2 => [p[0] + u[0] * t, p[1] + u[1] * t]).filter((q) => onArc(c.startAngle, c.sweep, Math.atan2(q[1] - c.center[1], q[0] - c.center[0])));
  }
  const e: Point2 = [b[0] - a[0], b[1] - a[1]];
  const den = u[0] * e[1] - u[1] * e[0];
  if (Math.abs(den) < 1e-6 * Math.hypot(e[0], e[1])) return [];
  const w: Point2 = [a[0] - p[0], a[1] - p[1]];
  const t = (w[0] * e[1] - w[1] * e[0]) / den;
  const k = (w[0] * u[1] - w[1] * u[0]) / den;
  return l.infinite || (k >= -1e-9 && k <= 1 + 1e-9) ? [[p[0] + u[0] * t, p[1] + u[1] * t]] : [];
}

/**
 * 마우스 근처의 선 스냅. 차례: 직각 → Ortho 방향과의 교점 → 근처점.
 * Ortho로 방향이 고정됐으면 근처점은 쓰지 않는다(방향이 틀어지지 않게).
 */
export function snapToLines(i: LineSnapInput): LineSnap | null {
  const { anchor = null, ortho = null, increment = 0 } = i;
  let perp: { s: LineSnap; d: number } | null = null;
  let cross: { s: LineSnap; d: number } | null = null;
  let close: { s: LineSnap; d: number } | null = null;
  for (const line of i.lines) {
    const straight = !bulgeOf(line.seg[0]!);
    if (straight && near(xy(line.seg[0]!), xy(line.seg[1]!))) continue;
    // 마우스가 이 선 가까이에 있나
    const c = nearest(line, i.at, 0, null);
    const d = dist(i.toScreen(c), i.mouse);
    if (d >= NEAR_PX) continue;
    if (anchor && i.skipAnchorLine && straight && feet(line, anchor).some((q) => near(q, anchor))) continue;
    if (anchor) {
      for (const q of feet(line, anchor)) {
        const pd = dist(i.toScreen(q), i.mouse);
        if (pd < POINT_PX && pd < (perp?.d ?? Infinity) && !near(q, anchor)) perp = { s: { p: q, kind: 'perp', line }, d: pd };
      }
      if (ortho !== null) {
        for (const q of crossings(line, anchor, ortho)) {
          const cd = dist(i.toScreen(q), i.mouse);
          if (cd < POINT_PX && cd < (cross?.d ?? Infinity) && !near(q, anchor)) cross = { s: { p: q, kind: 'cross', line }, d: cd };
        }
        continue;
      }
    }
    if (d < (close?.d ?? Infinity)) close = { s: { p: nearest(line, i.at, increment, anchor), kind: 'near', line }, d };
  }
  return (perp ?? cross ?? close)?.s ?? null;
}

/** 두 선이 만나는 점들 (둘 다 원호면 구하지 않는다) */
export function lineMeets(a: SnapLine, b: SnapLine): Point2[] {
  const [straight, other] = bulgeOf(a.seg[0]!) ? [b, a] : [a, b];
  if (bulgeOf(straight.seg[0]!)) return [];
  const [p, q] = [xy(straight.seg[0]!), xy(straight.seg[1]!)];
  return crossings(other, p, Math.atan2(q[1] - p[1], q[0] - p[0])).filter((x) => feet(straight, x).length > 0);
}

/** 점이 선 위에 있나 */
export const onLine = (l: SnapLine, p: Point2, eps = 0.02): boolean => feet(l, p).some((q) => near(q, p, eps));

/** 선 위의 가장 가까운 점 (직선은 시작점에서 inc 간격) */
export const nearestOnLine = (l: SnapLine, at: Point2, inc = 0): Point2 => nearest(l, at, inc, null);
