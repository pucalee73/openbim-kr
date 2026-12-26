// 투시 카메라의 셈 (결정사항 2026-12-26 (10)). 렌즈 = 35 mm 필름(36 × 24)에 견준 초점거리.
import type { Point3 } from '../model/types';

export const EYE_HEIGHT = 1600;
export const DEFAULT_LENS = 28;
export const LENSES = [24, 28, 35, 50] as const;
export const LENS_RANGE = [10, 200] as const;
/** 수직선 세우기를 쓸 수 있는 올려다보기·내려다보기 각도 (이보다 가파르면 그림이 너무 늘어난다) */
export const UPRIGHT_MAX = (60 * Math.PI) / 180;

/** 가로 화각 (도) */
export const fieldOfView = (lens: number): number => (2 * Math.atan(18 / lens) * 180) / Math.PI;

/** 화면 높이 절반의 기울기. 36 × 24 틀이 화면 안에 다 들어오게: 넓은 화면은 높이를, 좁은 화면은 폭을 맞춘다 */
export const halfTan = (lens: number, aspect: number): number => (aspect >= 1.5 ? 12 / lens : 18 / lens / aspect);

/** 눈과 볼 곳 → 볼 곳에서 눈을 보는 방향과 거리 */
export function polar(eye: Point3, target: Point3): { theta: number; phi: number; dist: number } {
  const [x, y, z] = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
  const dist = Math.hypot(x, y, z);
  return { theta: Math.hypot(x, y) < 1e-9 ? -Math.PI / 2 : Math.atan2(y, x), phi: Math.asin(Math.min(1, Math.max(-1, z / (dist || 1)))), dist };
}
