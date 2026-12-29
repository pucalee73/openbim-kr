// 3D 스윕 경로 (난간·경사로 두겁처럼 높이가 바뀌는 경로) — 결정사항 2026-12-22 (4).
// 단면은 늘 똑바로 선다: 가로 = 진행 방향의 오른쪽(수평), 세로 = 경로에 수직이면서 위쪽.
// 한 꺾임에서 두 구간의 "똑바로 선" 단면이 마이터로 저절로 이어지면(경사 → 참, 참에서 평면으로 꺾기 …) 한 번에 민다.
// 이어지지 않으면(경사진 채로 방향이 바뀜) 거기서 끊어, 두 구간을 각각 마이터 면에서 잘라 맞댄다 — 난간이 옆으로 눕지 않게.
import type { Path3D } from '../model/types';
import { cross3, dot3, rotateDir, type Frame, type Vec3 } from './workPlane';

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const Z: Vec3 = [0, 0, 1];
const VERTICAL = 1 - 1e-9;
const TANGENT = Math.cos((0.05 * Math.PI) / 180);
const SAME_FRAME = Math.cos((0.1 * Math.PI) / 180);

/** 경로의 한 변과 양 끝의 단면 방향 */
export interface PathEdge {
  readonly a: Vec3;
  readonly b: Vec3;
  /** 원호면 가운데 점 */
  readonly m?: Vec3;
  /** 시작·끝 진행 방향 */
  readonly t0: Vec3;
  readonly t1: Vec3;
}

export interface Dir {
  readonly u: Vec3;
  readonly v: Vec3;
}
const turnDir = (d: Dir, axis: Vec3, ang: number): Dir => ({ u: rotateDir(d.u, axis, ang), v: rotateDir(d.v, axis, ang) });

/** 원호의 중심·법선·중심각 (시작 → 끝으로 법선 둘레 반시계) */
export function arc3(a: Vec3, m: Vec3, b: Vec3): { c: Vec3; n: Vec3; ang: number } {
  const p = sub(m, a);
  const q = sub(b, a);
  const x = cross3(p, q);
  const x2 = dot3(x, x);
  const k = add(cross3(x, p).map((v) => v * dot3(q, q)) as unknown as Vec3, cross3(q, x).map((v) => v * dot3(p, p)) as unknown as Vec3);
  const c = add(a, k, 1 / (2 * x2));
  const n = unit(x);
  const r0 = sub(a, c);
  const r1 = sub(b, c);
  let ang = Math.atan2(dot3(cross3(r0, r1), n), dot3(r0, r1));
  if (ang <= 0) ang += 2 * Math.PI;
  return { c, n, ang };
}

export function pathEdges(path: Path3D): PathEdge[] {
  const p = path.points;
  const mids = new Map((path.arcs ?? []).map((x) => [x.edge, x.mid] as const));
  const n = path.closed ? p.length : p.length - 1;
  return Array.from({ length: n }, (_, i) => {
    const a = p[i]!;
    const b = p[(i + 1) % p.length]!;
    const m = mids.get(i);
    if (!m) {
      const t = unit(sub(b, a));
      return { a, b, t0: t, t1: t };
    }
    const c = arc3(a, m, b);
    return { a, b, m, t0: unit(cross3(c.n, sub(a, c.c))), t1: unit(cross3(c.n, sub(b, c.c))) };
  });
}

const upright = (t: Vec3): Dir => {
  const u = unit(cross3(t, Z));
  return { u, v: cross3(u, t) };
};
/** 진행 방향 t0 → t1로 가장 짧게 돌릴 때의 단면 방향 (마이터로 이어지는 단면) */
function carry(d: Dir, t0: Vec3, t1: Vec3): Dir {
  const x = cross3(t0, t1);
  const s = len(x);
  return s < 1e-9 ? d : turnDir(d, unit(x), Math.atan2(s, dot3(t0, t1)));
}
const along = (e: PathEdge, d: Dir, back = false): Dir => {
  if (!e.m) return d;
  const { n, ang } = arc3(e.a, e.m, e.b);
  return turnDir(d, n, back ? -ang : ang);
};

/** 변마다 [시작, 끝]의 단면 방향. 곧장 위·아래로 가는 변은 "오른쪽"이 없어서 앞(없으면 뒤) 변에서 이어받는다 */
export function edgeDirs(edges: readonly PathEdge[], closed: boolean): [Dir, Dir][] {
  const n = edges.length;
  const out: ([Dir, Dir] | undefined)[] = edges.map((e) => {
    if (Math.abs(e.t0[2]) > VERTICAL) return undefined;
    const d = upright(e.t0);
    return [d, along(e, d)];
  });
  const first = out.findIndex(Boolean);
  if (first < 0) {
    const t = edges[0]!.t0;
    const d: Dir = { u: [1, 0, 0], v: cross3([1, 0, 0], t) };
    return edges.map(() => [d, d]);
  }
  for (let k = 1; k < n; k++) {
    const i = (first + k) % n;
    if (out[i] || (!closed && i < first)) continue;
    const prev = (i - 1 + n) % n;
    const d = carry(out[prev]![1], edges[prev]!.t1, edges[i]!.t0);
    out[i] = [d, along(edges[i]!, d)];
  }
  if (!closed)
    for (let i = first - 1; i >= 0; i--) {
      const d = carry(out[i + 1]![0], edges[i + 1]!.t0, edges[i]!.t1);
      out[i] = [along(edges[i]!, d, true), d];
    }
  return out as [Dir, Dir][];
}

