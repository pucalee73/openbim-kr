// 임시 치수 (결정사항 2026-12-23 (7)): 스케치에서 고른 선 하나의 길이·반지름, 이어진 선의 길이, 나란한 옆 선까지의 간격.
// 치수마다 새 값을 넣었을 때의 스케치(set)를 계산한다. 원칙: 이어진 선은 방향을 유지한 채 따라오고, 접하는 호는 모양을 지킨다.
import { arcInfo, arcMid, bulgeOf, isLineEdge, splineOf, loopArea, xy, type Loop, type LoopVertex } from '../model/profile';
import type { Point2 } from '../model/types';
import { circleInfo, samePoint, scaleCircle } from './sketch2d';
import { allEdges, curveOf, edgeNormal, edgeSeg, findEdge, incidentEdges, mapPoints, pushEdgeBy, sameEdgeRef, translateFrom, type Curves, type EdgeRef } from './sketchEdges';
import { roundInput } from '../model/units';

export interface TempDim {
  readonly kind: 'length' | 'radius' | 'gap';
  /** own = 고른 선, next = 이어진 선, gap = 옆 선까지 */
  readonly role: 'own' | 'next' | 'gap';
  readonly value: number;
  /** 재는 두 점 (반지름이면 둘 다 호 가운데) */
  readonly a: Point2;
  readonly b: Point2;
  /** 치수선을 띄울 방향 (gap은 띄우지 않음) */
  readonly side: Point2 | null;
  /** 새 값을 넣은 스케치. 그 값으로 만들 수 없으면 null */
  set(v: number): Curves | null;
}

/** 간격을 잴 다른 선 (모델 모서리, 회전축, 레벨 면) */
export interface DimLine {
  readonly seg: Loop;
  readonly infinite?: boolean;
}

const sub = (a: Point2 | LoopVertex, b: Point2 | LoopVertex): Point2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point2, b: Point2) => a[0] * b[1] - a[1] * b[0];
const len = (v: Point2) => Math.hypot(v[0], v[1]);
const mul = (v: Point2, k: number): Point2 => [v[0] * k, v[1] * k];
const add = (a: Point2, b: Point2): Point2 => [a[0] + b[0], a[1] + b[1]];
const mid = (a: Point2, b: Point2): Point2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const rp = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
const PAR = 1e-6;

/** 직선 e의 길이를 v로. end 쪽 끝이 움직이고 다른 끝은 그대로 */
export function stretchEdge(c: Curves, e: EdgeRef, end: 'a' | 'b', v: number): Curves | null {
  const seg = edgeSeg(c, e);
  if (!seg || bulgeOf(seg[0]!) || !(v >= 0.01)) return null;
  const [P, Q] = end === 'a' ? [xy(seg[0]!), xy(seg[1]!)] : [xy(seg[1]!), xy(seg[0]!)];
  const d = sub(P, Q);
  const P2 = rp(add(Q, mul(d, v / len(d))));
  const delta = sub(P2, P);
  if (len(delta) < 0.005) return c;
  const nbs = incidentEdges(c, P, e);
  if (nbs.length) {
    const nb = nbs[0]!;
    if (nbs.length === 1 && isLineEdge(nb.seg[0]!)) {
      // 이어진 직선을 통째로 민다 (직사각형은 직사각형으로)
      const r = pushEdgeBy(c, nb.e, dot(delta, edgeNormal(nb.seg)));
      if (r && Math.abs(cross(sub(nb.seg[1]!, nb.seg[0]!), d)) > PAR * len(d) * len(sub(nb.seg[1]!, nb.seg[0]!)) && findEdge(r, Q, P2)) return r;
    }
    // 호가 이어졌으면 호와 그다음 선까지 그대로 옮긴다
    const r = translateFrom(c, [P], delta, e, { fixed: Q });
    if (r && findEdge(r, Q, P2)) return r;
  }
  return mapPoints(c, (p) => (samePoint(p, P) ? P2 : null));
}

