// 스케치 선분 단위 편집 (레빗 스케치처럼): 루프·열린 선을 이루는 변 하나하나를 고르고, 지우고, 밀고 당기고, 자른다.
// 스케치는 닫힌 루프와 열린 선으로 저장하지만, 편집은 "끝점이 맞닿은 선분들"로 다룬다:
// 끝점이 같은 선분은 이어진 것(조인)으로 보고, 한 선분을 옮기면 그 끝점에 닿은 다른 선분 끝도 따라간다.
// 바꾼 뒤에는 joinOpens로 다시 이어 루프·열린 선을 만든다.
import { arcInfo, bulgeOf, edgeBack, edgeFrom, expandLoop, isLineEdge, splineOf, tessellateChain, transformLoop, transformPoint, withBulge, withSpline, xy, type Loop, type LoopVertex, type PlaneTransform } from '../model/profile';
import type { Point2 } from '../model/types';
import { roundInput } from '../model/units';
import { joinOpens, samePoint } from './sketch2d';

/** 스케치 곡선 묶음 (SketchState의 loops·opens) */
export interface Curves {
  readonly loops: readonly Loop[];
  readonly opens: readonly Loop[];
}

/** 변 참조: 곡선(닫힌 루프 또는 열린 선) + 변 번호 (변 ei = 꼭짓점 ei → ei+1) */
export interface EdgeRef {
  readonly set: 'loops' | 'opens';
  readonly i: number;
  readonly ei: number;
}

const rp = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
const sub = (a: Point2 | LoopVertex, b: Point2 | LoopVertex): Point2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point2, b: Point2) => a[0] * b[1] - a[1] * b[0];
const len = (v: Point2) => Math.hypot(v[0], v[1]);

export const curveOf = (c: Curves, r: { set: 'loops' | 'opens'; i: number }): Loop | undefined => (r.set === 'loops' ? c.loops[r.i] : c.opens[r.i]);
export const edgeCount = (pts: Loop, closed: boolean) => (closed ? pts.length : pts.length - 1);
export const sameEdgeRef = (a: EdgeRef, b: EdgeRef) => a.set === b.set && a.i === b.i && a.ei === b.ei;

/** 변의 두 끝 [시작(벌지), 끝] */
export function edgeSeg(c: Curves, e: EdgeRef): LoopVertex[] | null {
  const pts = curveOf(c, e);
  if (!pts || e.ei < 0 || e.ei >= edgeCount(pts, e.set === 'loops')) return null;
  return [pts[e.ei]!, xy(pts[(e.ei + 1) % pts.length]!)];
}

/** 모든 변 */
export function allEdges(c: Curves): EdgeRef[] {
  const out: EdgeRef[] = [];
  c.loops.forEach((l, i) => {
    for (let ei = 0; ei < edgeCount(l, true); ei++) out.push({ set: 'loops', i, ei });
  });
  c.opens.forEach((l, i) => {
    for (let ei = 0; ei < edgeCount(l, false); ei++) out.push({ set: 'opens', i, ei });
  });
  return out;
}

/** 한 곡선의 모든 변 (Tab: 이어진 선 모두 고르기) */
export function curveEdges(c: Curves, r: { set: 'loops' | 'opens'; i: number }): EdgeRef[] {
  const pts = curveOf(c, r);
  if (!pts) return [];
  return Array.from({ length: edgeCount(pts, r.set === 'loops') }, (_, ei) => ({ set: r.set, i: r.i, ei }));
}

/** 끝점이 a, b인 변 찾기 (방향 무관). 편집 뒤 선택을 다시 잡을 때 */
export function findEdge(c: Curves, a: Point2, b: Point2): EdgeRef | null {
  for (const e of allEdges(c)) {
    const s = edgeSeg(c, e)!;
    if ((samePoint(s[0]!, a) && samePoint(s[1]!, b)) || (samePoint(s[0]!, b) && samePoint(s[1]!, a))) return e;
  }
  return null;
}

/** 열린 선끼리 다시 잇기 (닫히면 루프로) */
function rejoin(loops: readonly Loop[], opens: readonly Loop[]): Curves {
  return joinOpens(loops, opens);
}