/** 끊은 자리의 마이터 면: 점 p를 지나고 법선 n(진행 방향 쪽) */
export interface MiterCut {
  readonly p: Vec3;
  readonly n: Vec3;
  /** 이 구간의 끝에서 바깥으로 나가는 방향과 마이터 면의 기울기 tan */
  readonly out: Vec3;
  readonly tan: number;
}

/** 한 번에 미는 구간 */
export interface SweepRun {
  readonly edges: readonly PathEdge[];
  readonly section: Frame;
  readonly closed: boolean;
  readonly startCut?: MiterCut;
  readonly endCut?: MiterCut;
}

const frame = (o: Vec3, d: Dir, t: Vec3): Frame => ({ o, u: d.u, v: d.v, w: [-t[0], -t[1], -t[2]] });

/** 단면을 그리는 면: 경로 시작점 */
export function path3dStartFrame(path: Path3D): Frame {
  const e = pathEdges(path);
  return frame(e[0]!.a, edgeDirs(e, !!path.closed)[0]![0], e[0]!.t0);
}

export function sweepRuns(path: Path3D): SweepRun[] {
  const edges = pathEdges(path);
  const n = edges.length;
  const dirs = edgeDirs(edges, !!path.closed);
  /** 변 i의 끝에서 끊어야 하는가 */
  const breaks = edges.map((e, i) => {
    if (!path.closed && i === n - 1) return false;
    const j = (i + 1) % n;
    // 원호가 꺾여 만나는 곳은 커널의 마이터가 정확하지 않아 끊어서 잘라 맞댄다
    if ((e.m || edges[j]!.m) && dot3(e.t1, edges[j]!.t0) < TANGENT) return true;
    return dot3(carry(dirs[i]![1], e.t1, edges[j]!.t0).u, dirs[j]![0].u) < SAME_FRAME;
  });
  if (path.closed && !breaks.some(Boolean)) {
    // 닫힌 경로: 첫 꼭짓점이 꺾여 있어도 마이터가 되게 첫 변의 가운데에서 시작
    const [e0, d0] = [edges[0]!, dirs[0]!];
    const mid = splitEdge(e0);
    const d = e0.m ? turnDir(d0[0], arc3(e0.a, e0.m, e0.b).n, arc3(e0.a, e0.m, e0.b).ang / 2) : d0[0];
    return [{ edges: [mid[1], ...edges.slice(1), mid[0]], section: frame(mid[1].a, d, mid[1].t0), closed: true }];
  }
  const cut = (i: number, end: boolean): MiterCut => {
    const [t, t2] = [edges[i]!.t1, edges[(i + 1) % n]!.t0];
    const nn = unit(add(t, t2));
    const c = dot3(nn, t);
    return { p: edges[i]!.b, n: nn, out: end ? t : [-t2[0], -t2[1], -t2[2]], tan: Math.sqrt(Math.max(0, 1 - c * c)) / c };
  };
  const startAt = path.closed ? (breaks.indexOf(true) + 1) % n : 0;
  const runs: SweepRun[] = [];
  let cur: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = (startAt + k) % n;
    cur.push(i);
    if (!breaks[i] && k < n - 1) continue;
    const first = cur[0]!;
    const prev = (first - 1 + n) % n;
    runs.push({
      edges: cur.map((x) => edges[x]!),
      section: frame(edges[first]!.a, dirs[first]![0], edges[first]!.t0),
      closed: false,
      ...(breaks[prev] ? { startCut: cut(prev, false) } : {}),
      ...(breaks[i] ? { endCut: cut(i, true) } : {}),
    });
    cur = [];
  }
  return runs;
}

/** 변을 반으로 */
function splitEdge(e: PathEdge): [PathEdge, PathEdge] {
  if (!e.m) {
    const m: Vec3 = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2, (e.a[2] + e.b[2]) / 2];
    return [{ ...e, b: m }, { ...e, a: m }];
  }
  const { c, n, ang } = arc3(e.a, e.m, e.b);
  const at = (k: number) => add(c, rotateDir(sub(e.a, c), n, ang * k));
  const m = at(0.5);
  const t = rotateDir(e.t0, n, ang / 2);
  return [{ a: e.a, m: at(0.25), b: m, t0: e.t0, t1: t }, { a: m, m: at(0.75), b: e.b, t0: t, t1: e.t1 }];
}

/** 경로 길이 (mm) */
export const pathLength = (path: Path3D): number =>
  pathEdges(path).reduce((s, e) => {
    if (!e.m) return s + len(sub(e.b, e.a));
    const { c, ang } = arc3(e.a, e.m, e.b);
    return s + len(sub(e.a, c)) * ang;
  }, 0);

/** 표시용 점열 (원호는 6°마다) */
export function path3dPolyline(path: Path3D): Vec3[] {
  const edges = pathEdges(path);
  const out: Vec3[] = [path.points[0]!];
  for (const e of edges) {
    if (e.m) {
      const { c, n, ang } = arc3(e.a, e.m, e.b);
      const k = Math.max(2, Math.ceil(ang / (Math.PI / 30)));
      for (let i = 1; i < k; i++) out.push(add(c, rotateDir(sub(e.a, c), n, (ang * i) / k)));
    }
    out.push(e.b);
  }
  return out;
}
