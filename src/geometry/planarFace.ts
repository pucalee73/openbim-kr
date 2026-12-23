// 화면 메시에서 클릭한 평평한 면 찾기 (결정사항 2026-12-24): 작업면을 기존 모델의 면 위에 잡을 때 쓴다.
// 메시는 32비트라 면의 자리가 0.001 mm쯤 어긋난다. 면의 꼭짓점을 정확한 모서리(edges)의 끝점으로 바꿔 면을 다시 세운다.
import { cross3, dot3, type Vec3 } from './workPlane';

export interface PlanarFace {
  /** 바깥 법선 (단위) */
  readonly normal: Vec3;
  /** 면의 꼭짓점들 (정확한 모서리에 맞춘 것이 있으면 그것) */
  readonly pts: readonly Vec3[];
  /** 면 테두리 선분 (두 점씩 XYZ) */
  readonly border: number[];
  /** 면을 이루는 삼각형 (꼭짓점 XYZ) */
  readonly tris: number[];
  /** 이 면에 속한 삼각형 번호인가 */
  has(tri: number): boolean;
}

/** 화면에 쓰는 메시: pos·normals는 메시 좌표, 절대 좌표 = 메시 좌표 + offset */
export interface MeshData {
  readonly pos: ArrayLike<number>;
  readonly index: ArrayLike<number> | null;
  readonly normals?: ArrayLike<number> | null;
  readonly offset: Vec3;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
/** 같은 면으로 볼 어긋남 (mm) */
const FLAT = 0.05;

/** 삼각형 tri가 속한 평평한 면. 곡면의 일부면 null */
export function planarFace(m: MeshData, tri: number, exact: Iterable<Vec3>): PlanarFace | null {
  const count = (m.index ? m.index.length : m.pos.length / 3) / 3;
  const vi = (t: number, k: number) => (m.index ? m.index[t * 3 + k]! : t * 3 + k);
  const at = (i: number): Vec3 => [m.pos[i * 3]! + m.offset[0], m.pos[i * 3 + 1]! + m.offset[1], m.pos[i * 3 + 2]! + m.offset[2]];
  const corners = (t: number): [Vec3, Vec3, Vec3] => [at(vi(t, 0)), at(vi(t, 1)), at(vi(t, 2))];
  const area = (c: readonly [Vec3, Vec3, Vec3]) => cross3(sub(c[1], c[0]), sub(c[2], c[0]));
  const c0 = corners(tri);
  const a0 = area(c0);
  if (len(a0) < 1e-6) return null;
  const n: Vec3 = [a0[0] / len(a0), a0[1] / len(a0), a0[2] / len(a0)];
  // 곡면: 꼭짓점 법선이 삼각형의 법선과 다르다
  if (m.normals)
    for (let k = 0; k < 3; k++) {
      const i = vi(tri, k) * 3;
      const v: Vec3 = [m.normals[i]!, m.normals[i + 1]!, m.normals[i + 2]!];
      if (dot3(v, n) / (len(v) || 1) < Math.cos((0.5 * Math.PI) / 180)) return null;
    }
  // 같은 평면 위의 삼각형들 가운데 이어진 것
  const key = (p: Vec3) => p.map((v) => Math.round(v * 20)).join(',');
  const keys = new Map<number, [string, string, string]>();
  const byKey = new Map<string, number[]>();
  for (let t = 0; t < count; t++) {
    const c = corners(t);
    if (c.some((p) => Math.abs(dot3(sub(p, c0[0]), n)) > FLAT)) continue;
    const ar = area(c);
    if (dot3(ar, n) <= 0 && len(ar) > 1e-6) continue; // 등을 맞댄 면
    const ks = c.map(key) as [string, string, string];
    keys.set(t, ks);
    for (const k of ks) (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(t);
  }
  const seen = new Set([tri]);
  const queue = [tri];
  while (queue.length) for (const k of keys.get(queue.pop()!)!) for (const t of byKey.get(k)!) if (!seen.has(t)) (seen.add(t), queue.push(t));
  // 테두리 = 한 번만 쓰인 변
  const edges = new Map<string, { n: number; a: Vec3; b: Vec3 }>();
  const tris: number[] = [];
  const verts = new Map<string, Vec3>();
  for (const t of seen) {
    const c = corners(t);
    const ks = keys.get(t)!;
    c.forEach((p, k) => (tris.push(...p), verts.set(ks[k]!, p)));
    for (let k = 0; k < 3; k++) {
      const [ka, kb] = [ks[k]!, ks[(k + 1) % 3]!];
      if (ka === kb) continue;
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = edges.get(id);
      if (e) e.n++;
      else edges.set(id, { n: 1, a: c[k]!, b: c[(k + 1) % 3]! });
    }
  }
  const border: number[] = [];
  for (const e of edges.values()) if (e.n === 1) border.push(...e.a, ...e.b);
  // 정확한 점: 면 위에 놓인 모서리 끝점들 가운데 이 면의 꼭짓점과 겹치는 것
  const mesh = [...verts.values()];
  const good: Vec3[] = [];
  for (const p of exact) if (Math.abs(dot3(sub(p, c0[0]), n)) < FLAT && mesh.some((q) => len(sub(p, q)) < FLAT) && !good.some((q) => len(sub(p, q)) < 1e-9)) good.push(p);
  const fit = (pts: readonly Vec3[]): Vec3 | null => {
    // 가장 멀리 떨어진 세 점으로
    const p = pts[0];
    if (!p) return null;
    const far = (f: (q: Vec3) => number) => pts.reduce((x, q) => (f(q) > f(x) ? q : x), p);
    const a = far((q) => len(sub(q, p)));
    const b = far((q) => len(sub(q, a)));
    const ab = sub(b, a);
    const c = far((q) => len(cross3(sub(q, a), ab)));
    const x = cross3(ab, sub(c, a));
    if (len(x) < 1e-3 * len(ab) || !len(ab)) return null;
    const s = Math.sign(dot3(x, n)) / len(x);
    return [x[0] * s, x[1] * s, x[2] * s];
  };
  const gn = fit(good);
  const rest = { border, tris, has: (t: number) => seen.has(t) };
  return gn ? { normal: gn, pts: good, ...rest } : { normal: fit(mesh) ?? n, pts: mesh, ...rest };
}
