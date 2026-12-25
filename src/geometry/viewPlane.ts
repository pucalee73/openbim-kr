// 단면도·입면도의 면 (결정사항 2026-12-23 (9)). 단면선 a→b가 화면 오른쪽이고, 그 왼쪽(위에서 볼 때)을 바라본다.
import type { Point2 } from '../model/types';

export interface SideFrame {
  /** 화면 오른쪽 (수평 단위 벡터) */
  readonly u: Point2;
  /** 바라보는 방향 (수평 단위 벡터) */
  readonly look: Point2;
}

export function sectionFrame(line: readonly [Point2, Point2]): SideFrame {
  const [a, b] = line;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const u: Point2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  return { u, look: [-u[1] || 0, u[0]] };
}

/** 바라보는 방향(도, +X에서 반시계) → 면. 90 = 정면도(+Y를 바라봄) */
export function elevationFrame(angle: number): SideFrame {
  const q = (((angle % 360) + 360) % 360) / 90;
  const look: Point2 = Number.isInteger(q) ? ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[q]! : [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  return { look, u: [look[1], -look[0] || 0] };
}

/** 선을 그은 방향으로 바라보는 각도 (도, 0 이상 360 미만) */
export function lookAngle(line: readonly [Point2, Point2]): number {
  const { look } = sectionFrame(line);
  return ((Math.atan2(look[1], look[0]) * 180) / Math.PI + 360) % 360;
}

/** 카메라 방위각 (라디안): 보는 방향의 반대편에 선다 */
export const cameraTheta = (f: SideFrame): number => Math.atan2(-f.look[1], -f.look[0]);

/**
 * 삼각형 메시를 평면 n·p + c = 0으로 자른 선분들 (두 점씩 XYZ). 잘린 면의 외곽선이 된다.
 * 면이 평면에 딱 놓이면 평면 위의 점은 앞쪽으로 본다.
 */
export function cutSegments(pos: ArrayLike<number>, index: ArrayLike<number> | null, offset: readonly [number, number, number], n: readonly [number, number, number], c: number, start = 0, count = (index ? index.length : pos.length / 3) - start): number[] {
  const out: number[] = [];
  const p = new Float64Array(9);
  const d = new Float64Array(3);
  for (let i = start; i < start + count; i += 3) {
    let front = 0;
    for (let k = 0; k < 3; k++) {
      const v = (index ? index[i + k]! : i + k) * 3;
      for (let j = 0; j < 3; j++) p[k * 3 + j] = pos[v + j]! + offset[j]!;
      d[k] = n[0] * p[k * 3]! + n[1] * p[k * 3 + 1]! + n[2] * p[k * 3 + 2]! + c;
      if (d[k]! >= 0) front++;
    }
    if (front === 0 || front === 3) continue;
    const at: number[] = [];
    for (let k = 0; k < 3; k++) {
      const m = (k + 1) % 3;
      if (d[k]! >= 0 === d[m]! >= 0) continue;
      const t = d[k]! / (d[k]! - d[m]!);
      for (let j = 0; j < 3; j++) at.push(p[k * 3 + j]! + (p[m * 3 + j]! - p[k * 3 + j]!) * t);
    }
    if (Math.hypot(at[3]! - at[0]!, at[4]! - at[1]!, at[5]! - at[2]!) > 1e-3) out.push(...at);
  }
  return out;
}
