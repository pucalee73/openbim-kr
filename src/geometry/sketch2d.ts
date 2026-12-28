// 스케치 도구용 2D 형상 계산: 원, 정다각형, 반지름 호, 간격띄우기, 모깎기 (작업 5)
// 루프는 벌지 형식(src/model/profile.ts). 도구가 만든 점은 사용자 입력과 같으므로 0.01 mm로 반올림해 돌려준다.
import { isSimplePolygon } from '../model/geometry2d';
import {
  arcInfo,
  bulgeOf,
  canCloseLoop,
  edgeBack,
  edgeFrom,
  expandLoop,
  isLineEdge,
  loopArea,
  splineOf,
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
  const o = Math.sign(loopArea(loop)) || 1;
  const out = offsetCurve(loop, s * o, true);
  if (!out) return null;
  const A = loopArea(out);
  if (Math.sign(A) !== o || Math.abs(A) < 1 || !isSimplePolygon(tessellateLoop(out))) return null;
  return out;
}

/** 이어진 선(변 하나도 됨)을 진행 방향 오른쪽으로 k만큼. 열린 선의 양 끝은 직각으로 옮긴 자리 */
export function offsetCurve(loop: Loop, k: number, closed: boolean): LoopVertex[] | null {
  if (loop.some(splineOf)) return null; // 스플라인을 띄운 선은 스플라인이 아니다
  const n = closed ? loop.length : loop.length - 1; // 변 개수
  const E: OffsetEdge[] = [];
  for (let i = 0; i < n; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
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
  if (!closed) V.push(E[0]!.s);
  for (let i = closed ? 0 : 1; i < n; i++) {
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
  if (!closed) V.push(E[n - 1]!.e);
  const pts = V.map(rp);
  const out: LoopVertex[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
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
  if (!closed) out.push(pts[pts.length - 1]!);
  return out;
}

export type FilletResult =
  | { ok: true; loop: LoopVertex[] }
  | { ok: false; reason: 'notLines' | 'straight' | 'radius' | 'tooLarge' | 'overlap' | 'endpoint'; max?: number };

/** 직선 두 개가 만나는 꼭짓점 vi를 반지름 R의 접하는 호로 모깎기. closed=false면 열린 선(겹침 검사는 [완료] 때) */
export function filletLoop(loop: Loop, vi: number, R: number, closed = true): FilletResult {
  const n = loop.length;
  const p = loop[(vi - 1 + n) % n]!;
  const v = loop[vi]!;
  const q = loop[(vi + 1) % n]!;
  if (!isLineEdge(p) || !isLineEdge(v)) return { ok: false, reason: 'notLines' };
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
  if (closed && !isSimplePolygon(tessellateLoop(out))) return { ok: false, reason: 'overlap' };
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
  return loop.map((v, i) => (i === vi ? edgeFrom(to, v) : v));
}

const sameXY = (a: Point2 | LoopVertex, b: Point2 | LoopVertex) => samePoint(a, b);

/**
 * 면 그립(옆면 밀고 당기기): i번 직선 변을 바깥 법선 방향으로 s만큼 평행 이동하고, 이웃 직선 변은 방향을 유지한 채
 * 교점으로 다시 맞춘다(오목 다각형 포함). 마주 보는 쪽을 지나치면 반대편으로 뒤집힌 형상이 된다. 그때도 반시계 방향이고
 * 민 변은 그대로 i번이다(이웃 번호는 서로 바뀜). 변 길이가 0이 되거나 자기 교차하면 null.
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
  if (Math.abs(loopArea(out)) < 1 || !isSimplePolygon(tessellateLoop(out))) return null;
  return loopArea(out) > 0 ? out : reverseAround(out, i);
}

/** 루프 방향을 뒤집되 i번 변은 i번으로 남긴다 */
function reverseAround(loop: Loop, i: number): LoopVertex[] {
  const m = loop.length;
  const at = (k: number) => loop[(((k % m) + m) % m)]!;
  return loop.map((_, k) => withBulge(xy(at(2 * i + 1 - k)), -bulgeOf(at(2 * i - k))));
}

/** 원을 반지름 R로 (중심 유지). R이 음수면 중심을 지나 반대편으로 |R| */
export function scaleCircle(loop: Loop, R: number): LoopVertex[] | null {
  const c = circleInfo(loop);
  if (!c || !(Math.abs(R) >= 0.5)) return null;
  const k = R / c.radius;
  return loop.map((v) => withBulge(rp([c.center[0] + (v[0] - c.center[0]) * k, c.center[1] + (v[1] - c.center[1]) * k]), bulgeOf(v)));
}

// ───────── 열린 선 · 접선 호 · 중심-끝 호 · 두 선 모깎기 (작업 5 나머지) ─────────

const sub = (a: Point2 | LoopVertex, b: Point2 | LoopVertex): Point2 => [a[0] - b[0], a[1] - b[1]];
const cross2 = (a: Point2, b: Point2) => a[0] * b[1] - a[1] * b[0];
const dot2 = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
const unit = (v: Point2): Point2 => {
  const l = Math.hypot(v[0], v[1]);
  return [v[0] / l, v[1] / l];
};

/** 열린 선을 뒤집는다 (벌지 부호와 위치도 맞춤) */
export function reverseChain(chain: Loop): LoopVertex[] {
  const n = chain.length;
  const out: LoopVertex[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(i > 0 ? edgeBack(chain[i]!, chain[i - 1]!) : xy(chain[i]!));
  return out;
}

/** a의 끝과 b의 시작이 같은 점이면 이어 붙인다 */
function concat(a: Loop, b: Loop): LoopVertex[] {
  return [...a.slice(0, -1), edgeFrom(a[a.length - 1]!, b[0]!), ...b.slice(1)];
}

/**
 * 끝점이 맞닿은 열린 선들을 잇고, 시작과 끝이 만나는 선은 닫힌 루프로 옮긴다.
 * 레빗처럼 선을 따로 그려도(선 선택·우클릭으로 끊은 선 포함) 이어지면 하나의 루프가 된다.
 */
export function joinOpens(loops: readonly Loop[], opens: readonly Loop[]): { loops: Loop[]; opens: Loop[] } {
  const outLoops = [...loops];
  let work: LoopVertex[][] = opens.filter((c) => c.length >= 2).map((c) => [...c]);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < work.length && !changed; i++) {
      const a = work[i]!;
      if (a.length >= 2 && samePoint(a[0]!, a[a.length - 1]!)) {
        const loop = a.slice(0, -1);
        if (canCloseLoop(loop)) {
          outLoops.push(loop);
          work.splice(i, 1);
          changed = true;
        }
        continue;
      }
      for (let j = i + 1; j < work.length && !changed; j++) {
        const b = work[j]!;
        let merged: LoopVertex[] | null = null;
        const aS = a[0]!;
        const aE = a[a.length - 1]!;
        if (samePoint(aE, b[0]!)) merged = concat(a, b);
        else if (samePoint(aE, b[b.length - 1]!)) merged = concat(a, reverseChain(b));
        else if (samePoint(aS, b[b.length - 1]!)) merged = concat(b, a);
        else if (samePoint(aS, b[0]!)) merged = concat(reverseChain(b), a);
        if (merged) {
          work = work.filter((_, k) => k !== i && k !== j);
          work.push(merged);
          changed = true;
        }
      }
    }
  }
  return { loops: outLoops, opens: work };
}


/** 열린 선 끝(마지막 점)에서의 진행 방향 (단위 벡터). 점이 하나뿐이면 null */
export function endTangent(points: Loop): Point2 | null {
  const chain = expandLoop(points, false);
  const n = chain.length;
  if (n < 2) return null;
  const a = chain[n - 2]!;
  const b = chain[n - 1]!;
  const d = unit(sub(b, a));
  const bu = bulgeOf(a);
  if (!bu) return d;
  // 호 끝의 접선 = 현 방향을 중심각의 절반만큼 더 돌린 방향
  const half = (4 * Math.atan(bu)) / 2;
  return [d[0] * Math.cos(half) - d[1] * Math.sin(half), d[0] * Math.sin(half) + d[1] * Math.cos(half)];
}

/** 시작점 s에서 방향 t로 접하며 e에서 끝나는 호의 벌지 (e가 접선 위면 0 = 직선) */
export function bulgeTangent(s: Point2, t: Point2, e: Point2): number {
  const d = sub(e, s);
  if (Math.hypot(d[0], d[1]) < 1e-9) return 0;
  const half = Math.atan2(cross2(t, d), dot2(t, d)); // 접선과 현 사이 각 = 중심각/2
  if (Math.abs(half) < 1e-6) return 0;
  return Math.tan(half / 2);
}

/** 중심 c, 시작점 s, 부호 있는 중심각 sweep의 호. 180°를 넘으면 두 호로 나눈다 */
export function centerArc(c: Point2, s: Point2, sweep: number): LoopVertex[] {
  const r = Math.hypot(s[0] - c[0], s[1] - c[1]);
  const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
  const at = (a: number): Point2 => rp([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  const start = rp(s);
  if (Math.abs(sweep) <= Math.PI + 1e-9) return [withBulge(start, Math.tan(sweep / 4)), at(a0 + sweep)];
  const half = sweep / 2;
  return [withBulge(start, Math.tan(half / 4)), withBulge(at(a0 + half), Math.tan(half / 4)), at(a0 + sweep)];
}

/** 모깎기: 닫힌 루프 또는 열린 선(closed=false, 끝점은 안 됨)의 꼭짓점 vi */
export function filletAt(points: Loop, vi: number, R: number, closed: boolean): FilletResult {
  if (!closed && (vi <= 0 || vi >= points.length - 1)) return { ok: false, reason: 'endpoint' };
  return filletLoop(points, vi, R, closed);
}

export type TwoLineFillet =
  | { ok: true; kind: 'adjacent'; vi: number }
  | { ok: true; kind: 'ends'; chain: LoopVertex[]; closed: boolean; vi: number }
  | { ok: false; reason: 'notLines' | 'parallel' | 'notEnds' | 'flipped' };

/**
 * 두 선 모깎기 준비(레빗 "모깎기 호"): 두 직선 변을 고른다.
 * - 같은 루프·열린 선에서 이웃한 두 변 → 공유 꼭짓점에서 모깎기 (kind 'adjacent')
 * - 서로 다른 열린 선의 끝 변(또는 같은 열린 선의 처음·마지막 변) → 두 선을 교점까지 자르거나 늘여
 *   하나로 이은 뒤 그 꼭짓점에서 모깎기 (kind 'ends')
 * 실제 호는 filletAt으로 만든다.
 */
export function prepareTwoLineFillet(
  A: { pts: Loop; closed: boolean; ei: number; click?: Point2 | null },
  B: { pts: Loop; closed: boolean; ei: number; click?: Point2 | null },
  sameCurve: boolean,
): TwoLineFillet {
  const edge = (c: { pts: Loop; closed: boolean; ei: number }) => {
    const n = c.pts.length;
    const a = c.pts[c.ei]!;
    const b = c.pts[(c.ei + 1) % n]!;
    return { a, b, curved: !isLineEdge(a) };
  };
  const ea = edge(A);
  const eb = edge(B);
  if (ea.curved || eb.curved) return { ok: false, reason: 'notLines' };
  if (sameCurve) {
    const n = A.pts.length;
    const lastEdge = A.closed ? n - 1 : n - 2;
    const next = (e: number) => (A.closed ? (e + 1) % n : e + 1);
    if (next(A.ei) === B.ei && (A.closed || B.ei <= lastEdge)) return { ok: true, kind: 'adjacent', vi: B.ei };
    if (next(B.ei) === A.ei && (A.closed || A.ei <= lastEdge)) return { ok: true, kind: 'adjacent', vi: A.ei };
    if (A.closed) return { ok: false, reason: 'notEnds' };
  }
  if (A.closed || B.closed) return { ok: false, reason: 'notEnds' };
  // 끝 변인지: 처음 변(0)이면 시작점이, 마지막 변(n-2)이면 끝점이 자유단
  const freeEnd = (c: { pts: Loop; ei: number }): 'start' | 'end' | null =>
    c.ei === c.pts.length - 2 ? 'end' : c.ei === 0 ? 'start' : null;
  let fa = freeEnd(A);
  let fb = freeEnd(B);
  if (!fa || !fb) return { ok: false, reason: 'notEnds' };
  if (sameCurve) {
    if (A.ei === B.ei) return { ok: false, reason: 'notEnds' };
    fa = A.ei === 0 ? 'start' : 'end';
    fb = B.ei === 0 ? 'start' : 'end';
  }
  const da = sub(ea.b, ea.a);
  const db = sub(eb.b, eb.a);
  if (Math.abs(cross2(unit(da), unit(db))) < 1e-9) return { ok: false, reason: 'parallel' };
  const X = lineIntersect(xy(ea.a), da, xy(eb.a), db)!;
  const pick = (pts: Loop, f: 'start' | 'end', click?: Point2 | null): 'start' | 'end' => {
    if (pts.length !== 2) return f;
    const a0 = pts[0]!;
    const d = sub(pts[1]!, a0);
    const L2 = dot2(d, d);
    const tX = dot2(sub(X, a0), d) / L2;
    // 선 하나짜리가 교점을 지나쳐 있으면(자르기) 레빗처럼 클릭한 쪽을 남긴다
    if (click && tX > 1e-6 && tX < 1 - 1e-6) return dot2(sub(click, a0), d) / L2 < tX ? 'end' : 'start';
    // 늘이기: 교점에 가까운 끝을 옮긴다
    const d0 = Math.hypot(pts[0]![0] - X[0], pts[0]![1] - X[1]);
    const d1 = Math.hypot(pts[1]![0] - X[0], pts[1]![1] - X[1]);
    return d0 < d1 ? 'start' : 'end';
  };
  if (!sameCurve) {
    fa = pick(A.pts, fa, A.click);
    fb = pick(B.pts, fb, B.click);
  }
  // A는 X에서 끝나게, B는 X에서 시작하게 방향을 맞춘다
  const a = fa === 'end' ? [...A.pts] : reverseChain(A.pts);
  const b = fb === 'start' ? [...B.pts] : reverseChain(B.pts);
  const Xr = rp(X);
  const moveEnd = (c: LoopVertex[], at: number) => {
    const old = c[at]!;
    const other = at === 0 ? c[1]! : c[c.length - 2]!;
    const before = sub(old, other);
    c[at] = edgeFrom(Xr, old);
    return dot2(before, sub(Xr, other)) > 0; // 선 방향이 뒤집히지 않았나
  };
  if (!moveEnd(a, a.length - 1) || !moveEnd(b, 0)) return { ok: false, reason: 'flipped' };
  if (sameCurve) {
    // 같은 열린 선의 처음·마지막 변: 양 끝을 X로 모아 닫힌 루프
    const loop = a.slice(0, -1);
    loop[0] = edgeFrom(Xr, loop[0]!);
    return { ok: true, kind: 'ends', chain: loop, closed: true, vi: 0 };
  }
  const chain = concat(a, b);
  return { ok: true, kind: 'ends', chain, closed: false, vi: a.length - 1 };
}

/** 모깎기할 모서리: 꼭짓점 X, 안쪽 이등분 방향, 반지름 ↔ 거리 비율, 넣을 수 있는 최대 반지름 */
export interface FilletCorner {
  readonly X: Point2;
  /** 두 변 사이(안쪽) 이등분선 방향 (단위 벡터) */
  readonly bis: Point2;
  /** 꼭짓점에서 호 가운데까지 거리 = R · k  (k = 1/sin(θ/2) − 1, θ = 두 변 사이 각) */
  readonly k: number;
  readonly maxR: number;
}

/** 직선 두 개가 만나는 꼭짓점 vi의 모깎기 기하 (열린 선이면 끝점은 안 됨) */
export function filletCorner(points: Loop, vi: number, closed: boolean): FilletCorner | null {
  const n = points.length;
  if (!closed && (vi <= 0 || vi >= n - 1)) return null;
  const p = points[(vi - 1 + n) % n]!;
  const v = points[vi]!;
  const q = points[(vi + 1) % n]!;
  if (!isLineEdge(p) || !isLineEdge(v)) return null;
  const l1 = Math.hypot(p[0] - v[0], p[1] - v[1]);
  const l2 = Math.hypot(q[0] - v[0], q[1] - v[1]);
  const u1: Point2 = [(p[0] - v[0]) / l1, (p[1] - v[1]) / l1];
  const u2: Point2 = [(q[0] - v[0]) / l2, (q[1] - v[1]) / l2];
  const theta = Math.acos(Math.max(-1, Math.min(1, dot2(u1, u2))));
  if (theta < 1e-6 || theta > Math.PI - 1e-6) return null;
  const half = theta / 2;
  return { X: xy(v), bis: unit([u1[0] + u2[0], u1[1] + u2[1]]), k: 1 / Math.sin(half) - 1, maxR: (Math.min(l1, l2) - 0.01) * Math.tan(half) };
}

/** 커서 위치에서 반지름: 호 가운데가 커서의 이등분선 투영점에 오도록 (접점은 자동으로 따라 움직임) */
export function filletRadiusAt(c: FilletCorner, cursor: Point2): number {
  return dot2(sub(cursor, c.X), c.bis) / c.k;
}
