// 벽 요소가 아닌 솔리드(모델 인플레이스로 만든 벽 등)에서 문·창이 설 자리: 화면의 면을 재서 방향과 두께를 읽는다.
import * as THREE from 'three';
import type { Point2 } from '../../model/types';

export interface FreeSpot {
  /** 두께의 가운데 */
  readonly at: Point2;
  /** 두께 방향 (단위 벡터) */
  readonly y: Point2;
  readonly thickness: number;
}

/** 이보다 두꺼우면 벽으로 보지 않는다 */
const MAX_THICKNESS = 1500;
/** 이보다 넓으면 뚫어 둔 자리로 보지 않는다 */
const MAX_HOLE = 8000;

interface Span {
  readonly dir: Point2;
  readonly plus: number;
  readonly minus: number;
}

const caster = new THREE.Raycaster();
type P3 = readonly [number, number, number];

/** 한 점에서 마주 보는 두 면까지의 거리가 가장 짧은 방향. inside = 솔리드 안의 점, 아니면 빈 곳의 점 */
function narrowest(p: P3, meshes: readonly THREE.Object3D[], inside: boolean): Span | null {
  const hit = (d: Point2) => {
    caster.set(new THREE.Vector3(...p), new THREE.Vector3(d[0], d[1], 0));
    const h = caster.intersectObjects(meshes as THREE.Object3D[], false)[0];
    if (!h?.face) return null;
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    // 안에서 나가는 면은 바깥을, 밖에서 들어가는 면은 이쪽을 본다
    return (n.x * d[0] + n.y * d[1] > 0) === inside ? { t: h.distance, n } : null;
  };
  const span = (d: Point2) => {
    const [a, b] = [hit(d), hit([-d[0], -d[1]])];
    return a && b ? { dir: d, plus: a.t, minus: b.t, n: a.n } : null;
  };
  let best: ReturnType<typeof span> = null;
  for (let k = 0; k < 12; k++) {
    const s = span([Math.cos((k * Math.PI) / 12), Math.sin((k * Math.PI) / 12)]);
    if (s && (!best || s.plus + s.minus < best.plus + best.minus)) best = s;
  }
  if (!best) return null;
  // 면에 똑바로
  const len = Math.hypot(best.n.x, best.n.y);
  return (len > 0.5 && span([best.n.x / len, best.n.y / len])) || best;
}

const wallAt = (p: P3, meshes: readonly THREE.Object3D[]): FreeSpot | null => {
  const s = narrowest(p, meshes, true);
  if (!s || s.plus + s.minus > MAX_THICKNESS || s.plus + s.minus < 1) return null;
  const k = (s.plus - s.minus) / 2;
  return { at: [p[0] + s.dir[0] * k, p[1] + s.dir[1] * k], y: s.dir, thickness: s.plus + s.minus };
};

/** 빈 곳의 점이 벽을 뚫어 둔 자리 안이면 그 가운데 */
const holeAt = (p: P3, meshes: readonly THREE.Object3D[]): FreeSpot | null => {
  const s = narrowest(p, meshes, false);
  if (!s || s.plus + s.minus > MAX_HOLE) return null;
  const jamb = wallAt([p[0] + s.dir[0] * (s.plus + 1), p[1] + s.dir[1] * (s.plus + 1), p[2]], meshes);
  // 마주 보는 두 벽 사이(방)가 아니라 한 벽의 양 옆면이어야 한다
  if (!jamb || Math.abs(jamb.y[0] * s.dir[0] + jamb.y[1] * s.dir[1]) > 0.1) return null;
  const k = (s.plus - s.minus) / 2;
  const mid: Point2 = [p[0] + s.dir[0] * k, p[1] + s.dir[1] * k];
  const off = (jamb.at[0] - mid[0]) * jamb.y[0] + (jamb.at[1] - mid[1]) * jamb.y[1];
  return { ...jamb, at: [mid[0] + jamb.y[0] * off, mid[1] + jamb.y[1] * off] };
};

/** 재질을 함께 쓰므로 재는 동안만 뒷면도 맞힌다 */
function bothSides<T>(meshes: readonly THREE.Object3D[], f: () => T): T {
  const sides = new Map<THREE.Material, THREE.Side>();
  for (const o of meshes) for (const m of [(o as THREE.Mesh).material].flat()) if (m && !sides.has(m)) sides.set(m, m.side), (m.side = THREE.DoubleSide);
  try {
    return f();
  } finally {
    for (const [m, side] of sides) m.side = side;
  }
}

/** 평면도에서: 그 점이 솔리드 안이면 그 벽, 뚫어 둔 자리면 그 가운데 */
export const freeSpotInPlan = (p: P3, meshes: readonly THREE.Object3D[]): FreeSpot | null => bothSides(meshes, () => wallAt(p, meshes) ?? holeAt(p, meshes));

/** 3D에서 맞힌 면으로. 뚫어 둔 자리의 옆면이면 그 가운데. 보는 쪽(eye)이 실외 */
export function freeSpotOnFace(hit: THREE.Intersection, eye: THREE.Vector3, meshes: readonly THREE.Object3D[]): FreeSpot | null {
  if (!hit.face) return null;
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  const step = (k: number): P3 => [hit.point.x + n.x * k, hit.point.y + n.y * k, hit.point.z + n.z * k];
  return bothSides(meshes, () => {
    const wall = wallAt(step(-1), meshes);
    if (!wall) return null;
    const side = Math.abs(n.z) < 0.5 && Math.abs(n.x * wall.y[0] + n.y * wall.y[1]) < 0.3;
    const s = (side && holeAt(step(1), meshes)) || wall;
    const toEye = (eye.x - s.at[0]) * s.y[0] + (eye.y - s.at[1]) * s.y[1];
    return toEye < 0 ? { ...s, y: [-s.y[0], -s.y[1]] } : s;
  });
}
