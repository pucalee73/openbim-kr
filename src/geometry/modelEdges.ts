// 모델의 실제 모서리(직선·원호)를 골라 스케치 선·스윕 경로로 쓰기 위한 계산 (결정사항 2026-12-22 (3)).
import { arcPoints, bulgeThrough, loopArea, reverseLoop, withBulge, type Loop } from '../model/profile';
import type { Path3D, Point2, Point3, WorkPlane } from '../model/types';
import { roundInput } from '../model/units';
import { joinOpens } from './sketch2d';
import { cross3, dot3, planeFrame, toLocal, type Frame, type Vec3 } from './workPlane';

/** 모서리 하나: 점 둘 = 직선, 셋 = 원호(시작·중간·끝). 절대 좌표 */
export interface ModelEdge {
  /** 이 모서리가 속한 요소 (이어진 모서리는 같은 요소 안에서만 찾음) */
  readonly owner: string;
  readonly pts: readonly Vec3[];
}

/** 같은 점·같은 평면으로 볼 오차 (mm). 입력 정밀도 0.01보다 조금 크게 */
const TOL = 0.02;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const same = (a: Vec3, b: Vec3) => Math.abs(a[0] - b[0]) < TOL && Math.abs(a[1] - b[1]) < TOL && Math.abs(a[2] - b[2]) < TOL;
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const start = (e: ModelEdge) => e.pts[0]!;
const end = (e: ModelEdge) => e.pts.at(-1)!;

/** 곡선 위의 점 다섯(고르게) → 직선이면 두 점, 원호면 세 점, 둘 다 아니면 null */
export function classifyCurve(p: readonly Vec3[]): Vec3[] | null {
  const a = p[0]!;
  const m = p[2]!;
  const b = p[4]!;
  const ab = sub(b, a);
  const L = Math.hypot(...ab);
  if (L < TOL) return null;
  const off = (q: Vec3) => Math.hypot(...cross3(sub(q, a), ab)) / L;
  if (p.every((q) => off(q) < TOL)) return [a, b];
  // 세 점을 지나는 원 위에 나머지도 있는가
  const f = arcFrame([a, m, b]);
  const [la, lm, lb] = [a, m, b].map((q) => toLocal(f, q)) as [Point2, Point2, Point2];
  const c = circleOf(la, lm, lb);
  const ok = p.every((q) => Math.abs(dot3(sub(q, a), f.w)) < TOL && Math.abs(Math.hypot(toLocal(f, q)[0] - c.x, toLocal(f, q)[1] - c.y) - c.r) < TOL);
  return ok ? [a, m, b] : null;
}

export function circleOf(a: Point2, m: Point2, b: Point2): { x: number; y: number; r: number } {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  const [A, M, B] = [a, m, b].map((p) => p[0] ** 2 + p[1] ** 2) as [number, number, number];
  const x = (A * (m[1] - b[1]) + M * (b[1] - a[1]) + B * (a[1] - m[1])) / d;
  const y = (A * (b[0] - m[0]) + M * (a[0] - b[0]) + B * (m[0] - a[0])) / d;
  return { x, y, r: Math.hypot(a[0] - x, a[1] - y) };
}

/** 원호가 놓인 평면 */
export function arcFrame(p: readonly Vec3[]): Frame {
  const u = unit(sub(p[2]!, p[0]!));
  const w = unit(cross3(sub(p[1]!, p[0]!), u));
  return { o: p[0]!, u, v: cross3(w, u), w };
}

/** 화면 표시·고르기용 점열 */
export function edgePolyline(e: ModelEdge): Vec3[] {
  if (e.pts.length === 2) return [...e.pts];
  const f = arcFrame(e.pts);
  const [a, m, b] = e.pts.map((q) => toLocal(f, q)) as [Point2, Point2, Point2];
  const mid = arcPoints(a, b, bulgeThrough(a, b, m)).map(
    ([x, y]): Vec3 => [f.o[0] + f.u[0] * x + f.v[0] * y, f.o[1] + f.u[1] * x + f.v[1] * y, f.o[2] + f.u[2] * x + f.v[2] * y],
  );
  return [start(e), ...mid, end(e)];
}

/** 모서리들이 모두 놓인 작업면(수평 또는 수직). 없으면 null. z는 baseZ에서 잰다 */
export function commonPlane(edges: readonly ModelEdge[], baseZ: number): WorkPlane | null {
  const pts = edges.flatMap((e) => e.pts);
  const p0 = pts[0];
  if (!p0) return null;
  if (pts.every((p) => Math.abs(p[2] - p0[2]) < TOL)) return { z: roundInput(p0[2] - baseZ) };
  // 수직면: 평면에서 가장 먼 점과 잇는 선 위에 모두 있어야 한다
  const far = (from: Vec3) => pts.reduce((m, p) => (Math.hypot(p[0] - from[0], p[1] - from[1]) > Math.hypot(m[0] - from[0], m[1] - from[1]) ? p : m), from);
  let a = far(p0);
  let b = far(a);
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < TOL) b = [a[0] + 1000, a[1], a[2]]; // 곧은 수직 모서리 하나: X 방향 면으로
  else if (pts.some((p) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L > TOL)) return null;
  // 왼쪽 → 오른쪽(+X, 같으면 +Y)으로
  if (b[0] < a[0] - TOL || (Math.abs(b[0] - a[0]) <= TOL && b[1] < a[1])) [a, b] = [b, a];
  return { line: [[roundInput(a[0]), roundInput(a[1])], [roundInput(b[0]), roundInput(b[1])]] };
}

