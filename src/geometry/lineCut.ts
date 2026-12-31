// 고른 선만 숨기기: 저장해 둔 선이 지금 요소의 어느 모서리인지 찾고, 그리는 선분에서 그 자리를 덜어 낸다 (결정사항 2026-12-31 (2)).
import { arcFrame, circleOf, edgePolyline, type ModelEdge } from './modelEdges';
import { cross3, dot3, toLocal, type Vec3 } from './workPlane';
import type { Point2 } from '../model/types';

/** 같은 선으로 볼 거리 (mm). 그리는 선분은 소수점 자릿수가 짧아 입력 정밀도보다 크게 */
const NEAR = 0.3;
/** 이보다 짧게 남는 토막은 버린다 */
const TINY = 0.5;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
type Pts = readonly Vec3[];

interface Straight {
  readonly a: Vec3;
  /** 방향 (단위) */
  readonly d: Vec3;
  readonly L: number;
}
const straight = (p: Pts): Straight => {
  const v = sub(p.at(-1)!, p[0]!);
  const L = len(v) || 1;
  return { a: p[0]!, d: [v[0] / L, v[1] / L, v[2] / L], L };
};
/** 선 위의 자리 [선을 따라 잰 거리, 선까지의 거리] */
const along = (s: Straight, p: Vec3): readonly [number, number] => {
  const v = sub(p, s.a);
  return [dot3(v, s.d), len(cross3(v, s.d))];
};

/** 원호 위에 있는가를 묻는 함수 */
function arcTest(p: Pts): (q: Vec3, slack?: number) => boolean {
  const f = arcFrame(p);
  const [a, m, b] = p.map((q) => toLocal(f, q)) as [Point2, Point2, Point2];
  const c = circleOf(a, m, b);
  const at = (q: Point2) => Math.atan2(q[1] - c.y, q[0] - c.x);
  const turn = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccw = turn(at(m) - at(a)) < turn(at(b) - at(a));
  const from = ccw ? at(a) : at(b);
  const sweep = ccw ? turn(at(b) - at(a)) : turn(at(a) - at(b));
  return (q, slack = 0) => {
    const v = sub(q, f.o);
    if (Math.abs(dot3(v, f.w)) > NEAR) return false;
    const l = toLocal(f, q);
    if (Math.abs(Math.hypot(l[0] - c.x, l[1] - c.y) - c.r) > NEAR + slack) return false;
    const eps = NEAR / c.r;
    const t = turn(at(l) - from + eps);
    return t <= sweep + 2 * eps;
  };
}

/** 저장한 선의 가운데 점 */
const middle = (p: Pts): Vec3 => (p.length === 3 ? p[1]! : [(p[0]![0] + p[1]![0]) / 2, (p[0]![1] + p[1]![1]) / 2, (p[0]![2] + p[1]![2]) / 2]);

/** 저장한 선이 이 모서리인가: 가운데 점이 모서리 위에 있고 방향이 같다. 길이는 달라도 된다 (벽을 늘려도 그 선은 그 선이다) */
export function sameLine(saved: Pts, edge: Pts): boolean {
  if (saved.length !== edge.length) return false;
  if (saved.length === 3) return arcTest(edge)(saved[1]!) && Math.abs(radius(saved) - radius(edge)) < NEAR * 2;
  const s = straight(edge);
  const [t, off] = along(s, middle(saved));
  return off < NEAR && t > 0 && t < s.L && Math.abs(dot3(s.d, straight(saved).d)) > 1 - 1e-5;
}
function radius(p: Pts): number {
  const f = arcFrame(p);
  const [a, m, b] = p.map((q) => toLocal(f, q)) as [Point2, Point2, Point2];
  return circleOf(a, m, b).r;
}

/** 저장한 선을 지금의 모서리로. 맞는 것이 없으면(모양이 바뀌었거나 아직 계산 중) 저장한 그대로 */
export function resolveLine(saved: Pts, edges: readonly ModelEdge[]): readonly Pts[] {
  const now = edges.filter((e) => sameLine(saved, e.pts)).map((e) => e.pts);
  return now.length ? now : [saved];
}

export interface LineCut {
  readonly min: Vec3;
  readonly max: Vec3;
  /** 선분 [a, b]에서 남는 구간들 (0~1). 건드리지 않으면 null */
  cut(a: Vec3, b: Vec3): readonly (readonly [number, number])[] | null;
}

/** 숨길 선 하나 → 그 자리를 덜어 내는 함수 */
export function lineCut(p: Pts): LineCut {
  const all = edgePolyline({ owner: '', pts: p });
  const range = (f: (...v: number[]) => number, pad: number) => [0, 1, 2].map((k) => f(...all.map((q) => q[k]!)) + pad) as unknown as Vec3;
  const [min, max] = [range(Math.min, -NEAR), range(Math.max, NEAR)];
  if (p.length === 3) {
    const on = arcTest(p);
    const r = radius(p);
    return {
      min,
      max,
      // 호는 잘게 나눈 토막마다 통째로. 토막이 아니라 호를 가로지르는 줄은 남긴다
      cut: (a, b) => {
        const L = len(sub(b, a));
        return L < r * 0.8 && on(a) && on(b) && on(middle([a, b]), r - Math.sqrt(r * r - (L * L) / 4)) ? [] : null;
      },
    };
  }
  const s = straight(p);
  return {
    min,
    max,
    cut: (a, b) => {
      const [ta, da] = along(s, a);
      const [tb, db] = along(s, b);
      const L = Math.abs(tb - ta);
      if (da > NEAR || db > NEAR || L < 1e-6) return null;
      const [lo, hi] = [Math.max(Math.min(ta, tb), 0), Math.min(Math.max(ta, tb), s.L)];
      if (hi - lo < Math.min(NEAR, L / 2)) return null;
      // a에서 잰 비율로
      const [u, v] = ta < tb ? [(lo - ta) / L, (hi - ta) / L] : [(ta - hi) / L, (ta - lo) / L];
      return ([[0, u], [v, 1]] as const).filter(([x, y]) => (y - x) * L > TINY);
    },
  };
}

/** 선분들(두 점씩 여섯 수, 높이 z만큼 올려 본다)에서 숨길 선의 자리를 덜어 낸다. 바뀐 것이 없으면 null */
export function withoutLines(segs: ArrayLike<number>, z: number, cuts: readonly LineCut[]): Float32Array | null {
  const out: number[] = [];
  let changed = false;
  for (let i = 0; i + 5 < segs.length; i += 6) {
    let left: (readonly [Vec3, Vec3])[] = [[[segs[i]!, segs[i + 1]!, segs[i + 2]! + z], [segs[i + 3]!, segs[i + 4]!, segs[i + 5]! + z]]];
    let touched = false;
    for (const c of cuts) {
      left = left.flatMap(([a, b]) => {
        for (let k = 0; k < 3; k++) if (Math.max(a[k]!, b[k]!) < c.min[k]! || Math.min(a[k]!, b[k]!) > c.max[k]!) return [[a, b] as const];
        const keep = c.cut(a, b);
        if (!keep) return [[a, b] as const];
        touched = true;
        const at = (t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        return keep.map(([u, v]) => [at(u), at(v)] as const);
      });
      if (!left.length) break;
    }
    if (!touched) for (let k = 0; k < 6; k++) out.push(segs[i + k]!);
    else {
      changed = true;
      for (const [a, b] of left) out.push(a[0], a[1], a[2] - z, b[0], b[1], b[2] - z);
    }
  }
  return changed ? new Float32Array(out) : null;
}
