// 레벨 면이 아닌 작업면(수직면, 스윕 단면)에 스케치하기 위한 좌표 어댑터 (결정사항 2026-12-22).
// 스케치·이동 도구는 뷰포트와 오버레이로만 화면과 만난다. 그 둘을 "면 좌표(x, y, 면에서 높이)"로 말하게 감싸면
// 도구는 고칠 것 없이 어느 면에서나 그대로 동작한다.
import * as THREE from 'three';
import { toWorld, type Frame, type Vec3 } from '../geometry/workPlane';
import type { Point2 } from '../model/types';
import type { LabelSpec, Overlays, SnapMark } from './overlays';
import type { Viewport } from './viewport';

export class PlaneSpace {
  /** 면 좌표로 그리는 것들이 들어가는 묶음 */
  readonly group = new THREE.Group();
  readonly vp: Viewport;
  readonly overlays: Overlays;

  constructor(
    private readonly real: Viewport,
    overlays: Overlays,
    /** 절대 좌표 */
    readonly frame: Frame,
  ) {
    const v3 = (p: Vec3) => new THREE.Vector3(...p);
    const m = new THREE.Matrix4().makeBasis(v3(frame.u), v3(frame.v), v3(frame.w)).setPosition(v3(frame.o));
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(m);
    real.scene.add(this.group);

    const inverse = m.clone().invert();
    const normal = v3(frame.w);
    // 나머지 기능(카메라, 화면 크기, 훅)은 원래 뷰포트의 것을 그대로 물려받는다
    this.vp = Object.create(real, {
      scene: { value: this.group },
      requestRender: { value: () => real.requestRender() },
      toScreen: { value: (x: number, y: number, z = 0) => real.toScreen(...toWorld(frame, [x, y], z)) },
      planePoint: {
        value: (ev: { clientX: number; clientY: number }, z: number) => {
          const ray = real.ray(ev);
          if (Math.abs(ray.direction.dot(normal)) < 0.02) return null;
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, v3(toWorld(frame, [0, 0], z)));
          const p = ray.intersectPlane(plane, new THREE.Vector3());
          return p ? p.applyMatrix4(inverse) : null;
        },
      },
    }) as Viewport;

    const label = (l: LabelSpec): LabelSpec => {
      const [x, y, z] = toWorld(frame, [l.x, l.y], l.z ?? 0);
      return { ...l, x, y, z };
    };
    const snap = (s: readonly [number, number, number] | null) => (s ? toWorld(frame, [s[0], s[1]], s[2]) : null);
    this.overlays = Object.create(overlays, {
      set: { value: (labels: readonly LabelSpec[], s?: readonly [number, number, number] | null, mark?: SnapMark) => (s === undefined ? overlays.set(labels.map(label)) : overlays.set(labels.map(label), snap(s), mark)) },
      setSnap: { value: (s: readonly [number, number, number] | null) => overlays.setSnap(snap(s)) },
      clear: { value: () => overlays.clear() },
    }) as Overlays;
  }

  /** 참고선 (점선) */
  guide(points: readonly Point2[], color: number, dash: number): void {
    const g = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(p[0], p[1], 0)));
    const l = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color, dashSize: dash, gapSize: dash * 0.6, depthTest: false, transparent: true, opacity: 0.8 }));
    l.computeLineDistances();
    l.renderOrder = 8;
    this.group.add(l);
  }

  dispose(): void {
    this.real.scene.remove(this.group);
    this.group.traverse((o) => {
      const l = o as THREE.LineSegments;
      l.geometry?.dispose();
      (l.material as THREE.Material | undefined)?.dispose();
    });
    this.real.requestRender();
  }
}

/** 면을 정면으로 보는 카메라 각도 (면의 y가 화면 위) */
export function facingAngles(f: Frame): { theta: number; phi: number } {
  const wz = Math.max(-1, Math.min(1, f.w[2]));
  if (Math.abs(wz) > 1 - 1e-6) {
    const s = -Math.sign(wz);
    return { theta: Math.atan2(s * f.v[1], s * f.v[0]), phi: Math.sign(wz) * (Math.PI / 2 - 1e-4) };
  }
  return { theta: Math.atan2(f.w[1], f.w[0]), phi: Math.asin(wz) };
}
