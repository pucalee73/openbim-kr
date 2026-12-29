// 나란한 면에 붙기 (결정사항 2026-12-29 (14)): 참조 평면을 옮길 때 평행한 물체의 면과 다른 참조 평면에 딱 맞춘다.
import type { ModelEdge } from './modelEdges';
import { cross3, dot3, type Vec3 } from './workPlane';

const TOL = 0.02;

/** 법선이 n인 면들의 자리(원점에서 n 방향 거리), 작은 것부터. 한 자리에 방향이 다른 모서리가 둘 이상 놓여야 면으로 본다 */
export function faceOffsets(edges: readonly ModelEdge[], n: Vec3): number[] {
  const found = new Map<string, { d: number; dir: Vec3 | null }>();
  for (const e of edges) {
    const a = e.pts[0]!;
    const d = dot3(a, n);
    if (e.pts.some((p) => Math.abs(dot3(p, n) - d) > TOL)) continue;
    const key = `${e.owner}|${Math.round(d / TOL / 2)}`;
    const was = found.get(key);
    if (was && !was.dir) continue;
    const b = e.pts.at(-1)!;
    const v: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const L = Math.hypot(...v);
    if (L < TOL) continue;
    const dir: Vec3 = [v[0] / L, v[1] / L, v[2] / L];
    if (!was) found.set(key, { d, dir: e.pts.length > 2 ? null : dir }); // 호 하나면 그것만으로 면이다
    else if (e.pts.length > 2 || Math.hypot(...cross3(was.dir!, dir)) > 0.01) was.dir = null;
  }
  const list = [...found.values()].filter((f) => !f.dir).map((f) => f.d).sort((x, y) => x - y);
  return list.filter((d, i) => !i || d - list[i - 1]! > TOL);
}