/** 호 e의 반지름을 R로: 원은 전체를, 두 직선에 접하는 호(모깎기)는 접한 채로, 그 밖에는 같은 중심으로 */
export function setArcRadius(c: Curves, e: EdgeRef, R: number): Curves | null {
  const seg = edgeSeg(c, e);
  if (!seg || !bulgeOf(seg[0]!) || !(R >= 0.5)) return null;
  const pts = curveOf(c, e)!;
  if (e.set === 'loops' && circleInfo(pts)) {
    const l = scaleCircle(pts, R);
    return l && { ...c, loops: c.loops.map((x, i) => (i === e.i ? l : x)) };
  }
  const [a, b] = [xy(seg[0]!), xy(seg[1]!)];
  const ai = arcInfo(a, b, bulgeOf(seg[0]!));
  const [na, nb] = [incidentEdges(c, a, e), incidentEdges(c, b, e)];
  if (na.length === 1 && nb.length === 1 && isLineEdge(na[0]!.seg[0]!) && isLineEdge(nb[0]!.seg[0]!) && Math.abs(ai.sweep) < Math.PI - 1e-3) {
    const far = (n: (typeof na)[0]) => xy(n.end === 'a' ? n.seg[1]! : n.seg[0]!);
    const [fa, fb] = [far(na[0]!), far(nb[0]!)];
    const [da, db] = [sub(a, fa), sub(b, fb)];
    const den = cross(da, db);
    if (Math.abs(den) > PAR * len(da) * len(db)) {
      const X = add(a, mul(da, cross(sub(b, a), db) / den));
      const T = Math.tan(Math.abs(ai.sweep) / 2);
      const tan = (p: Point2) => Math.abs(len(sub(X, p)) - ai.radius * T) < 0.05 + 1e-4 * ai.radius;
      if (tan(a) && tan(b) && dot(sub(X, a), da) > 0 && dot(sub(X, b), db) > 0) {
        const t = R * T;
        if (t > len(sub(X, fa)) - 0.01 || t > len(sub(X, fb)) - 0.01) return null; // 이어진 선보다 크다
        const at = (d: Point2) => rp(sub(X, mul(d, t / len(d))));
        const [a2, b2] = [at(da), at(db)];
        return mapPoints(c, (p) => (samePoint(p, a) ? a2 : samePoint(p, b) ? b2 : null));
      }
    }
  }
  return pushEdgeBy(c, e, R - ai.radius);
}

/** 길이를 바꿀 때 움직일 끝: 이어지지 않은 끝, 둘 다 같으면 오른쪽(수직선이면 위쪽) 끝 */
function movingEnd(c: Curves, e: EdgeRef, a: Point2, b: Point2): 'a' | 'b' {
  const [fa, fb] = [!incidentEdges(c, a, e).length, !incidentEdges(c, b, e).length];
  if (fa !== fb) return fa ? 'a' : 'b';
  const d = sub(b, a);
  return (Math.abs(d[0]) > 1e-6 * len(d) ? d[0] : d[1]) > 0 ? 'b' : 'a';
}

