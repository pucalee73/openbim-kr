// 스케치 도구용 2D 형상 계산: 원, 정다각형, 반지름 호, 간격띄우기, 모깎기 (작업 5)
// 루프는 벌지 형식(src/model/profile.ts). 도구가 만든 점은 사용자 입력과 같으므로 0.01 mm로 반올림해 돌려준다.
import { isSimplePolygon } from '../model/geometry2d';
import {
  arcInfo,
  bulgeOf,
  loopArea,
  tessellateLoop,
  withBulge,
  xy,
  type Loop,
  type LoopVertex,
} from '../model/profile';
import type { Point2 } from '../model/types';
import { roundInput } from '../model/units';

const TAU = Math.PI * 2;
const normAngle = (a: number) => ((a % TAU) + TAU) % TAU;
const rp = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
const dist = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const samePoint = (a: Point2 | LoopVertex, b: Point2 | LoopVertex) =>
  Math.abs(a[0] - b[0]) < 0.005 && Math.abs(a[1] - b[1]) < 0.005;

/** 원: 반원 두 개 (꼭짓점 2개, 벌지 1). ang = 첫 꼭짓점 방향 */
export function circleLoop(c: Point2, r: number, ang = 0): LoopVertex[] {
  const x = Math.cos(ang) * r;
  const y = Math.sin(ang) * r;
  return [withBulge(rp([c[0] + x, c[1] + y]), 1), withBulge(rp([c[0] - x, c[1] - y]), 1)];
}

/** 외접원 반지름 r의 정n각형, 첫 꼭짓점 방향 ang */
export function polygonLoop(c: Point2, r: number, n: number, ang: number): LoopVertex[] {
  const out: LoopVertex[] = [];
  for (let k = 0; k < n; k++) {
    const t = ang + (TAU * k) / n;
    out.push(rp([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]));
  }
  return out;
}

/** 반지름 R인 180° 이하 호의 벌지. side +1 = 진행 방향 오른쪽으로 볼록. 반지름이 현의 절반보다 작으면 null */
export function bulgeByRadius(a: Point2, e: Point2, R: number, side: 1 | -1): number | null {
  const c = dist(a, e);
  if (!(R > 0) || R < c / 2 - 0.005) return null;
  return side * Math.tan((2 * Math.asin(Math.min(1, c / (2 * R)))) / 4);
}

/** 모든 변이 같은 중심·반지름의 호면 원 */
export function circleInfo(loop: Loop): { center: Point2; radius: number } | null {
  if (loop.length < 2 || !loop.every((v) => bulgeOf(v))) return null;
  const arcs = loop.map((v, i) => arcInfo(v, loop[(i + 1) % loop.length]!, bulgeOf(v)));
  const { center, radius, sweep } = arcs[0]!;
  const ok = arcs.every((a) => dist(a.center, center) < 0.05 && Math.abs(a.radius - radius) < 0.05 && Math.sign(a.sweep) === Math.sign(sweep));
  return ok ? { center, radius } : null;
}

/** 호 변의 중심점들 (스냅용) */
export function arcCenters(loop: Loop): Point2[] {
  return loop.flatMap((v, i) => (bulgeOf(v) ? [arcInfo(v, loop[(i + 1) % loop.length]!, bulgeOf(v)).center] : []));
}

function lineIntersect(p: Point2, d: Point2, q: Point2, e: Point2): Point2 | null {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}

function lineCircle(p: Point2, d: Point2, c: Point2, R: number): Point2[] {
  const f = [p[0] - c[0], p[1] - c[1]] as const;
  const b = f[0] * d[0] + f[1] * d[1];
  const D = b * b - (f[0] * f[0] + f[1] * f[1] - R * R);
  if (D < -1e-6) return [];
  const s = Math.sqrt(Math.max(0, D));
  return [-b - s, -b + s].map((t): Point2 => [p[0] + d[0] * t, p[1] + d[1] * t]);
}

function circleCircle(c1: Point2, R1: number, c2: Point2, R2: number): Point2[] {
  const dx = c2[0] - c1[0];
  const dy = c2[1] - c1[1];
  const d = Math.hypot(dx, dy);
  if (d < 1e-9 || d > R1 + R2 + 1e-6 || d < Math.abs(R1 - R2) - 1e-6) return [];
  const a = (R1 * R1 - R2 * R2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, R1 * R1 - a * a));
  const mx = c1[0] + (dx * a) / d;
  const my = c1[1] + (dy * a) / d;
  return [
    [mx - (dy * h) / d, my + (dx * h) / d],
    [mx + (dy * h) / d, my - (dx * h) / d],
  ];
}

