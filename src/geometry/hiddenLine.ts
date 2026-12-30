// 가려진 선 지우기: 모서리를 보는 면에 눕히고, 앞의 면에 가린 부분을 잘라 낸다 (도면 내보내기, 결정사항 2026-12-30 (2)).
// 화면은 그래픽 칩이 점마다 앞뒤를 가리지만, 도면 파일에는 가려지고 남은 선분이 있어야 한다.
import { cutSegments } from './viewPlane';

export type V3 = readonly [number, number, number];
/** 보는 방향: 오른쪽, 위, 보는 사람 쪽 (서로 직각인 단위 벡터) */
export interface ViewAxes {
  readonly u: V3;
  readonly v: V3;
  readonly back: V3;
}
/** 안쪽(n·p + c ≥ 0)을 남기는 평면 */
export interface CutPlane {
  readonly n: V3;
  readonly c: number;
}
/** 가리는 것 하나: 닫힌 솔리드의 삼각형 구간 */
export interface Blocker {
  readonly pos: ArrayLike<number>;
  readonly index: ArrayLike<number> | null;
  readonly start: number;
  readonly count: number;
  readonly z: number;
}
/** 눕힌 선분 [x0, y0, x1, y1] */
export type Seg2 = readonly [number, number, number, number];
type P3 = [number, number, number];

/** 이만큼(mm) 넘게 앞에 있어야 가린 것으로 본다. 면 위에 놓인 모서리는 남는다 */
const DEPTH = 0.5;
/** 면의 가장자리를 이만큼 넓게 본다: 이웃한 삼각형 사이로 선이 새지 않게 */
const GROW = 0.05;
/** 눕혔을 때 이보다 짧은 선은 점으로 보고 버린다 */
const POINT = 0.1;

