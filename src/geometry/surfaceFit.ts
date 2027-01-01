// 표면 무늬의 등분: 이어진 면의 길이를 기준 치수에 가장 가까운 장수로 나눠 양 끝이 온장이 되게 한다 (결정사항 2027-01-01 (3)).
// 면은 요소마다 평면(휜 벽은 원통)으로 모으고, 같은 재료의 면이 닿아 있으면 한 면으로 본다. 결과는 저장하지 않고 형상이 바뀔 때마다 계산한다.
import type { SurfacePattern } from '../model/types';
import { surfaceChart, type SurfaceArc, type SurfaceFit } from './surface';
import type { Vec3 } from './workPlane';

/** 이만큼(mm) 안에서 이어지면 한 면으로 본다 */
const TOUCH = 30;
const SAME = 0.5;

/** 한 요소의 한 면 */
export interface FitUnit {
  readonly material: string;
  readonly normal: Vec3;
  /** 평평한 면: 법선 방향의 거리, 둥근 면: 반지름 */
  readonly d: number;
  readonly side: -1 | 0 | 1;
  readonly c?: readonly [number, number];
  readonly box: readonly [number, number, number, number];
}
export interface FitMesh {
  readonly pos: ArrayLike<number>;
  readonly nor: ArrayLike<number>;
  readonly index: ArrayLike<number> | null;
  readonly z: number;
  readonly arc?: SurfaceArc;
  /** 벽은 윗면과 밑면을 뺀다 */
  readonly wall?: boolean;
  /** 등분하는 재료의 삼각형들 */
  readonly cuts: readonly { readonly material: string; readonly start: number; readonly count: number }[];
}

export function fitUnits(m: FitMesh): FitUnit[] {
  const out: (Omit<FitUnit, 'box'> & { box: [number, number, number, number] })[] = [];
  for (const cut of m.cuts)
    for (let k = cut.start; k + 2 < cut.start + cut.count; k += 3) {
      const at = [0, 1, 2].map((e) => (m.index ? m.index[k + e]! : k + e) * 3);
      const i = at[0]!;
      const n: Vec3 = [m.nor[i]!, m.nor[i + 1]!, m.nor[i + 2]!];
      if (m.wall && Math.abs(n[2]) > 0.9) continue;
      const pts = at.map((j): Vec3 => [m.pos[j]!, m.pos[j + 1]!, m.pos[j + 2]! + m.z]);
      const p = pts[0]!;
      const chart = surfaceChart(n, p, m.arc);
      const d = chart.side ? Math.hypot(p[0] - m.arc!.c[0], p[1] - m.arc!.c[1]) : n[0] * p[0] + n[1] * p[1] + n[2] * p[2];
      let u = out.find((x) => x.material === cut.material && x.side === chart.side && Math.abs(x.d - d) < SAME && (chart.side || same(x.normal, n)));
      if (!u) out.push((u = { material: cut.material, normal: n, d, side: chart.side, ...(chart.side ? { c: m.arc!.c } : {}), box: [Infinity, Infinity, -Infinity, -Infinity] }));
      for (const q of pts) {
        const [a, b] = chart.uv(q);
        u.box = [Math.min(u.box[0], a), Math.min(u.box[1], b), Math.max(u.box[2], a), Math.max(u.box[3], b)];
      }
    }
  return out;
}
const same = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > 0.999999;

/** 길이 L을 n장으로: 줄눈은 장 사이에만 온다. 한 바퀴를 돌면 줄눈도 n개 */
function divide(L: number, size: number, joint: number, round: boolean): number {
  const all = round ? L : L + joint;
  return all / Math.max(1, Math.round(all / (size + joint)));
}

/** 요소마다의 면들 → 요소마다의 등분. of = 재료의 무늬 */
export function fitSurfaces(units: ReadonlyMap<string, readonly FitUnit[]>, of: (material: string) => SurfacePattern | undefined): Map<string, SurfaceFit[]> {
  type Node = { readonly id: string; readonly u: FitUnit; shift: number; seen: boolean };
  const groups = new Map<string, Node[]>();
  for (const [id, list] of units)
    for (const u of list) {
      const key = `${u.material}|${u.side}|${u.side ? '' : u.normal.map((x) => Math.round(x * 1e3) + 0).join()}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push({ id, u, shift: 0, seen: false });
    }
  const out = new Map<string, SurfaceFit[]>();
  for (const nodes of groups.values())
    for (const first of nodes) {
      if (first.seen) continue;
      first.seen = true;
      const s = of(first.u.material);
      if (!s?.fit) continue;
      const turn = first.u.side ? 2 * Math.PI * first.u.d : 0;
      const face = [first];
      for (let i = 0; i < face.length; i++) {
        const a = face[i]!;
        for (const b of nodes) {
          if (b.seen || Math.abs(b.u.d - a.u.d) > SAME || (a.u.c && Math.hypot(a.u.c[0] - b.u.c![0], a.u.c[1] - b.u.c![1]) > SAME)) continue;
          if (a.u.box[1] > b.u.box[3] + TOUCH || a.u.box[3] < b.u.box[1] - TOUCH) continue;
          // 휜 벽은 각도를 재기 시작하는 자리가 벽마다 달라 한 바퀴씩 옮겨 본다
          const near = turn ? Math.round((a.u.box[0] + a.shift - b.u.box[0]) / turn) : 0;
          const k = (turn ? [near, near - 1, near + 1] : [0]).find((k) => a.u.box[0] + a.shift <= b.u.box[2] + k * turn + TOUCH && a.u.box[2] + a.shift >= b.u.box[0] + k * turn - TOUCH);
          if (k === undefined) continue;
          b.seen = true;
          b.shift = k * turn;
          face.push(b);
        }
      }
      const [u0, u1] = [Math.min(...face.map((x) => x.u.box[0] + x.shift)), Math.max(...face.map((x) => x.u.box[2] + x.shift))];
      const [v0, v1] = [Math.min(...face.map((x) => x.u.box[1])), Math.max(...face.map((x) => x.u.box[3]))];
      const ring = !!turn && u1 - u0 > turn - TOUCH;
      const w = s.fit !== 'height' && s.width ? divide(ring ? turn : u1 - u0, s.width, s.joint, ring) : 0;
      const h = s.fit !== 'width' && s.height ? divide(v1 - v0, s.height, s.joint, false) : 0;
      for (const { id, u, shift } of face)
        (out.get(id) ?? out.set(id, []).get(id)!).push({
          of: s, normal: u.normal, d: u.d, side: u.side,
          ...(w ? { u: [u0 - shift - (ring ? 0 : s.joint / 2), w - s.joint] as const } : {}),
          ...(h ? { v: [v0 - s.joint / 2, h - s.joint] as const } : {}),
        });
    }
  return out;
}
