// 뷰 하나의 도면: 겹친 선을 하나로, 이어진 짧은 선을 직선·원호로. 단위 mm, 모형 크기 그대로(1:1).
import type { HatchLine } from '../geometry/hatch';
import { outside, type Seg2 } from '../geometry/hiddenLine';
import type { Vec3 } from '../geometry/workPlane';
import { pathEdges, type FoundEdge } from '../underlay/meshEdges';

export interface DrawLayer {
  readonly name: string;
  /** 출력 선 굵기 (mm) */
  readonly weight: number;
  /** 긋는 모양. 기본은 실선 */
  readonly dash?: 'center';
}
export type DrawEntity =
  /** 점마다 벌지(다음 점까지의 호, 곧으면 0) */
  | { readonly t: 'poly'; readonly layer: string; readonly pts: readonly (readonly [number, number, number])[]; readonly closed: boolean }
  | { readonly t: 'circle'; readonly layer: string; readonly c: readonly [number, number]; readonly r: number }
  | { readonly t: 'fill'; readonly layer: string; readonly pts: readonly (readonly [number, number])[] }
  /** 닫힌 윤곽들(안에 든 것은 구멍)을 채우는 해치. lines가 비면 단색. 선의 치수는 이미 축척을 곱한 모형 mm */
  | { readonly t: 'hatch'; readonly layer: string; readonly loops: readonly (readonly (readonly [number, number])[])[]; readonly name: string; readonly lines: readonly HatchLine[]; readonly color: string }
  /** at = 글자 아랫줄. angle은 도 */
  | { readonly t: 'text'; readonly layer: string; readonly at: readonly [number, number]; readonly size: number; readonly angle: number; readonly align: 'left' | 'center'; readonly text: string; readonly width?: number };
export interface Drawing {
  readonly layers: readonly DrawLayer[];
  readonly entities: readonly DrawEntity[];
  /** 점선 간격의 배율 (LTSCALE) */
  readonly lineScale?: number;
}

/** 같은 자리로 보는 거리 (mm) */
const SAME = 0.1;
const CELL = 1000;

/** 선을 모은다. 먼저 넣은 것이 이긴다: 이미 있는 선과 겹친 부분은 버린다 */
export class LineSet {
  private readonly lines: { readonly layer: string; readonly s: Seg2 }[] = [];
  private readonly cells = new Map<string, number[]>();

  add(layer: string, s: Seg2): void {
    const [ax, ay, bx, by] = s;
    const L = Math.hypot(bx - ax, by - ay);
    if (L < SAME) return;
    const [ux, uy] = [(bx - ax) / L, (by - ay) / L];
    const near = new Set(this.keys(s, true).flatMap((k) => this.cells.get(k) ?? []));
    const hid: [number, number][] = [];
    for (const i of near) {
      const [cx, cy, dx, dy] = this.lines[i]!.s;
      const at = (x: number, y: number) => [(x - ax) * ux + (y - ay) * uy, (y - ay) * ux - (x - ax) * uy] as const;
      let [p, q] = [at(cx, cy), at(dx, dy)];
      if (p[0] > q[0]) [p, q] = [q, p];
      const [lo, hi] = [Math.max(0, p[0]), Math.min(L, q[0])];
      if (hi - lo < SAME) continue;
      const off = (t: number) => Math.abs(p[1] + ((q[1] - p[1]) * (t - p[0])) / (q[0] - p[0]));
      if (off(lo) < SAME && off(hi) < SAME) hid.push([lo / L, hi / L]);
    }
    for (const [a, b] of outside(hid)) {
      if ((b - a) * L < SAME) continue;
      const mine: Seg2 = [ax + (bx - ax) * a, ay + (by - ay) * a, ax + (bx - ax) * b, ay + (by - ay) * b];
      const i = this.lines.push({ layer, s: mine }) - 1;
      for (const k of this.keys(mine, false)) {
        const l = this.cells.get(k);
        if (l) l.push(i);
        else this.cells.set(k, [i]);
      }
    }
  }