type OffsetEdge =
  | { line: true; d: Point2; p: Point2; s: Point2; e: Point2 }
  | { line: false; c: Point2; R: number; sweep: number; s: Point2; e: Point2 };

/**
 * 루프 전체 간격띄우기. s > 0 바깥, s < 0 안쪽.
 * 직선 모서리는 연장해 교차, 호는 동심원으로 반지름만 바뀐다. 형상이 깨지면 null.
 */
export function offsetLoop(loop: Loop, s: number): LoopVertex[] | null {
  const n = loop.length;
  const o = Math.sign(loopArea(loop)) || 1;
  const k = s * o; // 진행 방향 오른쪽으로 k
  const E: OffsetEdge[] = [];
  for (let i = 0; i < n; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % n]!;
    const bu = bulgeOf(a);
    if (!bu) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d: Point2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const nx = d[1] * k;
      const ny = -d[0] * k;
      const p: Point2 = [a[0] + nx, a[1] + ny];
      E.push({ line: true, d, p, s: p, e: [b[0] + nx, b[1] + ny] });
    } else {
      const g = arcInfo(a, b, bu);
      const R = g.radius + k * Math.sign(g.sweep);
      if (R < 0.01) return null;
      const on = (q: LoopVertex): Point2 => {
        const vx = q[0] - g.center[0];
        const vy = q[1] - g.center[1];
        const l = Math.hypot(vx, vy);
        return [g.center[0] + (vx / l) * R, g.center[1] + (vy / l) * R];
      };
      E.push({ line: false, c: g.center, R, sweep: g.sweep, s: on(a), e: on(b) });
    }
  }
  const V: Point2[] = [];
  for (let i = 0; i < n; i++) {
    const P = E[(i - 1 + n) % n]!;
    const C = E[i]!;
    const m: Point2 = [(P.e[0] + C.s[0]) / 2, (P.e[1] + C.s[1]) / 2];
    if (dist(P.e, C.s) < 1e-6) {
      V.push(m); // 접하는 이음
      continue;
    }
    let cands: Point2[];
    if (P.line && C.line) {
      const q = lineIntersect(P.p, P.d, C.p, C.d);
      cands = q ? [q] : [];
    } else if (P.line && !C.line) cands = lineCircle(P.p, P.d, C.c, C.R);
    else if (!P.line && C.line) cands = lineCircle(C.p, C.d, P.c, P.R);
    else if (!P.line && !C.line) cands = circleCircle(P.c, P.R, C.c, C.R);
    else cands = [];
    if (!cands.length) return null;
    cands.sort((u, v) => dist(u, m) - dist(v, m));
    V.push(cands[0]!);
  }
  const pts = V.map(rp);
  const out: LoopVertex[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const edge = E[i]!;
    if (samePoint(a, b)) return null;
    if (edge.line) {
      if ((b[0] - a[0]) * edge.d[0] + (b[1] - a[1]) * edge.d[1] <= 0) return null; // 변이 뒤집힘
      out.push(a);
      continue;
    }
    let sw = normAngle(Math.atan2(b[1] - edge.c[1], b[0] - edge.c[0]) - Math.atan2(a[1] - edge.c[1], a[0] - edge.c[0]));
    if (edge.sweep < 0) sw -= TAU;
    if (Math.abs(sw) < 1e-6 || Math.abs(Math.abs(sw) - TAU) < 1e-6 || Math.abs(sw - edge.sweep) > Math.PI) return null;
    out.push(withBulge(a, Math.tan(sw / 4)));
  }
  const A = loopArea(out);
  if (Math.sign(A) !== o || Math.abs(A) < 1 || !isSimplePolygon(tessellateLoop(out))) return null;
  return out;
}

export type FilletResult =
  | { ok: true; loop: LoopVertex[] }
  | { ok: false; reason: 'notLines' | 'straight' | 'radius' | 'tooLarge' | 'overlap'; max?: number };

