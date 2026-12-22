// 작업면(평면) 좌표 ↔ 3D 좌표. 회전·스윕처럼 레벨 면이 아닌 면에 그리는 형상이 쓴다 (결정사항 2026-12-22).
// 3D 좌표는 "요소 기준면 좌표": x·y는 모델 그대로, z는 요소 기준면(레벨 + 기준 간격띄우기)에서 잰 높이.
import { bulgeOf, profileToLoop, type Loop } from '../model/profile';
import type { Point2, SweepPath, WorkPlane } from '../model/types';

export type Vec3 = readonly [number, number, number];

/** 평면 좌표계: p = o + x·u + y·v. w = u × v (면을 바로 보는 사람 쪽) */
export interface Frame {
  readonly o: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  readonly w: Vec3;
}

export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const unit = (a: Vec3): Vec3 => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));
const Z: Vec3 = [0, 0, 1];

/** 작업면 → 좌표계. 수평면: x·y = 모델 X·Y. 수직면: x = 선 시작점에서 선 방향 거리, y = 높이 */
export function planeFrame(plane: WorkPlane): Frame {
  if ('z' in plane) return { o: [0, 0, plane.z], u: [1, 0, 0], v: [0, 1, 0], w: Z };
  const [a, b] = plane.line;
  const u = unit([b[0] - a[0], b[1] - a[1], 0]);
  return { o: [a[0], a[1], 0], u, v: Z, w: cross3(u, Z) };
}

export const toWorld = (f: Frame, p: readonly number[], w = 0): Vec3 => add(add(add(f.o, scale(f.u, p[0]!)), scale(f.v, p[1]!)), scale(f.w, w));

/** 3D 점을 면에 수직으로 내린 평면 좌표 */
export function toLocal(f: Frame, p: Vec3): Point2 {
  const d: Vec3 = [p[0] - f.o[0], p[1] - f.o[1], p[2] - f.o[2]];
  return [dot3(d, f.u), dot3(d, f.v)];
}

/** 평면 방향(벡터) → 3D */
export const dirToWorld = (f: Frame, d: Point2): Vec3 => add(scale(f.u, d[0]), scale(f.v, d[1]));

/** 경로의 계산 형식 (열린 경로의 마지막 점은 벌지 없음) */
export const pathLoop = (path: SweepPath): Loop => profileToLoop({ outer: path.points, ...(path.arcs ? { arcs: path.arcs } : {}) });

/** 변 a → b(벌지)의 시작 방향 (단위) */
export function startDir(a: readonly number[], b: readonly number[], bulge: number): Point2 {
  const ang = Math.atan2(b[1]! - a[1]!, b[0]! - a[0]!) - 2 * Math.atan(bulge);
  return [Math.cos(ang), Math.sin(ang)];
}

/** 스윕 진행 방향 T와 경로면 법선 N에서 단면 좌표계: x = 진행 방향의 오른쪽(수평), y = 위 */
function profileFrame(o: Vec3, T: Vec3, N: Vec3): Frame {
  // 곧장 위·아래로 가는 경로는 "오른쪽"이 없어서 경로면 법선을 x로
  const u = Math.abs(T[2]) > 1 - 1e-9 ? N : unit(cross3(T, Z));
  return { o, u, v: cross3(u, T), w: scale(T, -1) };
}

/** 스윕 단면을 그리는 면: 경로 시작점에서 경로에 수직, 원점 = 경로 */
export function sweepProfileFrame(plane: WorkPlane, path: SweepPath): Frame {
  const f = planeFrame(plane);
  const l = pathLoop(path);
  return profileFrame(toWorld(f, l[0]!), dirToWorld(f, startDir(l[0]!, l[1]!, bulgeOf(l[0]!))), f.w);
}

/**
 * 같은 단면을 경로 위 다른 점(진행 방향 T2)으로 옮긴 좌표계. 단면은 경로면에 대해 돌지 않으므로
 * (진행 방향 × 법선, 법선) 성분을 그대로 옮긴다.
 */
export function carryFrame(from: Frame, N: Vec3, o2: Vec3, T2: Vec3): Frame {
  const T1 = scale(from.w, -1);
  const r1 = cross3(T1, N);
  const r2 = cross3(T2, N);
  const move = (d: Vec3): Vec3 => add(scale(r2, dot3(d, r1)), scale(N, dot3(d, N)));
  return { o: o2, u: move(from.u), v: move(from.v), w: scale(T2, -1) };
}

/** 점 p를 축(점 a, 단위 방향 d) 둘레로 ang(rad)만큼 돌림 */
export function rotateDir(p: Vec3, d: Vec3, ang: number): Vec3 {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return add(add(scale(p, c), scale(cross3(d, p), s)), scale(d, dot3(d, p) * (1 - c)));
}
export const rotatePoint = (p: Vec3, a: Vec3, d: Vec3, ang: number): Vec3 => add(a, rotateDir([p[0] - a[0], p[1] - a[1], p[2] - a[2]], d, ang));
