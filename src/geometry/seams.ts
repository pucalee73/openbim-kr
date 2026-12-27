// 이음선 지우기: 같은 재료끼리 맞닿은 자리(벽 접합)의 선은 그리지 않는다.
import type { Point2 } from '../model/types';

export interface SeamLine {
  readonly p: Point2;
  readonly q: Point2;
  readonly z0: number;
  readonly z1: number;
  /** 한 줄로 이어진 벽: 이음선 끝의 세로 모서리도 없다 */
  readonly flat: boolean;
  /** 위·아래 모서리도 이어지는가 (두 벽의 위·아래가 같을 때) */
  readonly caps: boolean;
}

const TOL = 0.1;

/**
 * 선분들(여섯 수씩, 절대 좌표)에서 이음선과 겹치는 부분을 뺀다.
 * cut = 절단면의 선(이음선 위의 세로선도 뺀다), edge = 3D 모서리
 */
export function withoutSeams(segs: ArrayLike<number>, seams: readonly SeamLine[], mode: 'cut' | 'edge'): number[] {
  const out: number[] = [];
  for (let i = 0; i < segs.length; i += 6) {
    const [ax, ay, az, bx, by, bz] = [segs[i]!, segs[i + 1]!, segs[i + 2]!, segs[i + 3]!, segs[i + 4]!, segs[i + 5]!];
    const L = Math.hypot(bx - ax, by - ay);
    if (L < 1e-3) {
      const [lo, hi] = [Math.min(az, bz), Math.max(az, bz)];
      const hide = seams.some((s) => {
        if (lo < s.z0 - TOL || hi > s.z1 + TOL) return false;
        if (mode === 'edge') return s.flat && Math.min(Math.hypot(ax - s.p[0], ay - s.p[1]), Math.hypot(ax - s.q[0], ay - s.q[1])) < TOL;
        const [dx, dy] = [s.q[0] - s.p[0], s.q[1] - s.p[1]];
        const l2 = dx * dx + dy * dy;
        const k = ((ax - s.p[0]) * dx + (ay - s.p[1]) * dy) / l2;
        return k > 0 && k < 1 && Math.hypot(ax - s.p[0] - dx * k, ay - s.p[1] - dy * k) < TOL;
      });
      if (!hide) out.push(ax, ay, az, bx, by, bz);
      continue;
    }
    if (Math.abs(bz - az) > 1e-3) {
      out.push(ax, ay, az, bx, by, bz);
      continue;
    }
    const [ux, uy] = [(bx - ax) / L, (by - ay) / L];
    let rest: [number, number][] = [[0, L]];
    for (const s of seams) {
      if (az < s.z0 - TOL || az > s.z1 + TOL) continue;
      if (mode === 'edge' && !s.caps) continue;
      const off = (p: Point2) => Math.abs((p[0] - ax) * uy - (p[1] - ay) * ux);
      if (off(s.p) > TOL || off(s.q) > TOL) continue;
      const t = (p: Point2) => (p[0] - ax) * ux + (p[1] - ay) * uy;
      const [lo, hi] = [Math.min(t(s.p), t(s.q)), Math.max(t(s.p), t(s.q))];
      rest = rest.flatMap(([a, b]): [number, number][] => (hi <= a || lo >= b ? [[a, b]] : [[a, lo], [hi, b]]));
      rest = rest.filter(([a, b]) => b - a > TOL);
    }
    for (const [a, b] of rest) out.push(ax + ux * a, ay + uy * a, az, ax + ux * b, ay + uy * b, bz);
  }
  return out;
}

/**
 * 높이 구간으로 나뉜 솔리드가 위아래로 맞닿은 자리(zs)의 가로선을 지운다: 위아래가 겹친 부분만, 한쪽만 있는 부분은 남긴다.
 */