const dot = (a: V3, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;

/** 다각형을 평면들의 안쪽만 남긴다 */
function clipPoly(poly: P3[], planes: readonly CutPlane[]): P3[] {
  for (const { n, c } of planes) {
    const d = poly.map((p) => dot(n, p[0], p[1], p[2]) + c);
    if (d.every((x) => x >= 0)) continue;
    const out: P3[] = [];
    poly.forEach((p, i) => {
      const j = (i + 1) % poly.length;
      const [q, a, b] = [poly[j]!, d[i]!, d[j]!];
      if (a >= 0) out.push(p);
      if (a >= 0 !== b >= 0) {
        const t = a / (a - b);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
      }
    });
    if (out.length < 3) return [];
    poly = out;
  }
  return poly;
}

/** 눕힌 삼각형: 안쪽을 보는 세 변 (a·x + b·y + c ≥ 0)과 깊이의 식 */
interface Tri {
  readonly e: readonly number[];
  readonly dx: number;
  readonly dy: number;
  readonly d0: number;
  readonly slack: number;
}

/** 잘린 면 하나: 그 윤곽 안쪽의 뒤는 보이지 않는다 */
interface Cap {
  readonly segs: readonly number[];
  readonly box: readonly [number, number, number, number];
}

export class HiddenLine {
  private readonly tris: Tri[] = [];
  private readonly boxes: number[] = [];
  private readonly caps: Cap[] = [];
  private grid: Map<number, number[]> | null = null;
  private cell = 1;
  private seen = new Int32Array(0);
  private stamp = 0;

  /**
   * @param planes 뷰가 자르는 평면들
   * @param cut 그 가운데 보는 사람 쪽의 절단면. 없으면 자르지 않는 뷰
   */
  constructor(private readonly axes: ViewAxes, private readonly planes: readonly CutPlane[], private readonly cut: CutPlane | null) {}

  add(b: Blocker): void {
    const { u, v, back } = this.axes;
    for (let i = b.start; i + 2 < b.start + b.count; i += 3) {
      const at = (k: number): P3 => {
        const j = (b.index ? b.index[i + k]! : i + k) * 3;
        return [b.pos[j]!, b.pos[j + 1]!, b.pos[j + 2]! + b.z];
      };
      const poly = clipPoly([at(0), at(1), at(2)], this.planes);
      if (!poly.length) continue;
      const q = poly.map((p): P3 => [dot(u, ...p), dot(v, ...p), dot(back, ...p)]);
      for (let k = 1; k + 1 < q.length; k++) this.addTri(q[0]!, q[k]!, q[k + 1]!);
    }
    if (!this.cut) return;
    const s = cutSegments(b.pos, b.index, [0, 0, b.z], this.cut.n, this.cut.c, b.start, b.count);
    if (!s.length) return;
    const segs: number[] = [];
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < s.length; i += 3) {
      const [x, y] = [dot(u, s[i]!, s[i + 1]!, s[i + 2]!), dot(v, s[i]!, s[i + 1]!, s[i + 2]!)];
      segs.push(x, y);
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    this.caps.push({ segs, box });
  }

  private addTri(a: P3, b: P3, c: P3): void {
    let area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (area < 0) {
      [b, c] = [c, b];
      area = -area;
    }
    const long = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1]), Math.hypot(a[0] - c[0], a[1] - c[1]));
    if (!(area > 1e-3 * long)) return; // 옆에서 본 면은 아무것도 가리지 않는다
    const e: number[] = [];
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const [nx, ny] = [-(q[1] - p[1]) / L, (q[0] - p[0]) / L];
      e.push(nx, ny, GROW - nx * p[0] - ny * p[1]);
    }
    const dx = ((b[2] - a[2]) * (c[1] - a[1]) - (c[2] - a[2]) * (b[1] - a[1])) / area;
    const dy = ((c[2] - a[2]) * (b[0] - a[0]) - (b[2] - a[2]) * (c[0] - a[0])) / area;
    this.tris.push({ e, dx, dy, d0: a[2] - dx * a[0] - dy * a[1], slack: DEPTH + 2 * GROW * Math.hypot(dx, dy) });
    this.boxes.push(Math.min(a[0], b[0], c[0]) - GROW, Math.min(a[1], b[1], c[1]) - GROW, Math.max(a[0], b[0], c[0]) + GROW, Math.max(a[1], b[1], c[1]) + GROW);
    this.grid = null;
  }

  private build(): Map<number, number[]> {
    const n = this.tris.length;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, this.boxes[i * 4]!);
      y0 = Math.min(y0, this.boxes[i * 4 + 1]!);
      x1 = Math.max(x1, this.boxes[i * 4 + 2]!);
      y1 = Math.max(y1, this.boxes[i * 4 + 3]!);
    }
    this.cell = n ? Math.max(100, Math.max(x1 - x0, y1 - y0) / 128) : 1;
    const g = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      this.cells(this.boxes[i * 4]!, this.boxes[i * 4 + 1]!, this.boxes[i * 4 + 2]!, this.boxes[i * 4 + 3]!, (k) => {
        const l = g.get(k);
        if (l) l.push(i);
        else g.set(k, [i]);
      });
    }
    this.seen = new Int32Array(n);
    this.stamp = 0;
    return g;
  }
  private cells(x0: number, y0: number, x1: number, y1: number, f: (k: number) => void): void {
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(y0 / c); j <= Math.floor(y1 / c); j++) f(i * 1048576 + j);
  }

  /** 모서리 하나(절대 좌표)에서 보이는 부분들 */
  visible(p: V3, q: V3): Seg2[] {
    // 자르는 평면의 안쪽만
    let [t0, t1] = [0, 1];
    for (const { n, c } of this.planes) {
      const [a, b] = [dot(n, ...p) + c, dot(n, ...q) + c];
      if (a < -1e-3 && b < -1e-3) return [];
      if (a >= 0 && b >= 0) continue;
      if (a < 0 && b > a) t0 = Math.max(t0, a / (a - b));
      else if (b < 0 && a > b) t1 = Math.min(t1, a / (a - b));
    }
    if (t1 <= t0) return [];
    const { u, v, back } = this.axes;
    const mix = (t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    const [A, B] = [mix(t0), mix(t1)];
    const [ax, ay, ad, bx, by, bd] = [dot(u, ...A), dot(v, ...A), dot(back, ...A), dot(u, ...B), dot(v, ...B), dot(back, ...B)];
    const L = Math.hypot(bx - ax, by - ay);
    if (L < POINT) return [];
    const hid: [number, number][] = [];
    const grid = (this.grid ??= this.build());
    const stamp = ++this.stamp;
    const [x0, y0, x1, y1] = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
    this.cells(x0, y0, x1, y1, (k) => {
      for (const i of grid.get(k) ?? []) {
        if (this.seen[i] === stamp) continue;
        this.seen[i] = stamp;
        if (this.boxes[i * 4]! > x1 || this.boxes[i * 4 + 1]! > y1 || this.boxes[i * 4 + 2]! < x0 || this.boxes[i * 4 + 3]! < y0) continue;
        const t = this.tris[i]!;
        let [lo, hi] = [0, 1];
        const half = (a: number, b: number) => {
          // a → b로 곧게 바뀌는 값이 0 이상인 구간
          if (a < 0 && b < 0) hi = -1;
          else if (a < 0) lo = Math.max(lo, a / (a - b));
          else if (b < 0) hi = Math.min(hi, a / (a - b));
        };
        for (let m = 0; m < 9; m += 3) half(t.e[m]! * ax + t.e[m + 1]! * ay + t.e[m + 2]!, t.e[m]! * bx + t.e[m + 1]! * by + t.e[m + 2]!);
        half(t.dx * ax + t.dy * ay + t.d0 - ad - t.slack, t.dx * bx + t.dy * by + t.d0 - bd - t.slack);
        if (hi > lo) hid.push([lo, hi]);
      }
    });
    if (this.cut) this.underCaps(p, q, t0, t1, [ax, ay, bx, by], hid);
    const out: Seg2[] = [];
    const min = POINT / L;
    for (const [a, b] of outside(hid)) if (b - a > min) out.push([ax + (bx - ax) * a, ay + (by - ay) * a, ax + (bx - ax) * b, ay + (by - ay) * b]);
    return out;
  }

  /** 잘린 면의 뒤에 있는 구간 */
  private underCaps(p: V3, q: V3, t0: number, t1: number, [ax, ay, bx, by]: Seg2, hid: [number, number][]): void {
    const { n, c } = this.cut!;
    const below = (t: number) => dot(n, p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t) + c;
    if (below(t0) < DEPTH && below(t1) < DEPTH) return; // 절단면 위의 선
    const [dx, dy] = [bx - ax, by - ay];
    for (const { segs, box } of this.caps) {
      if (Math.max(ax, bx) < box[0] || Math.min(ax, bx) > box[2] || Math.max(ay, by) < box[1] || Math.min(ay, by) > box[3]) continue;
      const ts = [0, 1];
      for (let i = 0; i < segs.length; i += 4) {
        const [x0, y0, x1, y1] = [segs[i]!, segs[i + 1]!, segs[i + 2]!, segs[i + 3]!];
        const [s0, s1] = [dx * (y0 - ay) - dy * (x0 - ax), dx * (y1 - ay) - dy * (x1 - ax)];
        if (s0 >= 0 === s1 >= 0) continue;
        const k = s0 / (s0 - s1);
        const [x, y] = [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
        const t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy);
        if (t > 0 && t < 1) ts.push(t);
      }
      ts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < ts.length; i++) {
        const [a, b] = [ts[i]!, ts[i + 1]!];
        if (b - a < 1e-9) continue;
        const m = (a + b) / 2;
        if (inside(segs, ax + dx * m, ay + dy * m)) hid.push([a, b]);
      }
    }
  }
}

/** 윤곽(선분 모음) 안인가: 오른쪽으로 그은 반직선이 홀수 번 만난다 */
function inside(segs: readonly number[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0; i < segs.length; i += 4) {
    const [x0, y0, x1, y1] = [segs[i]!, segs[i + 1]!, segs[i + 2]!, segs[i + 3]!];
    if (y0 > y !== y1 > y && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)) odd = !odd;
  }
  return odd;
}

/** 0 ~ 1에서 구간들을 뺀 나머지 */
export function outside(hid: [number, number][]): [number, number][] {
  hid.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let at = 0;
  for (const [a, b] of hid) {
    if (a > at) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < 1) out.push([at, 1]);
  return out;
}