/** 고른 변 e의 임시 치수들 */
export function tempDims(c: Curves, e: EdgeRef, others: readonly DimLine[] = []): TempDim[] {
  const seg = edgeSeg(c, e);
  if (!seg || splineOf(seg[0]!)) return [];
  const [a, b] = [xy(seg[0]!), xy(seg[1]!)];
  const isArc = !!bulgeOf(seg[0]!);
  const circle = e.set === 'loops' && !!circleInfo(curveOf(c, e)!);
  const out: TempDim[] = [];
  const nbs = circle ? [] : [...incidentEdges(c, a, e).map((n) => ({ ...n, at: a })), ...incidentEdges(c, b, e).map((n) => ({ ...n, at: b }))].filter((n, i, all) => all.findIndex((m) => sameEdgeRef(m.e, n.e)) === i);
  const farOf = (n: (typeof nbs)[0]) => xy(n.end === 'a' ? n.seg[1]! : n.seg[0]!);

  /** 치수선을 띄울 쪽: 루프면 바깥, 열린 선이면 away 반대쪽 */
  const sideOf = (r: EdgeRef, s: Loop, away: Point2 | null): Point2 => {
    const n = edgeNormal(s);
    if (r.set === 'loops') return mul(n, Math.sign(loopArea(c.loops[r.i]!)) || 1);
    return away && dot(sub(away, mid(xy(s[0]!), xy(s[1]!))), n) > 1e-6 ? mul(n, -1) : n;
  };
  const arcDim = (r: EdgeRef, s: Loop, role: 'own' | 'next'): TempDim => {
    const ai = arcInfo(s[0]!, s[1]!, bulgeOf(s[0]!));
    const m = arcMid(s[0]!, s[1]!, bulgeOf(s[0]!));
    return { kind: 'radius', role, value: ai.radius, a: m, b: m, side: mul(sub(m, ai.center), 1 / ai.radius), set: (v) => setArcRadius(c, r, v) };
  };

  if (isArc) out.push(arcDim(e, seg, 'own'));
  else {
    const away = nbs.length ? mul(nbs.reduce<Point2>((s, n) => add(s, farOf(n)), [0, 0]), 1 / nbs.length) : null;
    out.push({ kind: 'length', role: 'own', value: len(sub(b, a)), a, b, side: sideOf(e, seg, away), set: (v) => stretchEdge(c, e, movingEnd(c, e, a, b), v) });
  }
  for (const n of nbs) {
    if (bulgeOf(n.seg[0]!)) {
      out.push(arcDim(n.e, n.seg, 'next'));
      continue;
    }
    if (splineOf(n.seg[0]!)) continue;
    // 고른 직선이 움직여 이웃의 길이를 맞춘다. 고른 것이 호면 호의 모양을 지키려고 이웃의 먼 쪽 끝이 움직인다
    const end = isArc ? (n.end === 'a' ? 'b' : 'a') : n.end;
    out.push({ kind: 'length', role: 'next', value: len(sub(n.seg[1]!, n.seg[0]!)), a: xy(n.seg[0]!), b: xy(n.seg[1]!), side: sideOf(n.e, n.seg, mid(a, b)), set: (v) => stretchEdge(c, n.e, end, v) });
  }
  if (isArc) return out;

  // ── 나란한 옆 선까지의 간격: 양쪽으로 하나씩, 겹쳐 보이는 구간이 있는 가장 가까운 선 ──
  const L = len(sub(b, a));
  const u = mul(sub(b, a), 1 / L);
  const nrm = edgeNormal(seg);
  const lines: DimLine[] = [...allEdges(c).filter((x) => !sameEdgeRef(x, e)).map((x) => ({ seg: edgeSeg(c, x)! })), ...others];
  const best: Partial<Record<'1' | '-1', { g: number; at: number }>> = {};
  for (const l of lines) {
    const [p, q] = [l.seg[0]!, l.seg[1]!];
    if (!isLineEdge(p)) continue;
    const d = sub(q, p);
    if (Math.abs(cross(u, d)) > 1e-5 * len(d)) continue;
    const g = dot(sub(p, a), nrm);
    if (Math.abs(g) < 0.02) continue;
    const [s0, s1] = [dot(sub(p, a), u), dot(sub(q, a), u)];
    const lo = l.infinite ? 0 : Math.max(0, Math.min(s0, s1));
    const hi = l.infinite ? L : Math.min(L, Math.max(s0, s1));
    if (hi - lo < 0.02) continue;
    const key = g > 0 ? '1' : '-1';
    if (!best[key] || Math.abs(g) < Math.abs(best[key].g) - 1e-6) best[key] = { g, at: lo + (hi - lo) * 0.3 };
  }
  for (const hit of Object.values(best)) {
    const { g, at } = hit;
    // 직각으로 이어진 선의 길이와 같은 치수면 겹치므로 뺀다
    if (nbs.some((n) => isLineEdge(n.seg[0]!) && Math.abs(dot(sub(farOf(n), n.at), nrm) - g) < 0.02 && Math.abs(dot(sub(farOf(n), n.at), u)) < 0.02)) continue;
    const p = add(a, mul(u, at));
    out.push({ kind: 'gap', role: 'gap', value: Math.abs(g), a: p, b: add(p, mul(nrm, g)), side: null, set: (v) => (v >= 0.01 ? pushEdgeBy(c, e, g - Math.sign(g) * v) : null) });
  }
  return out;
}
