// 링크 파일을 놓는 변환: 파일 좌표 → 모델 좌표 (mm)
import * as THREE from 'three';
import type { Vec3 } from '../geometry/workPlane';
import type { Underlay } from '../model/types';
import type { UnderlayGeometry } from './types';

export type Placement = Pick<Underlay, 'base' | 'origin' | 'unit' | 'angle' | 'upright'>;

/** relative면 기준점(base)에서 잰 좌표를 받는다 (화면 버퍼는 32비트라 큰 좌표를 그대로 넣지 않는다) */
export function placeMatrix(u: Placement, levelZ: number, relative = false): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeTranslation(u.origin[0], u.origin[1], u.origin[2] + levelZ);
  if (u.angle) {
    // 90°의 배수는 딱 떨어지게
    const q = u.angle % 90 === 0 ? [[1, 0], [0, 1], [-1, 0], [0, -1]][u.angle / 90]! : [Math.cos((u.angle * Math.PI) / 180), Math.sin((u.angle * Math.PI) / 180)];
    m.multiply(new THREE.Matrix4().set(q[0]!, -q[1]!, 0, 0, q[1]!, q[0]!, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
  }
  if (u.upright) m.multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1));
  m.multiply(new THREE.Matrix4().makeScale(u.unit, u.unit, u.unit));
  return relative ? m : m.multiply(new THREE.Matrix4().makeTranslation(-u.base[0], -u.base[1], -u.base[2]));
}

/** 이보다 멀리 있는 도면은 가운데를 기준점으로 옮겨 놓는다 (측량 좌표로 그린 도면) */
const FAR_MM = 1_000_000;

/** 새로 걸 때의 기준점: 원점 근처의 도면은 원점끼리 맞추고, 멀면 도면 가운데(가운뎃값, 튀는 객체에 끌려가지 않게) */
export function defaultBase(g: UnderlayGeometry, unit: number): Vec3 {
  const n = g.arc.length;
  if (!n) return [0, 0, 0];
  const mid = (ax: number) => {
    const v = Float64Array.from({ length: n }, (_, i) => g.edges[i * 9 + ax]!).sort();
    return v[n >> 1]!;
  };
  const c: Vec3 = [mid(0), mid(1), g.solid ? mid(2) : 0];
  return Math.hypot(...c) * unit > FAR_MM ? [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])] : [0, 0, 0];
}