const curveKey = (r: { set: string; i: number }) => `${r.set}:${r.i}`;

/**
 * 고른 곡선들을 선분으로 풀어 바꾼 뒤 다시 잇는다.
 * edit(키 "set:i:ei" → 선분)로 선분을 바꾸거나(배열) 지운다(null). 손대지 않은 곡선은 그대로.
 */
function rebuild(c: Curves, touched: Iterable<{ set: 'loops' | 'opens'; i: number }>, edit: (key: string, seg: LoopVertex[]) => LoopVertex[] | null, extra: Loop[] = []): Curves {
  const keys = new Set([...touched].map(curveKey));
  const loops: Loop[] = [];
  const opens: Loop[] = [];
  const segs: Loop[] = [...extra];
  const visit = (set: 'loops' | 'opens', list: readonly Loop[], keep: Loop[]) =>
    list.forEach((pts, i) => {
      if (!keys.has(`${set}:${i}`)) return void keep.push(pts);
      for (let ei = 0; ei < edgeCount(pts, set === 'loops'); ei++) {
        const seg = edit(`${set}:${i}:${ei}`, [pts[ei]!, xy(pts[(ei + 1) % pts.length]!)]);
        if (seg) segs.push(seg);
      }
    });
  visit('loops', c.loops, loops);
  visit('opens', c.opens, opens);
  return rejoin(loops, [...opens, ...segs]);
}

const edgeKey = (e: EdgeRef) => `${e.set}:${e.i}:${e.ei}`;

/** 변 지우기: 루프의 변을 지우면 열린 선이 되고, 열린 선 가운데 변을 지우면 둘로 나뉜다 */
export function deleteEdges(c: Curves, edges: readonly EdgeRef[]): Curves {
  const drop = new Set(edges.map(edgeKey));
  return rebuild(c, edges, (k, seg) => (drop.has(k) ? null : seg));
}

/**
 * 점 옮기기: f가 새 위치를 돌려주는 꼭짓점을 모든 곡선에서 옮긴다(같은 자리의 꼭짓점 = 이어진 끝은 함께).
 * flip이면 두 끝이 모두 옮겨진 호 변의 벌지 부호를 뒤집는다(대칭). inner = 두 끝이 모두 옮겨진 스플라인의 가운데 점들이 갈 자리
 * (없으면 가운데 점은 그대로 두고 끝만 옮긴다). 변 길이가 0이 되면 null.
 */
export function mapPoints(c: Curves, f: (p: Point2) => Point2 | null, flip = false, inner?: (p: Point2) => Point2): Curves | null {
  let bad = false;
  const map = (pts: Loop, closed: boolean): LoopVertex[] => {
    const n = pts.length;
    const moved = pts.map((v) => f(xy(v)));
    const out = pts.map((v, k) => {
      const to = moved[k];
      const next = closed || k < n - 1 ? moved[(k + 1) % n] : null;
      const b = bulgeOf(v);
      const s = splineOf(v);
      if (s) return withSpline(to ?? xy(v), inner && to && next ? { ...s, points: s.points.map(inner) } : s);
      return withBulge(to ?? xy(v), flip && to && next && b ? -b : b);
    });
    for (let k = 0; k < edgeCount(out, closed); k++) {
      const s = splineOf(out[k]!);
      const [a, b] = [out[k]!, out[(k + 1) % n]!];
      if (s ? samePoint(a, s.points[0]!) || samePoint(b, s.points.at(-1)!) : samePoint(a, b)) bad = true;
    }
    return out;
  };
  const loops = c.loops.map((l) => map(l, true));
  const opens = c.opens.map((l) => map(l, false));
  return bad ? null : rejoin(loops, opens);
}

/** 점 p에 끝이 닿은 변들 (except 제외). end = 그 변의 어느 끝이 p인가 */
export function incidentEdges(c: Curves, p: Point2, except?: EdgeRef): { e: EdgeRef; end: 'a' | 'b'; seg: LoopVertex[] }[] {
  const out: { e: EdgeRef; end: 'a' | 'b'; seg: LoopVertex[] }[] = [];
  for (const e of allEdges(c)) {
    if (except && sameEdgeRef(e, except)) continue;
    const seg = edgeSeg(c, e)!;
    if (samePoint(seg[0]!, p)) out.push({ e, end: 'a', seg });
    else if (samePoint(seg[1]!, p)) out.push({ e, end: 'b', seg });
  }
  return out;
}

