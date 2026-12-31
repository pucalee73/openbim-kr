// 삼각형들을 상자 나무(BVH)로 묶어 "이 방향에 가리는 것이 있는가"를 빠르게 답한다 (일조 분석)
import type { Vec3 } from './workPlane';

const LEAF = 6;
const EPS = 1e-9;

export class TriTree {
  readonly count: number;
  /** 상자 여섯 값씩: 최소 셋, 최대 셋 */
  private readonly box: Float64Array;
  /** 잎이면 [시작, 개수], 가지면 [오른쪽 자식, 0]. 왼쪽 자식은 바로 다음 */
  private readonly node: Int32Array;
  private readonly tri: Float64Array;

  /** @param tris 꼭짓점 XYZ, 삼각형마다 아홉 */
  constructor(tris: ArrayLike<number>) {
    const n = (this.count = Math.floor(tris.length / 9));
    const mid = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mid[i * 3 + k] = (tris[i * 9 + k]! + tris[i * 9 + 3 + k]! + tris[i * 9 + 6 + k]!) / 3;
    const order = Uint32Array.from({ length: n }, (_, i) => i);
    const box: number[] = [];
    const node: number[] = [];
    const build = (from: number, to: number): void => {
      const me = node.length / 2;
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      const c = [...b];
      for (let i = from; i < to; i++) {
        const t = order[i]!;
        for (let k = 0; k < 3; k++) {
          for (let v = 0; v < 3; v++) {
            const x = tris[t * 9 + v * 3 + k]!;
            if (x < b[k]!) b[k] = x;
            if (x > b[k + 3]!) b[k + 3] = x;
          }
          const m = mid[t * 3 + k]!;
          if (m < c[k]!) c[k] = m;
          if (m > c[k + 3]!) c[k + 3] = m;
        }
      }
      box.push(...b);
      node.push(from, to - from);
      const size = [0, 1, 2].map((k) => c[k + 3]! - c[k]!);
      const axis = size.indexOf(Math.max(...size));
      if (to - from <= LEAF || size[axis]! < 1e-6) return;
      // 가운데 값에서 둘로. 한쪽으로 몰리면 개수로 나눈다
      const cut = (c[axis]! + c[axis + 3]!) / 2;
      let i = from;
      let j = to - 1;
      while (i <= j) {
        if (mid[order[i]! * 3 + axis]! < cut) i++;
        else [order[i], order[j]] = [order[j]!, order[i]!], j--;
      }
      if (i - from < (to - from) / 16 || to - i < (to - from) / 16) {
        order.subarray(from, to).sort((p, q) => mid[p * 3 + axis]! - mid[q * 3 + axis]!);
        i = (from + to) >> 1;
      }
      build(from, i);
      node[me * 2] = node.length / 2;
      node[me * 2 + 1] = 0;
      build(i, to);
    };
    if (n) build(0, n);
    this.box = Float64Array.from(box);
    this.node = Int32Array.from(node);
    this.tri = new Float64Array(n * 9);
    order.forEach((t, i) => {
      // 꼭짓점 하나와 두 변
      for (let k = 0; k < 3; k++) {
        const a = tris[t * 9 + k]!;
        this.tri[i * 9 + k] = a;
        this.tri[i * 9 + 3 + k] = tris[t * 9 + 3 + k]! - a;
        this.tri[i * 9 + 6 + k] = tris[t * 9 + 6 + k]! - a;
      }
    });
  }

  /** o에서 d 쪽으로 무엇이든 있는가 (앞뒷면 모두) */
  hit(o: Vec3, d: Vec3): boolean {
    if (!this.count) return false;
    const { box, node, tri } = this;
    const [ox, oy, oz] = o;
    const [dx, dy, dz] = d;
    const [ix, iy, iz] = [1 / dx, 1 / dy, 1 / dz];
    const stack = [0];
    while (stack.length) {
      const at = stack.pop()!;
      const b = at * 6;
      let near = 0;
      let far = Infinity;
      let miss = false;
      for (let k = 0; k < 3 && !miss; k++) {
        const [p, v, inv] = k === 0 ? [ox, dx, ix] : k === 1 ? [oy, dy, iy] : [oz, dz, iz];
        if (v === 0) {
          miss = p < box[b + k]! || p > box[b + k + 3]!;
          continue;
        }
        const s = (box[b + k]! - p) * inv;
        const e = (box[b + k + 3]! - p) * inv;
        near = Math.max(near, Math.min(s, e));
        far = Math.min(far, Math.max(s, e));
        miss = near > far + 1e-6;
      }
      if (miss) continue;
      const n = node[at * 2 + 1]!;
      if (!n) {
        stack.push(at + 1, node[at * 2]!);
        continue;
      }
      for (let i = node[at * 2]!, end = i + n; i < end; i++) {
        const q = i * 9;
        const [ax, ay, az, bx, by, bz] = [tri[q + 3]!, tri[q + 4]!, tri[q + 5]!, tri[q + 6]!, tri[q + 7]!, tri[q + 8]!];
        const px = dy * bz - dz * by;
        const py = dz * bx - dx * bz;
        const pz = dx * by - dy * bx;
        const det = ax * px + ay * py + az * pz;
        if (Math.abs(det) < EPS) continue;
        const [tx, ty, tz] = [ox - tri[q]!, oy - tri[q + 1]!, oz - tri[q + 2]!];
        const u = (tx * px + ty * py + tz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = ty * az - tz * ay;
        const qy = tz * ax - tx * az;
        const qz = tx * ay - ty * ax;
        const v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < 0 || u + v > 1) continue;
        if ((bx * qx + by * qy + bz * qz) / det > 0) return true;
      }
    }
    return false;
  }
}