export function withoutSplits(segs: ArrayLike<number>, zs: readonly number[]): number[] {
  const out: number[] = [];
  const flat: number[][] = [];
  for (let i = 0; i < segs.length; i += 6) {
    const s = Array.from({ length: 6 }, (_, k) => segs[i + k]!);
    const on = Math.abs(s[2]! - s[5]!) < 1e-3 && Math.hypot(s[3]! - s[0]!, s[4]! - s[1]!) > 1e-3 && zs.some((z) => Math.abs(s[2]! - z) < 0.01);
    (on ? flat : out).push(...((on ? [s] : s) as never[]));
  }
  // 같은 높이이고 자리가 닿는 것끼리만 견준다 (창이 많은 벽은 가로선이 수백 개다)
  const seams = flat.map((o): SeamLine => ({ p: [o[0]!, o[1]!], q: [o[3]!, o[4]!], z0: o[2]!, z1: o[2]!, flat: false, caps: true }));
  const level = (z: number) => Math.round(z * 10);
  const at = new Map<number, number[]>();
  flat.forEach((s, i) => {
    const k = level(s[2]!);
    const list = at.get(k);
    if (list) list.push(i);
    else at.set(k, [i]);
  });
  const apart = (a: number, b: number, c: number, d: number) => Math.max(a, b) < Math.min(c, d) - 2 * TOL || Math.min(a, b) > Math.max(c, d) + 2 * TOL;
  flat.forEach((s, i) => {
    const others: SeamLine[] = [];
    for (let z = level(s[2]!) - 1; z <= level(s[2]!) + 1; z++)
      for (const j of at.get(z) ?? []) {
        const o = flat[j]!;
        if (j !== i && Math.abs(o[2]! - s[2]!) < 0.01 && !apart(s[0]!, s[3]!, o[0]!, o[3]!) && !apart(s[1]!, s[4]!, o[1]!, o[4]!)) others.push(seams[j]!);
      }
    out.push(...withoutSeams(s, others, 'edge'));
  });
  return out;
}

/**
 * 선분들에서 others와 겹친 부분을 뺀다 (방향을 가리지 않는 3D). 같은 재료의 두 요소가 맞닿은 자리: 어느 쪽 선도 그리지 않는다.
 */
export function withoutShared(segs: ArrayLike<number>, others: readonly ArrayLike<number>[]): number[] {
  const out: number[] = [];
  const near = others.filter((o) => o.length);
  for (let i = 0; i < segs.length; i += 6) {
    const a = [segs[i]!, segs[i + 1]!, segs[i + 2]!];
    const b = [segs[i + 3]!, segs[i + 4]!, segs[i + 5]!];
    const L = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
    if (L < 1e-6) continue;
    const u = a.map((v, k) => (b[k]! - v) / L);
    let rest: [number, number][] = [[0, L]];
    for (const o of near) {
      for (let j = 0; j < o.length && rest.length; j += 6) {
        const at = (k: number): number | null => {
          const d = [o[j + k]! - a[0]!, o[j + k + 1]! - a[1]!, o[j + k + 2]! - a[2]!];
          const t = d[0]! * u[0]! + d[1]! * u[1]! + d[2]! * u[2]!;
          return Math.hypot(d[0]! - u[0]! * t, d[1]! - u[1]! * t, d[2]! - u[2]! * t) < TOL ? t : null;
        };
        const [s, e] = [at(0), at(3)];
        if (s === null || e === null) continue;
        const [lo, hi] = [Math.min(s, e), Math.max(s, e)];
        rest = rest.flatMap(([p, q]): [number, number][] => (hi <= p || lo >= q ? [[p, q]] : [[p, lo], [hi, q]])).filter(([p, q]) => q - p > TOL);
      }
    }
    for (const [p, q] of rest) out.push(...[p, q].flatMap((t) => a.map((v, k) => v + u[k]! * t)));
  }
  return out;
}

/** 조각들이 서로 맞닿은 선(두 조각이 함께 가진 부분)을 뺀다 */
export function withoutPairs(segs: ArrayLike<number>): number[] {
  const all = Array.from({ length: segs.length / 6 }, (_, i) => Array.from({ length: 6 }, (_, k) => segs[i * 6 + k]!));
  const box = all.map((s) => [0, 1, 2].map((k) => [Math.min(s[k]!, s[k + 3]!) - 0.2, Math.max(s[k]!, s[k + 3]!) + 0.2] as const));
  return all.flatMap((s, i) => {
    const near = all.filter((_, j) => j !== i && [0, 1, 2].every((k) => box[i]![k]![0] < box[j]![k]![1] && box[j]![k]![0] < box[i]![k]![1]));
    return near.length ? withoutShared(s, near) : s;
  });
}