/** 변의 어느 한 끝이라도 다른 변과 이어져 있나 */
export function edgeJoined(c: Curves, e: EdgeRef): boolean {
  const s = edgeSeg(c, e);
  return !!s && (incidentEdges(c, xy(s[0]!), e).length > 0 || incidentEdges(c, xy(s[1]!), e).length > 0);
}

/** 직선 변의 오른쪽 법선 (반시계 루프에서는 바깥쪽) */
export function edgeNormal(seg: Loop): Point2 {
  const d = sub(seg[1]!, seg[0]!);
  const L = len(d) || 1;
  return [d[1] / L, -d[0] / L];
}

function lineX(p: Point2, d: Point2, q: Point2, e: Point2): Point2 | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-9 * len(d) * len(e)) return null;
  const t = cross(sub(q, p), e) / den;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}

/** 끝 P가 P2로 옮겨 갈 때 이웃 변들이 따라갈 위치: 이웃이 직선 하나면 그 직선을 늘이거나 줄인 교점, 아니면 같은 만큼 평행 이동 */
function followPoint(c: Curves, e: EdgeRef, P: Point2, P2: Point2, dir: Point2): Point2 | null {
  const nbs = incidentEdges(c, P, e);
  if (nbs.length !== 1 || !isLineEdge(nbs[0]!.seg[0]!)) return P2;
  const nb = nbs[0]!;
  const Q = xy(nb.end === 'a' ? nb.seg[1]! : nb.seg[0]!); // 이웃의 다른 끝
  const X = lineX(P2, dir, Q, sub(P, Q));
  if (!X) return P2; // 같은 방향(일직선)으로 이어진 이웃: 함께 평행 이동
  // 교점이 이웃의 다른 끝을 지나치면 이웃은 반대편으로 다시 길어진다. 딱 그 끝이면 길이가 0이라 안 됨
  return samePoint(X, Q) ? null : X;
}

/** 끝 P에 이어진 것이 dir 방향 직선에 접하는 호 하나인가 */
function tangentArcAt(c: Curves, e: EdgeRef, P: Point2, dir: Point2): boolean {
  const nbs = incidentEdges(c, P, e);
  if (nbs.length !== 1) return false;
  const s = nbs[0]!.seg;
  if (!bulgeOf(s[0]!)) return false;
  const r = sub(P, arcInfo(s[0]!, s[1]!, bulgeOf(s[0]!)).center);
  return Math.abs(dot(r, dir)) < 1e-3 * len(r) * len(dir);
}

/**
 * 점들을 delta만큼 옮기고, 이어진 변도 모양 그대로 따라 옮긴다. delta와 나란한 직선을 만나면 그 직선이 늘거나 줄며 멈춘다.
 * strict면 나란하지 않은 직선을 만났을 때, fixed면 그 점까지 옮겨야 할 때 null. 줄다가 길이가 0이 되어도 null.
 */
export function translateFrom(c: Curves, starts: readonly Point2[], delta: Point2, skip: EdgeRef, o: { strict?: boolean; fixed?: Point2 }): Curves | null {
  const moved: Point2[] = [...starts];
  const seen: EdgeRef[] = [skip];
  for (let k = 0; k < moved.length; k++) {
    const P = moved[k]!;
    for (const nb of incidentEdges(c, P)) {
      if (seen.some((x) => sameEdgeRef(x, nb.e))) continue;
      seen.push(nb.e);
      const far = xy(nb.end === 'a' ? nb.seg[1]! : nb.seg[0]!);
      if (moved.some((q) => samePoint(q, far))) continue;
      if (isLineEdge(nb.seg[0]!)) {
        const v = sub(far, P);
        if (Math.abs(cross(v, delta)) < 1e-5 * len(v) * len(delta)) {
          if (dot(sub(v, delta), v) <= 0.01 * len(v)) return null;
          continue;
        }
        if (o.strict) return null;
      }
      if (o.fixed && samePoint(far, o.fixed)) return null;
      moved.push(far);
    }
  }
  return mapPoints(c, (p) => (moved.some((q) => samePoint(q, p)) ? rp([p[0] + delta[0], p[1] + delta[1]]) : null), false, (p) => rp([p[0] + delta[0], p[1] + delta[1]]));
}