/** 직선 두 개가 만나는 꼭짓점 vi를 반지름 R의 접하는 호로 모깎기 */
export function filletLoop(loop: Loop, vi: number, R: number): FilletResult {
  const n = loop.length;
  const p = loop[(vi - 1 + n) % n]!;
  const v = loop[vi]!;
  const q = loop[(vi + 1) % n]!;
  if (bulgeOf(p) || bulgeOf(v)) return { ok: false, reason: 'notLines' };
  if (!(R > 0)) return { ok: false, reason: 'radius' };
  const l1 = Math.hypot(v[0] - p[0], v[1] - p[1]);
  const l2 = Math.hypot(q[0] - v[0], q[1] - v[1]);
  const d1: Point2 = [(v[0] - p[0]) / l1, (v[1] - p[1]) / l1];
  const d2: Point2 = [(q[0] - v[0]) / l2, (q[1] - v[1]) / l2];
  const phi = Math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1]);
  if (Math.abs(phi) < 1e-6 || Math.abs(phi) > Math.PI - 1e-6) return { ok: false, reason: 'straight' };
  const tn = Math.tan(Math.abs(phi) / 2);
  const t = R * tn;
  const limit = Math.min(l1, l2) - 0.01;
  if (t > limit) return { ok: false, reason: 'tooLarge', max: Math.floor((limit / tn) * 100) / 100 };
  const out = loop.map((x) => x);
  out.splice(
    vi,
    1,
    withBulge(rp([v[0] - d1[0] * t, v[1] - d1[1] * t]), Math.tan(phi / 4)),
    rp([v[0] + d2[0] * t, v[1] + d2[1] * t]),
  );
  if (!isSimplePolygon(tessellateLoop(out))) return { ok: false, reason: 'overlap' };
  return { ok: true, loop: out };
}

/** 꼭짓점 하나를 지운 루프 (앞 변은 직선으로 이어짐) */
export function deleteVertex(loop: Loop, vi: number): LoopVertex[] {
  const n = loop.length;
  const pi = (vi - 1 + n) % n;
  return loop.flatMap((v, i) => (i === vi ? [] : i === pi ? [xy(v)] : [v]));
}

/** 꼭짓점 위치만 바꾼 루프 (그 점에서 나가는 변의 벌지는 유지) */
export function moveVertex(loop: Loop, vi: number, to: Point2): LoopVertex[] {
  return loop.map((v, i) => (i === vi ? withBulge(to, bulgeOf(v)) : v));
}

const sameXY = (a: Point2 | LoopVertex, b: Point2 | LoopVertex) => samePoint(a, b);

/**
 * 면 그립(옆면 밀고 당기기): i번 직선 변을 바깥 법선 방향으로 s만큼 평행 이동하고, 이웃 직선 변은 방향을 유지한 채
 * 교점으로 다시 맞춘다(오목 다각형 포함). 이웃 변이 뒤집히거나 자기 교차하면 null.
 * 반시계 루프 기준. 호에 닿은 변에는 쓰지 않는다.
 */
export function pushEdge(loop: Loop, i: number, s: number): LoopVertex[] | null {
  const m = loop.length;
  const a = loop[i]!;
  const b = loop[(i + 1) % m]!;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = Math.hypot(dx, dy);
  const n: Point2 = [dy / L, -dx / L];
  const a2: Point2 = [a[0] + n[0] * s, a[1] + n[1] * s];
  const b2: Point2 = [b[0] + n[0] * s, b[1] + n[1] * s];
  const prev = loop[(i - 1 + m) % m]!;
  const next = loop[(i + 2) % m]!;
  const pa = lineIntersect(a2, [dx, dy], xy(prev), [a[0] - prev[0], a[1] - prev[1]]) ?? a2;
  const pb = lineIntersect(a2, [dx, dy], xy(next), [next[0] - b[0], next[1] - b[1]]) ?? b2;
  const out: LoopVertex[] = loop.map((v) => v);
  out[i] = withBulge(rp(pa), bulgeOf(a));
  out[(i + 1) % m] = withBulge(rp(pb), bulgeOf(b));
  for (let k = 0; k < m; k++) if (sameXY(out[k]!, out[(k + 1) % m]!)) return null;
  for (const k of [(i - 1 + m) % m, (i + 1) % m]) {
    const o0 = loop[k]!;
    const o1 = loop[(k + 1) % m]!;
    const n0 = out[k]!;
    const n1 = out[(k + 1) % m]!;
    if ((o1[0] - o0[0]) * (n1[0] - n0[0]) + (o1[1] - o0[1]) * (n1[1] - n0[1]) <= 0) return null;
  }
  if (loopArea(out) < 1 || !isSimplePolygon(tessellateLoop(out))) return null;
  return out;
}

/** 원을 반지름 R로 (중심 유지) */
export function scaleCircle(loop: Loop, R: number): LoopVertex[] | null {
  const c = circleInfo(loop);
  if (!c || !(R >= 0.5)) return null;
  const k = R / c.radius;
  return loop.map((v) => withBulge(rp([c.center[0] + (v[0] - c.center[0]) * k, c.center[1] + (v[1] - c.center[1]) * k]), bulgeOf(v)));
}
