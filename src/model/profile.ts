// 프로파일의 호 변 (작업 5)
//
// 저장 형식(레시피): 꼭짓점 목록 outer + 호 목록 arcs. 호 하나 = { edge, mid }.
//   edge i는 outer[i] → outer[i+1](마지막은 outer[0]) 변이고, mid는 그 호 위의 한 점이다.
//   즉 호는 시작·중간·끝 세 점으로 저장한다(IFC IfcArcIndex와 같은 방식). arcs에 없는 변은 직선.
// 계산 형식(루프): 꼭짓점마다 벌지(bulge = tan(중심각/4), + 반시계 / − 시계 / 0 직선)를 붙인 배열.
//   간격띄우기·모깎기·면적 계산이 벌지로 하는 편이 간단해서, 저장 형식과 오갈 수 있게 변환 함수를 둔다.
// 계산 중간값은 반올림하지 않는다. 반올림은 normalizeProfile(입력 정리)에서만 한다.
import { isSimplePolygon, LENGTH_EPS, polygonInside, polygonsTouch, signedArea } from './geometry2d';
import { splineArcs, type ArcRun } from '../geometry/spline';
import type { Point2, Profile, ProfileArc, ProfileRing, ProfileSpline } from './types';
import { roundInput } from './units';

export type { Profile, ProfileArc, ProfileRing, ProfileSpline };

/** 스플라인 변이 지나는 가운데 점들. closed면 이 변 하나로 닫힌 곡선 */
export interface SplineEdge {
  readonly points: readonly Point2[];
  readonly closed?: true;
}

/**
 * 계산용 꼭짓점: [x, y] 또는 [x, y, 벌지]. 벌지는 이 점에서 다음 점으로 가는 변의 것.
 * [x, y, 0, 스플라인]은 스케치에서만 쓴다: profileToLoop은 스플라인을 호의 연속으로 풀어 주므로 형상·IFC 쪽에는 오지 않는다.
 */
export type LoopVertex = readonly [number, number] | readonly [number, number, number] | readonly [number, number, 0, SplineEdge];
export type Loop = readonly LoopVertex[];

const TAU = Math.PI * 2;
const normAngle = (a: number) => ((a % TAU) + TAU) % TAU;

export const bulgeOf = (v: LoopVertex): number => v[2] ?? 0;
export const xy = (v: LoopVertex): Point2 => [v[0], v[1]];
export const withBulge = (p: Point2, b: number): LoopVertex => (b ? [p[0], p[1], b] : [p[0], p[1]]);
export const splineOf = (v: LoopVertex): SplineEdge | undefined => v[3];
export const withSpline = (p: Point2, s: SplineEdge): LoopVertex => [p[0], p[1], 0, s];
/** 자리만 p로 바꾸고, v에서 나가는 변(직선·호·스플라인)은 그대로 */
export const edgeFrom = (p: Point2 | LoopVertex, v: LoopVertex): LoopVertex => (v[3] ? [p[0], p[1], 0, v[3]] : withBulge([p[0], p[1]], bulgeOf(v)));
/** p에서 v의 변을 거꾸로 가는 꼭짓점 */
export const edgeBack = (p: Point2 | LoopVertex, v: LoopVertex): LoopVertex => (v[3] ? [p[0], p[1], 0, { ...v[3], points: v[3].points.slice().reverse() }] : withBulge([p[0], p[1]], -bulgeOf(v)));
/** 직선 변인가 */
export const isLineEdge = (v: LoopVertex): boolean => !bulgeOf(v) && !v[3];

/** 같은 스플라인을 거듭 계산하지 않게 (끌거나 마우스를 움직일 때마다 그린다) */
const runs = new WeakMap<readonly Point2[], { a: Point2; b: Point2; closed: boolean; run: ArcRun }>();
function splineRun(a: LoopVertex, b: LoopVertex, s: SplineEdge): ArcRun {
  const old = runs.get(s.points);
  if (old && old.closed === !!s.closed && old.a[0] === a[0] && old.a[1] === a[1] && old.b[0] === b[0] && old.b[1] === b[1]) return old.run;
  const run = splineArcs(s.closed ? [xy(a), ...s.points] : [xy(a), ...s.points, xy(b)], !!s.closed);
  runs.set(s.points, { a: xy(a), b: xy(b), closed: !!s.closed, run });
  return run;
}