/**
 * 변 밀고 당기기: 직선 변은 오른쪽 법선(반시계 루프의 바깥) 방향으로 d만큼 평행 이동하고, 끝에 이어진 직선은 방향을 유지한 채
 * 늘이거나 줄여(교점) 따라온다. 이웃이 다 줄어들면 반대편으로 넘어가 다시 길어진다. 호 변은 같은 중심으로 반지름을 d만큼 키운다(바깥 +).
 * 어느 변의 길이가 0이 되는 자리면 null.
 */
export function pushEdgeBy(c: Curves, e: EdgeRef, d: number): Curves | null {
  const seg = edgeSeg(c, e);
  if (!seg || splineOf(seg[0]!)) return null;
  const a = xy(seg[0]!);
  const b = xy(seg[1]!);
  const bu = bulgeOf(seg[0]!);
  let a2: Point2;
  let b2: Point2;
  let a3: Point2 | null;
  let b3: Point2 | null;
  if (bu) {
    const ai = arcInfo(a, b, bu);
    const R2 = ai.radius + d;
    if (!(R2 >= 0.5)) return null;
    const k = R2 / ai.radius;
    const C = ai.center;
    a3 = a2 = [C[0] + (a[0] - C[0]) * k, C[1] + (a[1] - C[1]) * k];
    b3 = b2 = [C[0] + (b[0] - C[0]) * k, C[1] + (b[1] - C[1]) * k];
  } else {
    const n = edgeNormal(seg);
    const dir = sub(b, a);
    a2 = [a[0] + n[0] * d, a[1] + n[1] * d];
    b2 = [b[0] + n[0] * d, b[1] + n[1] * d];
    if (tangentArcAt(c, e, a, dir) || tangentArcAt(c, e, b, dir)) {
      // 접하는 호(둥근 모서리)는 찌그러지지 않게 함께 옮기고 그다음 직선이 늘거나 준다
      const r = translateFrom(c, [a, b], [n[0] * d, n[1] * d], e, { strict: true });
      if (r) return r;
    }
    a3 = followPoint(c, e, a, a2, dir);
    b3 = followPoint(c, e, b, b2, dir);
  }
  if (!a3 || !b3) return null;
  const A = rp(a3);
  const B = rp(b3);
  if (samePoint(A, B)) return null;
  return mapPoints(c, (p) => (samePoint(p, a) ? A : samePoint(p, b) ? B : null));
}

/**
 * 고른 변들을 T로 옮기기(제자리): 변의 끝점을 옮기고, 그 끝에 이어진 고르지 않은 변은 늘어나 따라온다(레빗 이동의 "분리" 끔).
 * 대칭이면 고른 호의 방향도 뒤집는다.
 */
export function transformEdges(c: Curves, edges: readonly EdgeRef[], T: PlaneTransform): Curves | null {
  const pts: Point2[] = [];
  for (const e of edges) {
    const s = edgeSeg(c, e);
    if (s) pts.push(xy(s[0]!), xy(s[1]!));
  }
  return mapPoints(c, (p) => (pts.some((q) => samePoint(q, p)) ? rp(transformPoint(p, T)) : null), T.kind === 'mirror', (p) => rp(transformPoint(p, T)));
}

/** 고른 변들의 복사본을 T로 옮겨 더하기 (이어지는 것끼리는 이어짐) */
export function copyEdges(c: Curves, edges: readonly EdgeRef[], Ts: readonly PlaneTransform[]): Curves {
  const segs = edges.map((e) => edgeSeg(c, e)).filter((s): s is LoopVertex[] => !!s);
  const extra: Loop[] = [];
  for (const T of Ts) {
    for (const s of segs) {
      const [a, b] = transformLoop([s[0]!, xy(s[1]!)], T) as [LoopVertex, LoopVertex];
      const own = splineOf(a);
      extra.push([own ? withSpline(rp(xy(a)), { ...own, points: own.points.map(rp) }) : edgeFrom(rp(xy(a)), a), rp(xy(b))]);
    }
  }
  return rejoin(c.loops, [...c.opens, ...extra]);
}

