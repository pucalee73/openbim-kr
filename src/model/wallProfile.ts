// 벽 프로파일 (결정사항 2026-12-29 (14)): 곧은 벽을 정면에서 본 모양. x = 위치선의 시작에서 잰 거리, y = 벽 아래면에서 잰 높이.
// 벽의 몸(접합까지 푼 층들)에서 프로파일 밖을 기둥 조각으로 파낸다. 위아래가 기울어도 조각은 조각이라 단면, 물량, IFC가 그대로 따라온다.
import { boxOf, level, type Prism, type SlopePlane } from '../geometry/prism';
import { profileHoleLoops, profileToLoop, tessellateLoop, transformProfile, type Loop } from './profile';
import type { Point2, Profile, WallLine, WallProfile, WallRecipe } from './types';

const TOL = 0.02;
const FAR = 1e6;
/** 접합한 모서리 바깥까지 나간 선을 이만큼은 받아 준다 (mm) */
export const PROFILE_OVERHANG = 1000;

const length = (l: WallLine) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);

/** 꼭짓점마다 옮긴다. 호의 가운데 점은 양 끝이 옮긴 만큼의 평균 */
function moved(p: Profile, by: (q: Point2) => Point2): Profile {
  const ring = (l: { readonly outer: readonly Point2[]; readonly arcs?: Profile['arcs'] }) => {
    const d = l.outer.map((q): Point2 => ((r) => [r[0] - q[0], r[1] - q[1]])(by(q)));
    return {
      outer: l.outer.map((q, i): Point2 => [q[0] + d[i]![0], q[1] + d[i]![1]]),
      ...(l.arcs ? { arcs: l.arcs.map((a) => ((s, e) => ({ edge: a.edge, mid: [a.mid[0] + (s[0] + e[0]) / 2, a.mid[1] + (s[1] + e[1]) / 2] as Point2 }))(d[a.edge]!, d[(a.edge + 1) % d.length]!)) } : {}),
    };
  };
  return { ...ring(p), ...(p.holes ? { holes: p.holes.map(ring) } : {}) };
}

/** 지금 벽 높이에 맞춘 프로파일: 벽 윗면이나 그 위에 있던 점은 높이를 따라 오르내린다 */
export function profileAt(p: WallProfile, height: number): Profile {
  const { height: was, ...own } = p;
  const d = height - was;
  return Math.abs(d) < 1e-9 ? own : moved(own, (q) => (q[1] >= was - TOL ? [q[0], q[1] + d] : q));
}

/** 벽의 선을 바꾼 레시피. 끝에 닿은 점은 끝을 따라가고, 나머지는 제자리에 남는다 */
export function withLine(r: WallRecipe, line: WallLine): WallRecipe {
  if (!r.profile) return { ...r, line };
  const [L0, L1] = [length(r.line), length(line)];
  if (Math.abs(L1 - L0) < TOL) return { ...r, line };
  const d: Point2 = [(r.line.b[0] - r.line.a[0]) / L0, (r.line.b[1] - r.line.a[1]) / L0];
  const same = ((line.b[0] - line.a[0]) * d[0] + (line.b[1] - line.a[1]) * d[1]) / L1 > 0.9999;
  const shift = same ? (line.a[0] - r.line.a[0]) * d[0] + (line.a[1] - r.line.a[1]) * d[1] : 0;
  const { height, ...own } = r.profile;
  return { ...r, line, profile: { ...moved(own, (q) => (q[0] >= L0 - TOL ? [q[0] + L1 - L0, q[1]] : q[0] <= TOL ? q : [q[0] - shift, q[1]])), height } };
}

/** 그냥 네모인가: 벽의 길이와 높이 그대로 */
export function isPlain(p: Profile, L: number, H: number): boolean {
  if (p.holes?.length || p.arcs?.length || p.outer.length !== 4) return false;
  const corners: Point2[] = [[0, 0], [L, 0], [L, H], [0, H]];
  return corners.every((c) => p.outer.some((q) => Math.abs(q[0] - c[0]) < TOL && Math.abs(q[1] - c[1]) < TOL));
}

export const profileTop = (p: Profile): number => Math.max(...tessellateLoop(profileToLoop(p)).map((v) => v[1]));

/** 직선 z = m·x + k */
interface Line {
  readonly m: number;
  readonly k: number;
}
interface Cut {
  readonly x0: number;
  readonly x1: number;
  readonly lo: Line;
  readonly hi: Line;
}
const flat = (k: number): Line => ({ m: 0, k });
const z = (l: Line, x: number) => l.m * x + l.k;