/** 모서리를 면에 놓은 선분 [시작(벌지), 끝]. 면에 나란하지 않은 원호, 점으로 보이는 직선은 null */
export function edgeOnPlane(e: ModelEdge, f: Frame): Loop | null {
  const l = e.pts.map((p): Point2 => toLocal(f, p));
  const rp = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
  const a = rp(l[0]!);
  const b = rp(l.at(-1)!);
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < TOL) return null;
  if (l.length === 2) return [a, b];
  if (Math.abs(Math.abs(dot3(arcFrame(e.pts).w, f.w)) - 1) > 1e-6) return null;
  return [withBulge(a, bulgeThrough(a, b, l[1]!)), b];
}

/** 고른 모서리들을 작업면의 이어진 선으로. 닫힌 선은 반시계(스윕 단면의 오른쪽 = 바깥) */
export function edgesToCurves(edges: readonly ModelEdge[], plane: WorkPlane, baseZ: number): { loops: Loop[]; opens: Loop[] } {
  const f0 = planeFrame(plane);
  const f: Frame = { ...f0, o: [f0.o[0], f0.o[1], f0.o[2] + baseZ] };
  const j = joinOpens([], edges.map((e) => edgeOnPlane(e, f)).filter((s): s is Loop => !!s));
  return { loops: j.loops.map((l) => (loopArea(l) < 0 ? reverseLoop(l) : l)), opens: j.opens };
}

/**
 * 이어진 모서리 전체 (Tab): 같은 요소에서, 고른 모서리와 같은 높이(수평 모서리) 또는 곧게 이어지는 모서리를
 * 갈림길이 나올 때까지 따라간다.
 */
export function edgeChain(e: ModelEdge, all: readonly ModelEdge[]): ModelEdge[] {
  const flat = (x: ModelEdge) => x.pts.every((p) => Math.abs(p[2] - start(e)[2]) < TOL);
  if (!flat(e)) return [e];
  const pool = all.filter((x) => x.owner === e.owner && x !== e && flat(x));
  const out = [e];
  for (const from of [end(e), start(e)]) {
    let at = from;
    for (;;) {
      const next = pool.filter((x) => !out.includes(x) && (same(start(x), at) || same(end(x), at)));
      if (next.length !== 1) break;
      const n = next[0]!;
      out.push(n);
      at = same(start(n), at) ? end(n) : start(n);
    }
  }
  return out;
}

/** 고른 모서리들을 이어 3D 경로로 (z는 baseZ에서). 갈라지거나 떨어져 하나로 이어지지 않으면 null */
export function edgesToPath3d(edges: readonly ModelEdge[], baseZ: number): Path3D | null {
  const left = [...edges];
  let chain: { pts: readonly Vec3[] }[] = [left.shift()!];
  const flip = (e: { pts: readonly Vec3[] }) => ({ pts: [...e.pts].reverse() });
  const head = () => chain[0]!.pts[0]!;
  const tail = () => chain.at(-1)!.pts.at(-1)!;
  while (left.length) {
    const i = left.findIndex((e) => [start(e), end(e)].some((p) => same(p, tail()) || same(p, head())));
    if (i < 0) return null;
    const e = left.splice(i, 1)[0]!;
    if (same(start(e), tail())) chain.push(e);
    else if (same(end(e), tail())) chain.push(flip(e));
    else if (same(end(e), head())) chain.unshift(e);
    else chain.unshift(flip(e));
  }
  const closed = chain.length > 1 && same(head(), tail());
  // 닫힌 경로는 위에서 볼 때 반시계 (단면의 오른쪽 = 바깥)
  if (closed && chain.reduce((s, e) => s + e.pts[0]![0] * e.pts.at(-1)![1] - e.pts.at(-1)![0] * e.pts[0]![1], 0) < 0) chain = chain.reverse().map(flip);
  const local = (p: Vec3): Point3 => [p[0], p[1], p[2] - baseZ];
  const rp = (p: Vec3): Point3 => local(p).map((v) => roundInput(v)) as unknown as Point3;
  const points = [...chain.map((e) => rp(e.pts[0]!)), ...(closed ? [] : [rp(tail())])];
  const arcs = chain.flatMap((e, edge) => (e.pts.length === 3 ? [{ edge, mid: local(e.pts[1]!) }] : []));
  // 갈림길: 같은 점을 두 번 지남
  if (points.some((p, i) => points.some((q, j) => j > i && same(p, q)))) return null;
  return { points, ...(arcs.length ? { arcs } : {}), ...(closed ? { closed: true as const } : {}) };
}