/** 변 위의 점 p까지의 비율 (0 = 시작, 1 = 끝)과 변 길이 */
function along(seg: Loop, p: Point2): { k: number; length: number } {
  const [a, b] = [seg[0]!, seg[1]!];
  const bu = bulgeOf(a);
  if (bu) {
    const c = arcInfo(a, b, bu);
    const s = Math.sign(c.sweep);
    let d = (Math.atan2(p[1] - c.center[1], p[0] - c.center[0]) - c.startAngle) * s;
    const TAU = Math.PI * 2;
    d = ((d % TAU) + TAU) % TAU;
    const sweep = Math.abs(c.sweep);
    if (d > sweep) d = d - sweep < TAU - d ? sweep : 0; // 호 밖이면 가까운 끝
    return { k: d / sweep, length: c.radius * sweep };
  }
  if (splineOf(a)) {
    const pts = tessellateChain(seg);
    return { k: 0, length: pts.reduce((n, q, i) => (i ? n + len(sub(q, pts[i - 1]!)) : 0), 0) };
  }
  const d = sub(b, a);
  const L = len(d);
  return { k: dot(sub(p, a), d) / (L * L), length: L };
}

/** 변 e를 그 위의 점 p에서 둘로 나눈다. 곡선은 이어진 채로 꼭짓점만 하나 는다(e → e, e+1). 끝점이면 null */
export function splitEdge(c: Curves, e: EdgeRef, p: Point2): Curves | null {
  const seg = edgeSeg(c, e);
  if (!seg || splineOf(seg[0]!)) return null;
  const { k, length } = along(seg, p);
  if (k * length < 0.01 || (1 - k) * length < 0.01) return null;
  const q = rp(p);
  const quarter = Math.atan(bulgeOf(seg[0]!)); // 중심각 / 4
  const cut = (pts: Loop): LoopVertex[] => [
    ...pts.slice(0, e.ei),
    withBulge(xy(pts[e.ei]!), quarter ? Math.tan(quarter * k) : 0),
    withBulge(q, quarter ? Math.tan(quarter * (1 - k)) : 0),
    ...pts.slice(e.ei + 1),
  ];
  const put = (list: readonly Loop[], on: boolean) => list.map((l, i) => (on && i === e.i ? cut(l) : l));
  return { loops: put(c.loops, e.set === 'loops'), opens: put(c.opens, e.set === 'opens') };
}

/** 한 곡선 위의 두 점 사이를 끊어 없앤다 (레빗 "내부 세그먼트 삭제"). 닫힌 루프면 짧은 쪽. 같은 곡선이 아니거나 두 점이 같으면 null */
export function cutBetween(c: Curves, first: EdgeRef & { p: Point2 }, second: EdgeRef & { p: Point2 }): { curves: Curves; removed: Loop[] } | null {
  if (first.set !== second.set || first.i !== second.i) return null;
  // 같은 변이면 시작에서 먼 점부터 나눈다 (앞의 변 번호가 바뀌지 않게)
  const seg = edgeSeg(c, first);
  if (!seg) return null;
  const order = second.ei !== first.ei ? second.ei > first.ei : along(seg, second.p).k > along(seg, first.p).k;
  const [lo, hi] = order ? [first, second] : [second, first];
  let cur = splitEdge(c, hi, hi.p) ?? c;
  cur = splitEdge(cur, lo, lo.p) ?? cur;
  const pts = curveOf(cur, first)!;
  const at = (p: Point2) => pts.findIndex((v) => Math.hypot(v[0] - p[0], v[1] - p[1]) < 0.02);
  const [i0, i1] = [at(lo.p), at(hi.p)].sort((x, y) => x - y) as [number, number];
  if (i0 < 0 || i0 === i1) return null;
  const closed = first.set === 'loops';
  const n = edgeCount(pts, closed);
  let gone = Array.from({ length: i1 - i0 }, (_, k) => i0 + k);
  if (closed) {
    const rest = Array.from({ length: n }, (_, k) => k).filter((k) => !gone.includes(k));
    const size = (list: number[]) => list.reduce((s, ei) => s + along(edgeSeg(cur, { set: first.set, i: first.i, ei })!, xy(pts[ei]!)).length, 0);
    if (size(rest) < size(gone)) gone = rest;
  }
  const edges = gone.map((ei): EdgeRef => ({ set: first.set, i: first.i, ei }));
  return { curves: deleteEdges(cur, edges), removed: edges.map((x) => edgeSeg(cur, x)!) };
}