/** 스플라인 변을 접하는 호의 연속으로 푼다. 다른 변은 그대로 */
export function expandLoop(loop: Loop, closed = true): Loop {
  if (!loop.some((v) => v[3])) return loop;
  return loop.flatMap((v, i): LoopVertex[] => {
    if (!v[3] || (!closed && i === loop.length - 1)) return [v];
    return splineRun(v, loop[(i + 1) % loop.length]!, v[3]).slice(0, -1).map((r) => withBulge([r[0], r[1]], r[2]));
  });
}

/** 변 하나 [시작, 끝]을 펼친 점들 (양 끝 포함) */
export const edgePoints = (a: LoopVertex, b: LoopVertex): Point2[] => tessellateChain([a, xy(b)]);

export interface ArcInfo {
  readonly center: Point2;
  readonly radius: number;
  /** 부호 있는 중심각 (rad). + 반시계 */
  readonly sweep: number;
  /** 시작점 방향각 (rad) */
  readonly startAngle: number;
}

/** 두 점과 벌지로 정한 호 */
export function arcInfo(a: Point2 | LoopVertex, b: Point2 | LoopVertex, bulge: number): ArcInfo {
  const sweep = 4 * Math.atan(bulge);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const c = Math.hypot(dx, dy);
  const h = c / 2 / Math.tan(sweep / 2);
  const cx = (a[0] + b[0]) / 2 - (dy / c) * h;
  const cy = (a[1] + b[1]) / 2 + (dx / c) * h;
  return { center: [cx, cy], radius: Math.hypot(a[0] - cx, a[1] - cy), sweep, startAngle: Math.atan2(a[1] - cy, a[0] - cx) };
}

/** 호의 가운데 점 */
export function arcMid(a: Point2 | LoopVertex, b: Point2 | LoopVertex, bulge: number): Point2 {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const c = Math.hypot(dx, dy);
  const s = (bulge * c) / 2;
  return [(a[0] + b[0]) / 2 + (dy / c) * s, (a[1] + b[1]) / 2 - (dx / c) * s];
}

/** 시작 a → 끝 e, p를 지나는 호의 벌지. 세 점이 한 직선 위이거나 점이 겹치면 0 */
export function bulgeThrough(a: Point2, e: Point2, p: Point2): number {
  const ux = e[0] - a[0];
  const uy = e[1] - a[1];
  const vx = p[0] - a[0];
  const vy = p[1] - a[1];
  const cr = ux * vy - uy * vx;
  const L2 = ux * ux + uy * uy;
  if (L2 < 1e-12 || Math.abs(cr) < 1e-4 * L2) return 0;
  const A = ux * ux + uy * uy;
  const B = vx * vx + vy * vy;
  const c: Point2 = [a[0] + (vy * A - uy * B) / (2 * cr), a[1] + (ux * B - vx * A) / (2 * cr)];
  const start = Math.atan2(a[1] - c[1], a[0] - c[0]);
  const s = normAngle(Math.atan2(e[1] - c[1], e[0] - c[0]) - start);
  const sp = normAngle(Math.atan2(p[1] - c[1], p[0] - c[0]) - start);
  return Math.tan((sp < s ? s : s - TAU) / 4);
}

/** 호 위의 중간 점들 (양 끝 제외). 화면 표시·교차 판정용, 6°마다 */
export function arcPoints(a: Point2 | LoopVertex, b: Point2 | LoopVertex, bulge: number): Point2[] {
  const { center, radius, sweep, startAngle } = arcInfo(a, b, bulge);
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 30)));
  const out: Point2[] = [];
  for (let k = 1; k < n; k++) {
    const t = startAngle + (sweep * k) / n;
    out.push([center[0] + radius * Math.cos(t), center[1] + radius * Math.sin(t)]);
  }
  return out;
}

/** 닫힌 루프를 다각형으로 펼친다 */
export function tessellateLoop(loop: Loop): Point2[] {
  const out: Point2[] = [];
  const l = expandLoop(loop);
  l.forEach((v, i) => {
    out.push(xy(v));
    const b = bulgeOf(v);
    if (b) out.push(...arcPoints(v, l[(i + 1) % l.length]!, b));
  });
  return out;
}