  /** 선이 지나는 칸들. wide = 칸의 경계에 걸친 이웃까지 */
  private keys([ax, ay, bx, by]: Seg2, wide: boolean): string[] {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 4)) + 1;
    const out = new Set<string>();
    for (let i = 0; i <= n; i++) {
      const [x, y] = [ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n];
      const r = wide ? CELL / 4 : 0;
      for (const p of wide ? [-r, r] : [0]) for (const q of wide ? [-r, r] : [0]) out.add(`${Math.floor((x + p) / CELL)},${Math.floor((y + q) / CELL)}`);
    }
    return [...out];
  }

  get bounds(): Seg2 | null {
    if (!this.lines.length) return null;
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { s } of this.lines) {
      b[0] = Math.min(b[0], s[0], s[2]);
      b[1] = Math.min(b[1], s[1], s[3]);
      b[2] = Math.max(b[2], s[0], s[2]);
      b[3] = Math.max(b[3], s[1], s[3]);
    }
    return b;
  }

  /** 도면층마다 끝이 만나는 선을 이어 폴리선·원으로 */
  entities(): DrawEntity[] {
    const by = new Map<string, Seg2[]>();
    for (const { layer, s } of this.lines) {
      const l = by.get(layer);
      if (l) l.push(s);
      else by.set(layer, [s]);
    }
    return [...by].flatMap(([layer, segs]) => chains(segs).flatMap((path) => toEntities(path, layer)));
  }
}

/** 선분들을 닫힌 윤곽들로. 안팎은 짝홀로 가리므로, 갈림길에서는 아무 쪽으로나 가도 채우는 자리가 같다. 두 번 지나는 선(맞닿은 조각)은 뺀다 */
export function closedLoops(segs: readonly Seg2[]): (readonly [number, number])[][] {
  const { P, edges: all } = graph(segs);
  const once = new Map<string, readonly [number, number]>();
  for (const e of all) {
    const k = `${Math.min(...e)},${Math.max(...e)}`;
    if (!once.delete(k)) once.set(k, e);
  }
  const next = new Map<number, Set<number>>();
  for (const [a, b] of once.values()) for (const [x, y] of [[a, b], [b, a]] as const) (next.get(x) ?? next.set(x, new Set()).get(x)!).add(y);
  const out: (readonly [number, number])[][] = [];
  for (const from of next.keys()) {
    while (next.get(from)!.size) {
      const path = [from];
      for (let at = from; ; ) {
        const to = next.get(at)!.values().next().value as number | undefined;
        if (to === undefined) {
          path.length = 0; // 닫히지 않는다
          break;
        }
        next.get(at)!.delete(to);
        next.get(to)!.delete(at);
        at = to;
        if (at === from) break;
        path.push(at);
      }
      const q = path.map((n) => P[n]!);
      // 곧게 이어진 점은 뺀다
      const keep = q.filter((m, i) => {
        const [l, r] = [q[(i + q.length - 1) % q.length]!, q[(i + 1) % q.length]!];
        return Math.abs((m[0] - l[0]) * (r[1] - m[1]) - (m[1] - l[1]) * (r[0] - m[0])) > 1e-3 * Math.hypot(r[0] - l[0], r[1] - l[1]);
      });
      if (keep.length > 2) out.push(keep.map(([x, y]) => [x, y] as const));
    }
  }
  return out;
}

/** 끝점이 같은 자리면 하나로 본 점들과 그 사이의 변들 */
function graph(segs: readonly Seg2[]): { P: Vec3[]; edges: (readonly [number, number])[] } {
  const P: Vec3[] = [];
  const cells = new Map<string, number[]>();
  const nodeOf = (x: number, y: number): number => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const n of cells.get(`${a},${b}`) ?? []) if (Math.hypot(P[n]![0] - x, P[n]![1] - y) < SAME) return n;
    const n = P.push([x, y, 0]) - 1;
    const k = `${i},${j}`;
    cells.set(k, [...(cells.get(k) ?? []), n]);
    return n;
  };
  return { P, edges: segs.map(([ax, ay, bx, by]) => [nodeOf(ax, ay), nodeOf(bx, by)] as const).filter(([a, b]) => a !== b) };
}