export type CornerError = 'notLines' | 'parallel' | 'flipped' | 'already';

/**
 * 코너로 자르기/연장 (레빗 TR 코너): 두 직선 변을 교점 X까지 자르거나 늘여 X에서 잇는다. 어느 곡선의 변이든(루프의 변, 가운데 변 포함) 된다.
 * 교점이 변 안에 있으면(자르기) 클릭한 쪽을 남기고, 밖이면(늘이기) X에서 먼 끝을 남긴다.
 * 잘려 나간 쪽에 이어져 있던 변은 떨어져 남는다(레빗처럼).
 */
export function cornerTrim(
  c: Curves,
  A: EdgeRef & { click?: Point2 | null },
  B: EdgeRef & { click?: Point2 | null },
): { ok: true; curves: Curves; X: Point2; keepA: Point2; keepB: Point2 } | { ok: false; reason: CornerError } {
  const sa = edgeSeg(c, A);
  const sb = edgeSeg(c, B);
  if (!sa || !sb || !isLineEdge(sa[0]!) || !isLineEdge(sb[0]!)) return { ok: false, reason: 'notLines' };
  const [a0, a1] = [xy(sa[0]!), xy(sa[1]!)];
  const [b0, b1] = [xy(sb[0]!), xy(sb[1]!)];
  const Xr = lineX(a0, sub(a1, a0), b0, sub(b1, b0));
  if (!Xr) return { ok: false, reason: 'parallel' };
  const X = rp(Xr);
  const keep = (p0: Point2, p1: Point2, click?: Point2 | null): Point2 => {
    const d = sub(p1, p0);
    const L2 = dot(d, d);
    const t = dot(sub(X, p0), d) / L2;
    if (t > 1e-6 && t < 1 - 1e-6) {
      // 자르기: 클릭한 쪽(없으면 긴 쪽)을 남긴다
      const tc = click ? dot(sub(click, p0), d) / L2 : t < 0.5 ? 1 : 0;
      return tc < t ? p0 : p1;
    }
    return Math.hypot(p0[0] - X[0], p0[1] - X[1]) > Math.hypot(p1[0] - X[0], p1[1] - X[1]) ? p0 : p1;
  };
  const ka = keep(a0, a1, A.click);
  const kb = keep(b0, b1, B.click);
  if (samePoint(ka, X) || samePoint(kb, X)) return { ok: false, reason: 'flipped' };
  // 이미 X에서 만나고 남길 끝도 그대로면 할 일 없음
  const touches = (p0: Point2, p1: Point2, k: Point2) => (samePoint(p0, X) || samePoint(p1, X)) && (samePoint(k, p0) || samePoint(k, p1));
  if (touches(a0, a1, ka) && touches(b0, b1, kb)) return { ok: false, reason: 'already' };
  const kA = edgeKey(A);
  const kB = edgeKey(B);
  const curves = rebuild(c, [A, B], (k, seg) => (k === kA ? [ka, X] : k === kB ? [X, kb] : seg));
  return { ok: true, curves, X, keepA: ka, keepB: kb };
}

