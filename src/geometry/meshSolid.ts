// 면 덩어리: 다른 프로그램에서 가져온, 밀거나 돌려서 만들 수 없는 모양 (결정사항 2026-12-30 (9)).
// 삼각형을 그대로 쓰므로 형상 엔진을 거치지 않는다. 보이드로 자르거나 다른 솔리드와 합치지 않는다.
import { meshEdges } from '../underlay/meshEdges';
import type { MeshSolid, SolidForm, SolidResult } from './kernel';
import type { Vec3 } from './workPlane';

const WELD = 0.05;
/** 이보다 덜 꺾인 이웃 면은 둥글게 이어 칠한다 */
const SMOOTH = Math.cos((22 * Math.PI) / 180);

export const isMeshSolid = (f: SolidForm): f is MeshSolid => f.kind === 'mesh';

/** 닫힌 메시의 체적 (열려 있으면 뜻이 없다) */
export function meshVolume(p: ArrayLike<number>, t: ArrayLike<number>): number {
  let v = 0;
  const o = [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]; // 원점에서 멀어도 자릿수를 잃지 않게
  for (let i = 0; i + 2 < t.length; i += 3) {
    const [a, b, c] = [t[i]! * 3, t[i + 1]! * 3, t[i + 2]! * 3];
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[a]! - o[0]!, p[a + 1]! - o[1]!, p[a + 2]! - o[2]!, p[b]! - o[0]!, p[b + 1]! - o[1]!, p[b + 2]! - o[2]!, p[c]! - o[0]!, p[c + 1]! - o[1]!, p[c + 2]! - o[2]!];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

/** 닫히지 않은 변의 비율. 0이면 물샐틈없는 솔리드 */
function openRatio(t: ArrayLike<number>, key: (i: number) => string): number {
  const ids = new Map<string, number>();
  const of = (i: number) => {
    const k = key(i);
    let id = ids.get(k);
    if (id === undefined) ids.set(k, (id = ids.size));
    return id;
  };
  const sides = new Map<number, number>();
  for (let i = 0; i + 2 < t.length; i += 3) for (let k = 0; k < 3; k++) {
    const [a, b] = [of(t[i + k]!), of(t[i + ((k + 1) % 3)]!)];
    if (a === b) continue;
    const e = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
    sides.set(e, (sides.get(e) ?? 0) + 1);
  }
  let open = 0;
  for (const c of sides.values()) if (c === 1) open++;
  return sides.size ? open / sides.size : 1;
}
/** 이보다 많이 열려 있으면 두께 없는 면(나뭇잎, 지형)으로 보고 양쪽에서 보이게 한다. 체적은 뜻이 없어 0 */
const SHEET = 0.02;

export function meshResult(f: MeshSolid): SolidResult {
  const { points: p, triangles: t } = f;
  const n = Math.floor(t.length / 3);
  // 삼각형마다의 법선 (길이 = 넓이의 두 배)
  const face = new Float64Array(n * 3);
  const near = new Map<string, number[]>();
  const keyOf = (i: number) => `${Math.round(p[i * 3]! / WELD)},${Math.round(p[i * 3 + 1]! / WELD)},${Math.round(p[i * 3 + 2]! / WELD)}`;
  const keys = Array.from({ length: p.length / 3 }, (_, i) => keyOf(i));
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [t[i * 3]! * 3, t[i * 3 + 1]! * 3, t[i * 3 + 2]! * 3];
    const [ux, uy, uz, vx, vy, vz] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!, p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    face.set([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], i * 3);
    for (let k = 0; k < 3; k++) {
      const key = keys[t[i * 3 + k]!]!;
      const l = near.get(key);
      if (l) l.push(i);
      else near.set(key, [i]);
    }
  }
  const len = (i: number) => Math.hypot(face[i * 3]!, face[i * 3 + 1]!, face[i * 3 + 2]!) || 1;
  const dot = (i: number, j: number) => face[i * 3]! * face[j * 3]! + face[i * 3 + 1]! * face[j * 3 + 1]! + face[i * 3 + 2]! * face[j * 3 + 2]!;
  const positions = new Float32Array(n * 9);
  const normals = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const v = t[i * 3 + k]!;
    const s = [0, 0, 0];
    for (const j of near.get(keys[v]!)!) if (j === i || dot(i, j) > SMOOTH * len(i) * len(j)) for (let a = 0; a < 3; a++) s[a]! += face[j * 3 + a]!;
    const L = Math.hypot(s[0]!, s[1]!, s[2]!) || 1;
    for (let a = 0; a < 3; a++) {
      positions[i * 9 + k * 3 + a] = p[v * 3 + a]!;
      normals[i * 9 + k * 3 + a] = s[a]! / L;
    }
  }
  // 고르는 선은 직선·원호로 되살리고, 그리는 선은 삼각형의 변 그대로 (되살린 호는 면 속으로 파고들어 끊겨 보인다)
  const edges: number[] = [];
  const curves = meshEdges(p, t, WELD, edges).map((e) => e.pts);
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 2; i < p.length; i += 3) (lo = Math.min(lo, p[i]!)), (hi = Math.max(hi, p[i]!));
  const sheet = openRatio(t, (i) => keys[i]!) > SHEET;
  const two = (a: Float32Array, k: 1 | -1) => {
    if (!sheet) return a;
    const out = new Float32Array(a.length * 2);
    out.set(a);
    for (let i = 0; i < a.length; i += 9) for (const [to, from] of [[0, 0], [3, 6], [6, 3]] as const) for (let j = 0; j < 3; j++) out[a.length + i + to + j] = k * a[i + from + j]!;
    return out;
  };
  return { positions: two(positions, 1), normals: two(normals, -1), indices: Uint32Array.from({ length: n * (sheet ? 6 : 3) }, (_, i) => i), edges: new Float32Array(edges), curves, volume: sheet ? 0 : Math.abs(meshVolume(p, t)), solids: 1, zRange: lo <= hi ? [lo, hi] : null, valid: true };
}

/** 스냅과 범위에 쓰는 점: 모서리의 끝 (점이 많으면 넘치지 않게 앞의 것만) */
export function meshKeyPoints(f: Pick<MeshSolid, 'points'>, max = 500): Vec3[] {
  const seen = new Map<string, Vec3>();
  for (let i = 0; i + 2 < f.points.length && seen.size < max; i += 3) {
    const v: Vec3 = [f.points[i]!, f.points[i + 1]!, f.points[i + 2]!];
    seen.set(v.map((x) => Math.round(x * 10)).join(), v);
  }
  return [...seen.values()];
}