/** 프로파일 밖 (벽 좌표): x 구간마다 비울 자리 */
export function outside(p: Profile): Cut[] {
  const rings = [profileToLoop(p), ...profileHoleLoops(p)].map((l: Loop) => tessellateLoop(l).map((v): Point2 => [v[0], v[1]]));
  const edges = rings.flatMap((r) => r.map((a, i) => ((b) => (a[0] <= b[0] ? [a, b] : [b, a]))(r[(i + 1) % r.length]!) as [Point2, Point2])).filter(([a, b]) => b[0] - a[0] > TOL);
  const xs = [...new Set(rings.flat().map((q) => q[0]))].sort((a, b) => a - b).filter((x, i, l) => !i || x - l[i - 1]! > TOL);
  const top = Math.max(...rings.flat().map((q) => q[1]));
  const kept = (x0: number, x1: number): [Line, Line][] => {
    const mid = (x0 + x1) / 2;
    const lines = edges.filter(([a, b]) => a[0] < mid && b[0] > mid).map(([a, b]): Line => ((m) => ({ m: Math.abs(m) < 1e-9 ? 0 : m, k: a[1] - (Math.abs(m) < 1e-9 ? 0 : m) * a[0] }))((b[1] - a[1]) / (b[0] - a[0]))).sort((s, t) => z(s, mid) - z(t, mid));
    return Array.from({ length: Math.floor(lines.length / 2) }, (_, i) => [lines[2 * i]!, lines[2 * i + 1]!]);
  };
  const out: Cut[] = [];
  const add = (x0: number, x1: number, list: readonly (readonly [Line, Line])[]) => {
    const at = (l: Line, v: number) => Math.abs(z(l, Math.max(x0, xs[0]!)) - v) < TOL && Math.abs(z(l, Math.min(x1, xs.at(-1)!)) - v) < TOL;
    const gaps: [Line, Line][] = [];
    let from: Line | null = flat(-FAR);
    list.forEach(([lo, hi], i) => {
      // 벽 아래면에 닿은 바닥선 밑은 비우지 않는다 (슬라브까지 내려간 구조가 이어지게)
      if (!(i === 0 && at(lo, 0))) gaps.push([from!, lo]);
      from = hi;
    });
    if (!list.length || !at(from!, top)) gaps.push([from!, flat(FAR)]);
    for (const [lo, hi] of gaps) {
      const same = (s: Line, t: Line) => Math.abs(s.m - t.m) < 1e-9 && Math.abs(s.k - t.k) < 1e-6;
      const i = out.findIndex((c) => Math.abs(c.x1 - x0) < TOL && same(c.lo, lo) && same(c.hi, hi));
      if (i < 0) out.push({ x0, x1, lo, hi });
      else out[i] = { ...out[i]!, x1 };
    }
  };
  const [first, last] = [xs[0]!, xs.at(-1)!];
  // 끝에 닿은 변은 접합한 모서리까지 그대로 이어진다
  const still = (list: [Line, Line][], x: number) => list.map(([lo, hi]) => [flat(z(lo, x)), flat(z(hi, x))] as const);
  const limit = (x: number, near: number) => (Math.abs(x - near) < 1e-9 ? [] : kept(Math.min(x, near), Math.max(x, near)));
  add(-FAR, first, first > TOL ? [] : still(limit(first, xs[1] ?? first), first).filter(([lo, hi]) => hi.k - lo.k > TOL));
  for (let i = 1; i < xs.length; i++) add(xs[i - 1]!, xs[i]!, kept(xs[i - 1]!, xs[i]!));
  // 오른쪽 끝은 벽 길이를 알아야 하므로 부르는 쪽(wallCuts)에서 막는다
  add(last, FAR, still(limit(last, xs.at(-2) ?? last), last).filter(([lo, hi]) => hi.k - lo.k > TOL));
  return out;
}

/** 벽에서 비울 기둥 조각들 (절대 좌표). 자기 벽의 솔리드에만 쓴다 */
export function wallCuts(line: WallLine, p: Profile, base: number): Prism[] {
  const L = length(line);
  const [dx, dy] = [(line.b[0] - line.a[0]) / L, (line.b[1] - line.a[1]) / L];
  const at = (s: number, o: number): Point2 => [line.a[0] + dx * s - dy * o, line.a[1] + dy * s + dx * o];
  const T = 20_000;
  const reach = (x: number) => Math.max(-T, Math.min(L + T, x));
  const plane = (l: Line): SlopePlane => (l.m ? [l.m * dx, l.m * dy, base + l.k - l.m * (line.a[0] * dx + line.a[1] * dy)] : level(base + l.k));
  const list = outside(p);
  const right = Math.max(...profileToLoop(p).map((v) => v[0]));
  if (right < L - TOL) list.push({ x0: right, x1: FAR, lo: flat(-FAR), hi: flat(FAR) });
  return list.map((c) => ({ region: { outer: [at(reach(c.x0), -T), at(reach(c.x1), -T), at(reach(c.x1), T), at(reach(c.x0), T)], holes: [] }, lo: plane(c.lo), hi: plane(c.hi) })).filter((c) => ((b) => b[2] - b[0] > TOL || b[3] - b[1] > TOL)(boxOf(c.region)));
}

/** 좌우를 뒤집는다 (안팎 어느 쪽에서 보느냐) */
export const mirrored = (p: Profile, L: number): Profile => transformProfile(p, { kind: 'mirror', a: [L / 2, 0], b: [L / 2, 1] });