/** 꼭짓점 X에서 두 변(다른 끝 p, q)이 만나는 곡선과 그 꼭짓점 번호 (모깎기 호용) */
export function findCorner(c: Curves, X: Point2, p: Point2, q: Point2): { set: 'loops' | 'opens'; i: number; vi: number } | null {
  const sets: ['loops' | 'opens', readonly Loop[]][] = [
    ['loops', c.loops],
    ['opens', c.opens],
  ];
  for (const [set, list] of sets) {
    for (let i = 0; i < list.length; i++) {
      const pts = list[i]!;
      const n = pts.length;
      const closed = set === 'loops';
      for (let vi = 0; vi < n; vi++) {
        if (!closed && (vi === 0 || vi === n - 1)) continue;
        if (!samePoint(pts[vi]!, X)) continue;
        const prev = pts[(vi - 1 + n) % n]!;
        const next = pts[(vi + 1) % n]!;
        const ends = (u: Point2 | LoopVertex, w: Point2 | LoopVertex) => (samePoint(u, p) && samePoint(w, q)) || (samePoint(u, q) && samePoint(w, p));
        if (ends(prev, next)) return { set, i, vi };
      }
    }
  }
  return null;
}

/**
 * 시작-끝-반지름 호의 접선 후보 (세 번째 점 스냅): 시작점 S나 끝점 E에 이어진 선이 있으면 그 선에 부드럽게 이어지는 호의 벌지.
 * chain = 그리는 중인 체인(마지막 점 = S). 선이 S에서 끝나면 그 진행 방향을 이어받고, E에서는 호가 그 선으로 이어져 들어간다.
 * 같은 벌지(양쪽 다 접선)는 하나로 합친다.
 */
export function arcTangentCandidates(c: Curves, chain: Loop, S: Point2, E: Point2): { b: number; at: 'start' | 'end' | 'both' }[] {
  /** 점 P에서 끝나는 변들의 "P를 지나 이어지는" 방향 */
  const outDirs = (P: Point2, withChain: boolean): Point2[] => {
    const segs: Loop[] = incidentEdges(c, P).map((h) => (h.end === 'b' ? h.seg : reverseSeg(h.seg)));
    if (withChain && chain.length >= 2) {
      const n = chain.length;
      if (samePoint(chain[n - 1]!, P)) segs.push([chain[n - 2]!, xy(chain[n - 1]!)]);
      if (samePoint(chain[0]!, P)) segs.push(reverseSeg([chain[0]!, xy(chain[1]!)]));
    }
    return segs.map((s) => segEndDir(s)).filter((d): d is Point2 => !!d);
  };
  const out: { b: number; at: 'start' | 'end' | 'both' }[] = [];
  const add = (b: number, at: 'start' | 'end') => {
    if (!b || !Number.isFinite(b) || Math.abs(b) > 1e3) return;
    const same = out.find((o) => Math.abs(o.b - b) < 1e-6 * (1 + Math.abs(b)));
    if (same) {
      if (same.at !== at) same.at = 'both';
    } else out.push({ b, at });
  };
  for (const d of outDirs(S, true)) add(tangentBulge(S, d, E), 'start');
  // 끝: 호가 E에서 그 선 쪽으로 들어가야 하므로, E에서 거꾸로(선의 반대 방향으로) 출발하는 호를 뒤집은 것
  for (const d of outDirs(E, true)) add(-tangentBulge(E, d, S), 'end');
  return out;
}

function reverseSeg(seg: Loop): LoopVertex[] {
  return [edgeBack(seg[1]!, seg[0]!), xy(seg[0]!)];
}

/** 변 [a, b]의 b에서의 진행 방향 (단위 벡터) */
function segEndDir(seg: Loop): Point2 | null {
  const [a, b] = expandLoop(seg, false).slice(-2) as [LoopVertex, LoopVertex];
  const d = sub(b, a);
  const L = len(d);
  if (L < 1e-9) return null;
  const u: Point2 = [d[0] / L, d[1] / L];
  const bu = bulgeOf(a);
  if (!bu) return u;
  const half = 2 * Math.atan(bu); // 중심각의 절반
  return [u[0] * Math.cos(half) - u[1] * Math.sin(half), u[0] * Math.sin(half) + u[1] * Math.cos(half)];
}

/** 시작점 s에서 방향 t로 접하며 e에서 끝나는 호의 벌지 (e가 접선 위면 0) */
function tangentBulge(s: Point2, t: Point2, e: Point2): number {
  const d = sub(e, s);
  if (len(d) < 1e-9) return 0;
  const half = Math.atan2(cross(t, d), dot(t, d));
  if (Math.abs(half) < 1e-6) return 0;
  return Math.tan(half / 2);
}