/** 열린 체인을 펼친다 (마지막 점의 벌지는 무시) */
export function tessellateChain(points: Loop): Point2[] {
  const out: Point2[] = [];
  const chain = expandLoop(points, false);
  chain.forEach((v, i) => {
    out.push(xy(v));
    const b = bulgeOf(v);
    if (b && i < chain.length - 1) out.push(...arcPoints(v, chain[i + 1]!, b));
  });
  return out;
}

/** 호를 포함한 정확한 부호 면적 (mm², + 반시계) */
export function loopArea(l: Loop): number {
  const loop = expandLoop(l);
  let area = signedArea(loop.map(xy));
  loop.forEach((v, i) => {
    const b = bulgeOf(v);
    if (!b) return;
    const { radius, sweep } = arcInfo(v, loop[(i + 1) % loop.length]!, b);
    area += ((radius * radius) / 2) * (sweep - Math.sin(sweep));
  });
  return area;
}

/** 방향을 뒤집은 루프 (벌지 부호도 뒤집음) */
export function reverseLoop(loop: Loop): LoopVertex[] {
  const n = loop.length;
  const out: LoopVertex[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(edgeBack(loop[i]!, loop[(i - 1 + n) % n]!));
  return out;
}

/** 닫을 수 있는 루프인가: 꼭짓점 3개 이상, 호나 스플라인이 있으면 2개 이상, 스플라인 하나로 닫히면 1개 */
export function canCloseLoop(loop: Loop): boolean {
  return loop.length >= 3 || (loop.length === 2 && loop.some((v) => !isLineEdge(v))) || (loop.length === 1 && (splineOf(loop[0]!)?.points.length ?? 0) >= 2);
}

/** 단순 루프인가: 펼친 다각형이 자기 교차·점 겹침이 없음 */
export function isSimpleLoop(loop: Loop): boolean {
  if (!canCloseLoop(loop)) return false;
  return isSimplePolygon(tessellateLoop(loop));
}

/** 저장 형식 → 계산 형식 (바깥 경계. 구멍은 profileHoleLoops). 스플라인은 호의 연속으로 푼다 */
export const profileToLoop = (profile: ProfileRing): LoopVertex[] => [...expandLoop(profileToSketch(profile))];

/** 스플라인을 저장 형식에서 뺀 닫힌 선: 호의 연속으로. 꼭짓점과 호를 직접 읽는 쪽(커널, IFC)에 넘길 때 */
export function plainProfile(profile: Profile): Profile {
  if (!profile.splines && !profile.holes?.some((h) => h.splines)) return profile;
  const ring = (r: ProfileRing): ProfileRing => (r.splines ? loopToProfile(profileToLoop(r)) : r);
  return { ...ring(profile), ...(profile.holes ? { holes: profile.holes.map(ring) } : {}) };
}

/** 스냅할 점: 꼭짓점, 스플라인이 지나는 점, 호의 중심. 스플라인을 푼 호의 이음점은 넣지 않는다 */
export const profileKeyPoints = (profile: Profile): Point2[] =>
  [profile, ...(profile.holes ?? [])].flatMap((ring) => {
    const loop = profileToSketch(ring);
    return loop.flatMap((v, i) => [xy(v), ...(splineOf(v)?.points ?? []), ...(bulgeOf(v) ? [arcInfo(v, loop[(i + 1) % loop.length]!, bulgeOf(v)).center] : [])]);
  });

/** 저장 형식 → 스케치에서 고치는 형식: 스플라인은 변 하나로 남는다 */
export function profileToSketch(profile: ProfileRing): LoopVertex[] {
  const splines = new Map((profile.splines ?? []).map((s) => [s.edge, s] as const));
  const arcs = new Map((profile.arcs ?? []).map((a) => [a.edge, a.mid] as const));
  const n = profile.outer.length;
  return profile.outer.map((p, i) => {
    const s = splines.get(i);
    if (s) return withSpline(p, { points: s.points, ...(s.closed ? { closed: true } : {}) });
    const mid = arcs.get(i);
    return withBulge(p, mid ? bulgeThrough(p, profile.outer[(i + 1) % n]!, mid) : 0);
  });
}

/** 구멍들의 계산 형식 (저장한 대로 반시계) */
export const profileHoleLoops = (profile: Profile): LoopVertex[][] => (profile.holes ?? []).map(profileToLoop);

/** 계산 형식 → 저장 형식 (반올림 없음) */
export function loopToProfile(loop: Loop): ProfileRing {
  const outer = loop.map(xy);
  const arcs: ProfileArc[] = [];
  const splines: ProfileSpline[] = [];
  loop.forEach((v, i) => {
    const s = splineOf(v);
    if (s) splines.push({ edge: i, points: s.points, ...(s.closed ? { closed: true as const } : {}) });
    const b = bulgeOf(v);
    if (b) arcs.push({ edge: i, mid: arcMid(v, loop[(i + 1) % loop.length]!, b) });
  });
  return { outer, ...(arcs.length ? { arcs } : {}), ...(splines.length ? { splines } : {}) };
}

/** 프로파일 면적 (mm²): 바깥 경계 부호 면적 − 구멍 면적 */
export const profileArea = (profile: Profile): number =>
  loopArea(profileToLoop(profile)) - (profile.holes ?? []).reduce((s, h) => s + Math.abs(loopArea(profileToLoop(h))), 0);

/**
 * 입력 정리: 꼭짓점 0.01 mm 반올림, 반시계 방향으로 맞춤(호 번호도 함께 바꿈), 호는 변 번호순.
 * 호의 중간점은 반올림하지 않는다: 반지름·중심각에서 계산한 작도점이라, 반올림하면 반지름이 어긋난다
 * (예: R 2000 → 2000.01). 호 없는 프로파일은 arcs를 두지 않는다.
 */
export function normalizeProfile(outerIn: readonly Point2[], arcsIn: readonly ProfileArc[] = [], holesIn: readonly HoleInput[] = [], splinesIn: readonly ProfileSpline[] = []): Profile {
  const ring = normalizeRing(outerIn, arcsIn, splinesIn);
  if (!holesIn.length) return ring;
  return { ...ring, holes: holesIn.map((h) => normalizeRing(h.profile, h.arcs ?? [], h.splines ?? [])) };
}

/** 구멍 입력: 명령 인자와 같은 모양 */
export interface HoleInput {
  readonly profile: readonly Point2[];
  readonly arcs?: readonly ProfileArc[];
  readonly splines?: readonly ProfileSpline[];
}

/** 닫힌 선의 방향을 뒤집는다 (호 중간점은 그대로, 변 번호만 바뀜 — 정확히 같은 곡선) */
export function reverseRing(ring: ProfileRing): ProfileRing {
  const n = ring.outer.length;
  const outer = ring.outer.slice().reverse();
  // 뒤집으면 꼭짓점 k' = n-1-k, 변 e(k→k+1)는 변 n-2-e(꼭짓점 n-2-e → n-1-e)가 된다
  const back = (edge: number) => (((n - 2 - edge) % n) + n) % n;
  const byEdge = (a: { edge: number }, b: { edge: number }) => a.edge - b.edge;
  const arcs = (ring.arcs ?? []).map((a) => ({ edge: back(a.edge), mid: a.mid })).sort(byEdge);
  const splines = (ring.splines ?? []).map((s) => ({ ...s, edge: back(s.edge), points: s.points.slice().reverse() })).sort(byEdge);
  return { outer, ...(arcs.length ? { arcs } : {}), ...(splines.length ? { splines } : {}) };
}

function normalizeRing(outerIn: readonly Point2[], arcsIn: readonly ProfileArc[], splinesIn: readonly ProfileSpline[]): ProfileRing {
  const r = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
  const outer = outerIn.map(r);
  const arcs = arcsIn.map((a) => ({ edge: a.edge, mid: [a.mid[0], a.mid[1]] as Point2 })).sort((a, b) => a.edge - b.edge);
  const splines = splinesIn.map((s) => ({ edge: s.edge, points: s.points.map(r), ...(s.closed ? { closed: true as const } : {}) })).sort((a, b) => a.edge - b.edge);
  const ring: ProfileRing = { outer, ...(arcs.length ? { arcs } : {}), ...(splines.length ? { splines } : {}) };
  // 잘못된 스플라인은 여기서 계산하지 않는다 (검증이 까닭을 알린다)
  if (splines.length && checkStructure(ring)) return ring;
  return loopArea(profileToLoop(ring)) < 0 ? reverseRing(ring) : ring;
}

/** 스플라인 하나가 지나는 점의 한도 */
export const MAX_SPLINE_POINTS = 200;

export type ProfileProblem = readonly [code: string, message: string];

/** 프로파일 검사. 문제 목록(없으면 빈 배열) */
export function checkProfile(profile: Profile): ProfileProblem[] {
  const out = checkRing(profile, '프로파일');
  const holes = profile.holes;
  if (holes === undefined) return out;
  if (!Array.isArray(holes) || !holes.length) return [...out, ['profile.holes', 'holes가 비어 있지 않은 배열이 아님']];
  holes.forEach((h, k) => out.push(...checkRing(h, `구멍 ${k + 1}`)));
  if (out.length) return out;
  // 구멍은 바깥 경계 안에, 서로 닿거나 겹치지 않게 (호는 펼친 다각형으로 본다)
  const outerPoly = tessellateLoop(profileToLoop(profile));
  const holePolys = holes.map((h) => tessellateLoop(profileToLoop(h)));
  holePolys.forEach((hp, k) => {
    if (!polygonInside(hp, outerPoly)) out.push(['profile.holeOutside', `구멍 ${k + 1}이 바깥 경계 안에 있지 않거나 경계에 닿음`]);
    for (let j = 0; j < k; j++) {
      const other = holePolys[j]!;
      if (polygonsTouch(hp, other) || polygonInside(hp, other) || polygonInside(other, hp)) {
        out.push(['profile.holeOverlap', `구멍 ${j + 1}과 구멍 ${k + 1}이 닿거나 겹침`]);
      }
    }
  });
  return out;
}

function checkRing(ring: ProfileRing, what: string): ProfileProblem[] {
  const one = checkStructure(ring);
  if (one) return [[one[0], what === '프로파일' ? one[1] : `${what}: ${one[1]}`]];
  const out: ProfileProblem[] = [];
  const loop = profileToLoop(ring);
  if (!isSimpleLoop(loop)) out.push(['profile.selfIntersect', `${what}이 자기 교차하거나 점이 겹침`]);
  const area = loopArea(loop);
  if (Math.abs(area) <= LENGTH_EPS) out.push(['profile.area', `${what} 면적이 0`]);
  else if (area < 0) out.push(['profile.orientation', `${what}이 시계 방향 (반시계여야 함)`]);
  return out;
}

function checkStructure(profile: ProfileRing): ProfileProblem | null {
  const pts = profile.outer;
  if (!Array.isArray(pts) || pts.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) {
    return ['profile.coords', '프로파일 좌표가 유한한 숫자 쌍이 아님'];
  }
  const arcs = profile.arcs ?? [];
  if (!Array.isArray(arcs)) return ['profile.arcs', 'arcs가 배열이 아님'];
  const edges = new Set<number>();
  for (const a of arcs) {
    if (!Number.isInteger(a?.edge) || a.edge < 0 || a.edge >= pts.length) return ['profile.arcs', `없는 변의 호: ${String(a?.edge)}`];
    if (edges.has(a.edge)) return ['profile.arcs', `같은 변에 호가 둘: ${a.edge}`];
    edges.add(a.edge);
    if (!Array.isArray(a.mid) || a.mid.length !== 2 || !a.mid.every(Number.isFinite)) return ['profile.arcs', '호의 중간점이 숫자 쌍이 아님'];
    if (!bulgeThrough(pts[a.edge]!, pts[(a.edge + 1) % pts.length]!, a.mid)) {
      return ['profile.arcs', `변 ${a.edge}의 호 세 점이 한 직선 위에 있거나 겹침`];
    }
  }
  const splines = profile.splines ?? [];
  if (!Array.isArray(splines)) return ['profile.splines', 'splines가 배열이 아님'];
  for (const s of splines) {
    if (!Number.isInteger(s?.edge) || s.edge < 0 || s.edge >= pts.length) return ['profile.splines', `없는 변의 스플라인: ${String(s?.edge)}`];
    if (edges.has(s.edge)) return ['profile.splines', `같은 변에 호나 스플라인이 둘: ${s.edge}`];
    edges.add(s.edge);
    const own = s.points;
    if (!Array.isArray(own) || !own.length || own.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) return ['profile.splines', '스플라인의 점이 숫자 쌍의 목록이 아님'];
    if (own.length > MAX_SPLINE_POINTS) return ['profile.splines', `스플라인의 점이 ${MAX_SPLINE_POINTS}개를 넘음`];
    if (s.closed ? pts.length !== 1 || own.length < 2 : pts.length === 1 && own.length < 2) return ['profile.splines', '닫힌 스플라인은 꼭짓점 하나와 지나는 점 둘 이상이 있어야 함'];
    const all = [pts[s.edge]!, ...own, pts[(s.edge + 1) % pts.length]!];
    if (all.some((p, i) => i > 0 && Math.hypot(p[0] - all[i - 1]![0], p[1] - all[i - 1]![1]) < LENGTH_EPS)) return ['profile.splines', '스플라인의 이웃한 점이 겹침'];
  }
  const minPts = splines.length ? 1 : arcs.length ? 2 : 3;
  if (pts.length < minPts) return ['profile.points', `프로파일 점이 ${minPts}개 미만`];
  return null;
}

// ───────── 이동 · 대칭 (작업: 기본 편집 명령) ─────────

/** 평면 변환: 이동(d), 대칭(축 a→b), 회전(중심 c, 반시계 각도) */
export type PlaneTransform =
  | { readonly kind: 'move'; readonly d: Point2 }
  | { readonly kind: 'mirror'; readonly a: Point2; readonly b: Point2 }
  /** angle은 도 */
  | { readonly kind: 'rotate'; readonly c: Point2; readonly angle: number }
  /** 스케일: c는 제자리, k배. z = 제자리에 남는 높이 (입체에만) */
  | { readonly kind: 'scale'; readonly c: Point2; readonly k: number; readonly z?: number };

/** 각도(도)의 cos·sin. 90° 배수는 딱 떨어지게 */
function cosSin(deg: number): Point2 {
  const q = deg / 90;
  if (Number.isInteger(q)) return ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[((q % 4) + 4) % 4]!;
  return [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
}

/** 점 하나에 변환 적용 (반올림 없음) */
export function transformPoint(p: Point2 | LoopVertex, T: PlaneTransform): Point2 {
  if (T.kind === 'move') return [p[0] + T.d[0], p[1] + T.d[1]];
  if (T.kind === 'scale') return [T.c[0] + (p[0] - T.c[0]) * T.k, T.c[1] + (p[1] - T.c[1]) * T.k];
  if (T.kind === 'rotate') {
    const [c, s] = cosSin(T.angle);
    const [x, y] = [p[0] - T.c[0], p[1] - T.c[1]];
    return [T.c[0] + x * c - y * s, T.c[1] + x * s + y * c];
  }
  const ux = T.b[0] - T.a[0];
  const uy = T.b[1] - T.a[1];
  const L2 = ux * ux + uy * uy;
  const k = ((p[0] - T.a[0]) * ux + (p[1] - T.a[1]) * uy) / L2;
  const fx = T.a[0] + ux * k;
  const fy = T.a[1] + uy * k;
  return [2 * fx - p[0], 2 * fy - p[1]];
}

/** 루프·열린 선에 변환 적용. 대칭은 도는 방향이 뒤집히므로 벌지 부호도 뒤집는다 */
export function transformLoop(loop: Loop, T: PlaneTransform): LoopVertex[] {
  const flip = T.kind === 'mirror' ? -1 : 1;
  return loop.map((v) => {
    const s = splineOf(v);
    return s ? withSpline(transformPoint(v, T), { ...s, points: s.points.map((p) => transformPoint(p, T)) }) : withBulge(transformPoint(v, T), flip * bulgeOf(v));
  });
}

/** 저장 형식 프로파일에 변환 적용 → 입력 정리(반올림·반시계 맞춤·호 번호)까지. 호 중간점은 그대로 변환하면 호 위에 남는다 */
export function transformProfile(profile: Profile, T: PlaneTransform): Profile {
  const ring = (r: ProfileRing) => ({
    profile: r.outer.map((p) => transformPoint(p, T)),
    arcs: (r.arcs ?? []).map((a) => ({ edge: a.edge, mid: transformPoint(a.mid, T) })),
    splines: (r.splines ?? []).map((s) => ({ ...s, points: s.points.map((p) => transformPoint(p, T)) })),
  });
  const o = ring(profile);
  return normalizeProfile(o.profile, o.arcs, (profile.holes ?? []).map(ring), o.splines);
}