/** 갈림길 사이의 이어진 점들 */
function chains(segs: readonly Seg2[]): Vec3[][] {
  const { P, edges } = graph(segs);
  const next = new Map<number, number[]>();
  edges.forEach(([a, b], i) => {
    for (const n of [a, b]) {
      const l = next.get(n);
      if (l) l.push(i);
      else next.set(n, [i]);
    }
  });
  const used = new Uint8Array(edges.length);
  const walk = (from: number, e: number): Vec3[] => {
    const path = [P[from]!];
    let at = from;
    for (;;) {
      used[e] = 1;
      at = edges[e]![0] === at ? edges[e]![1] : edges[e]![0];
      path.push(P[at]!);
      const more = next.get(at)!;
      if (more.length !== 2) return path;
      const f = more[0] === e ? more[1]! : more[0]!;
      if (used[f]) return path;
      e = f;
    }
  };
  const out: Vec3[][] = [];
  for (const [n, es] of next) if (es.length !== 2) for (const e of es) if (!used[e]) out.push(walk(n, e));
  edges.forEach(([a], e) => used[e] || out.push(walk(a, e)));
  return out;
}

function toEntities(path: readonly Vec3[], layer: string): DrawEntity[] {
  const found: FoundEdge[] = [];
  pathEdges(path, SAME, { n: 0 }, found);
  const arcs = found.map(({ pts: e }) => (e.length === 3 ? circleOf(e[0]!, e[1]!, e[2]!) : null));
  if (found.length === 2 && path.length > 8 && Math.hypot(path[0]![0] - path.at(-1)![0], path[0]![1] - path.at(-1)![1]) < SAME) {
    const [o, w] = arcs;
    if (o && w && Math.hypot(o.c[0] - w.c[0], o.c[1] - w.c[1]) < 2 * SAME && Math.abs(o.r - w.r) < 2 * SAME) return [{ t: 'circle', layer, ...o }];
  }
  const pts: [number, number, number][] = [];
  for (const { pts: e } of found) pts.push([e[0]![0], e[0]![1], e.length === 3 ? bulge(e[0]!, e[1]!, e[2]!) : 0]);
  const [first, last] = [found[0]?.pts[0], found.at(-1)?.pts.at(-1)];
  if (!first || !last) return [];
  const closed = found.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) < SAME;
  if (!closed) pts.push([last[0], last[1], 0]);
  return [{ t: 'poly', layer, pts, closed }];
}

/** 시작·중간·끝 → 벌지 (반시계가 +) */
function bulge(a: Vec3, m: Vec3, b: Vec3): number {
  // 원주각: 중간점에서 본 두 끝의 각 = π − 중심각/2
  const [px, py, qx, qy] = [a[0] - m[0], a[1] - m[1], b[0] - m[0], b[1] - m[1]];
  const angle = Math.atan2(Math.abs(px * qy - py * qx), px * qx + py * qy);
  const ccw = (m[0] - a[0]) * (b[1] - a[1]) - (m[1] - a[1]) * (b[0] - a[0]) > 0;
  return (ccw ? 1 : -1) * Math.tan((Math.PI - angle) / 2);
}

function circleOf(a: Vec3, b: Vec3, c: Vec3): { c: readonly [number, number]; r: number } | null {
  const [bx, by, cx, cy] = [b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]];
  const d = 2 * (bx * cy - by * cx);
  if (Math.abs(d) < 1e-6) return null;
  const [B, C] = [bx * bx + by * by, cx * cx + cy * cy];
  const [x, y] = [(cy * B - by * C) / d, (bx * C - cx * B) / d];
  return { c: [a[0] + x, a[1] + y], r: Math.hypot(x, y) };
}
