// 단면 상자 (레빗 "단면 상자", STEP 02 작업 11).
//
// - 뷰 설정이다: 모델이 아니라 이 뷰의 상태. 모델을 바꾸지 않으니 실행 취소 대상도 아니다.
// - 자르기: 상자 면 6개를 three.js 클리핑 평면으로 요소 재질에 건다(모델·레시피는 그대로).
// - 잘린 면 채움(캡): 스텐실 — 평면마다 요소의 뒷면은 +1, 앞면은 −1로 세고, 0이 아닌 곳(솔리드 안)에 그 평면을 단색으로 그린다.
//   정확한 단면 형상(단면도)은 나중에 OCCT로 뽑는다.
// - 고르기: 테두리 선을 클릭(화면 거리 7px 안). 마우스를 올리면 연한 파란 강조, 고르면 진한 파란 강조(레빗처럼).
// - 크기 조정: 고른 상자의 면 그립(요소 면 그립과 같은 코드). 상자 = 직사각형 프로파일 + 바닥 Z + 높이.
import * as THREE from 'three';
import { addSegmentsHighlight } from './highlight';
import type { ExtrusionShape } from './modelView';
import type { Viewport } from './viewport';

const FRAME_COLOR = 0xe8731a;
const CAP_COLOR = 0x8d969e;

/** 테두리 선 고르기 허용 거리 (화면 px) */
const PICK_PX = 7;

/** 뷰가 정하는 자르기 상태: 끔 / 3D 단면 상자 / 평면도 뷰 범위(위·아래만) */
export type ClipState = { readonly kind: 'off' } | { readonly kind: 'box'; readonly box: THREE.Box3 } | { readonly kind: 'plan'; readonly z0: number; readonly z1: number };

/** 평면도 뷰 범위의 가로 크기 (사실상 무한) */
const PLAN_XY = 1e7;
const PLAN_DEPTH_EPS = 1;

export class SectionBox {
  enabled = false;
  /** 평면도 뷰 범위로 쓰는 중 (테두리·고르기·그립 없음) */
  planMode = false;
  /** 골랐는가 (그립·진한 강조) */
  selected = false;
  /** 마우스가 테두리 위에 있는가 (연한 강조) */
  hovered = false;
  private readonly hl = new THREE.Group();
  private edges: number[] = [];
  readonly box = new THREE.Box3();
  /** 안쪽을 남기는 평면 6개: x ≥ min, x ≤ max, y ≥ min, y ≤ max, z ≥ min, z ≤ max */
  readonly planes: THREE.Plane[] = [
    new THREE.Plane(new THREE.Vector3(1, 0, 0), 0),
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
    new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
    new THREE.Plane(new THREE.Vector3(0, -1, 0), 0),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), 0),
  ];
  private readonly frame: THREE.LineSegments;
  private readonly caps = new THREE.Group();
  private readonly capMats: THREE.MeshBasicMaterial[] = [];
  private readonly capPlanes: THREE.Mesh[] = [];

  constructor(private readonly vp: Viewport) {
    this.frame = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: FRAME_COLOR, dashSize: 120, gapSize: 80, depthTest: false, transparent: true, opacity: 0.9 }));
    this.frame.renderOrder = 20;
    this.frame.visible = false;
    vp.scene.add(this.frame, this.caps, this.hl);
    // 평면마다 캡 (다른 다섯 평면으로 잘라 상자 면 크기에 맞춤)
    this.planes.forEach((plane, i) => {
      const mat = new THREE.MeshBasicMaterial({
        color: CAP_COLOR,
        side: THREE.DoubleSide,
        clippingPlanes: this.planes.filter((_, j) => j !== i),
        stencilWrite: true,
        stencilRef: 0,
        stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ReplaceStencilOp,
        stencilZFail: THREE.ReplaceStencilOp,
        stencilZPass: THREE.ReplaceStencilOp,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      m.renderOrder = i * 3 + 2.5;
      // 다음 평면의 셈이 섞이지 않게 캡을 그린 뒤 스텐실을 비운다
      m.onAfterRender = (renderer) => renderer.clearStencil();
      m.userData.plane = plane;
      this.capMats.push(mat);
      this.capPlanes.push(m);
    });
  }

  /** 켜기·끄기. 처음 켤 때(또는 fit이면) 모델을 감싸는 크기로 */
  setEnabled(on: boolean, fit?: THREE.Box3): void {
    this.enabled = on;
    if (on && fit && !fit.isEmpty()) this.setBox(fit.clone().expandByScalar(Math.max(200, fit.getSize(new THREE.Vector3()).length() * 0.02)));
    this.vp.clipBox = on ? this.box : null;
    this.frame.visible = on;
    this.caps.visible = on;
    if (!on) this.selected = this.hovered = false;
    this.updateLook();
  }

  select(on: boolean): void {
    if (this.selected === on) return;
    this.selected = on && this.enabled;
    this.updateLook();
  }

  /** 마우스 위치로 강조. 바뀌었으면 true */
  hover(ev: { clientX: number; clientY: number } | null): boolean {
    const h = !!ev && this.hitTest(ev);
    if (h === this.hovered) return false;
    this.hovered = h;
    this.updateLook();
    return true;
  }

  /**
   * 뷰 상태 적용(같으면 아무것도 안 함). 켜짐·꺼짐이 바뀌었으면 true — 그때 요소 클리핑·캡을 다시 건다
   */
  apply(s: ClipState): boolean {
    const was = this.enabled;
    if (s.kind === 'off') {
      if (was) this.setEnabled(false);
      this.planMode = false;
      return was;
    }
    // 평면도: 뷰 깊이 면은 1 mm 아래로 — 뷰 깊이에 딱 놓인 바닥 윗면이 보이게(겹친 면 깜빡임 없이)
    const box =
      s.kind === 'box' ? s.box : new THREE.Box3(new THREE.Vector3(-PLAN_XY, -PLAN_XY, s.z0 - PLAN_DEPTH_EPS), new THREE.Vector3(PLAN_XY, PLAN_XY, s.z1));
    const modeChanged = this.planMode !== (s.kind === 'plan');
    this.planMode = s.kind === 'plan';
    if (!this.box.equals(box) || !was || modeChanged) {
      this.enabled = true;
      this.vp.clipBox = this.box;
      this.setBox(box);
      this.frame.visible = !this.planMode;
      this.caps.visible = true;
      if (this.planMode) this.selected = this.hovered = false;
      this.updateLook();
    }
    return !was || modeChanged;
  }

  /** 테두리 선 위인가 (화면 거리) */
  hitTest(ev: { clientX: number; clientY: number }): boolean {
    if (!this.enabled || this.planMode) return false;
    const r = this.vp.canvas.getBoundingClientRect();
    const px = ev.clientX - r.left;
    const py = ev.clientY - r.top;
    const e = this.edges;
    for (let i = 0; i < e.length; i += 6) {
      const a = this.vp.toScreen(e[i]!, e[i + 1]!, e[i + 2]!);
      const b = this.vp.toScreen(e[i + 3]!, e[i + 4]!, e[i + 5]!);
      if (segDist(px, py, a.x, a.y, b.x, b.y) <= PICK_PX) return true;
    }
    return false;
  }

  /** 보통 = 주황 점선, 올림 = 연한 파란 강조, 고름 = 진한 파란 강조 */
  private updateLook(): void {
    for (const c of this.hl.children.slice()) {
      this.hl.remove(c);
      (c as THREE.Mesh).geometry.dispose();
      ((c as THREE.Mesh).material as THREE.Material).dispose();
    }
    if (this.enabled && (this.selected || this.hovered)) addSegmentsHighlight(this.hl, this.edges, this.selected ? 'picked' : 'hover', this.vp);
    this.vp.requestRender();
  }

  setBox(b: THREE.Box3): void {
    this.box.copy(b);
    const { min, max } = b;
    this.planes[0]!.constant = -min.x;
    this.planes[1]!.constant = max.x;
    this.planes[2]!.constant = -min.y;
    this.planes[3]!.constant = max.y;
    this.planes[4]!.constant = -min.z;
    this.planes[5]!.constant = max.z;
    // 테두리 (점선 상자)
    const c = [
      [min.x, min.y], [max.x, min.y], [max.x, max.y], [min.x, max.y],
    ] as const;
    const pts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a = c[i]!;
      const d = c[(i + 1) % 4]!;
      pts.push(a[0], a[1], min.z, d[0], d[1], min.z, a[0], a[1], max.z, d[0], d[1], max.z, a[0], a[1], min.z, a[0], a[1], max.z);
    }
    this.frame.geometry.dispose();
    this.frame.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.frame.computeLineDistances();
    this.edges = pts;
    this.updateLook();
    // 캡 평면: 상자 면 위치·크기
    const size = b.getSize(new THREE.Vector3()).length() * 2 + 1000;
    const center = b.getCenter(new THREE.Vector3());
    this.capPlanes.forEach((m) => {
      const plane = m.userData.plane as THREE.Plane;
      plane.projectPoint(center, m.position);
      m.lookAt(m.position.clone().sub(plane.normal));
      m.scale.set(size, size, 1);
    });
    this.vp.requestRender();
  }

  /** 그립용: 상자 = 직사각형 프로파일(반시계) + 바닥 Z + 높이 */
  shape(): ExtrusionShape {
    const { min, max } = this.box;
    return { loop: [[min.x, min.y], [max.x, min.y], [max.x, max.y], [min.x, max.y]], holes: [], baseZ: min.z, height: max.z - min.z };
  }

  setFromShape(s: ExtrusionShape): boolean {
    const xs = s.loop.map((v) => v[0]);
    const ys = s.loop.map((v) => v[1]);
    const b = new THREE.Box3(new THREE.Vector3(Math.min(...xs), Math.min(...ys), s.baseZ), new THREE.Vector3(Math.max(...xs), Math.max(...ys), s.baseZ + s.height));
    const size = b.getSize(new THREE.Vector3());
    if (size.x < 1 || size.y < 1 || size.z < 1) return false;
    this.setBox(b);
    return true;
  }

  /**
   * 잘린 면 채움을 요소 메시에 맞춰 다시 만든다 (메시가 바뀔 때마다).
   * 평면 i마다: 요소 뒷면 +1 / 앞면 −1 (평면 i로만 자름) → 캡은 스텐실 ≠ 0인 곳
   */
  rebuildCaps(meshes: readonly THREE.Mesh[]): void {
    for (const c of this.caps.children.slice()) {
      this.caps.remove(c);
      if (!this.capPlanes.includes(c as THREE.Mesh)) (c as THREE.Mesh).material && ((c as THREE.Mesh).material as THREE.Material).dispose();
    }
    if (!this.enabled) return;
    this.planes.forEach((plane, i) => {
      // 평면도는 절단면(위)만 채운다 — 레빗처럼 뷰 깊이 면은 채우지 않음
      if (this.planMode && i !== 5) return;
      const back = stencilMat(plane, THREE.BackSide, THREE.IncrementWrapStencilOp);
      const front = stencilMat(plane, THREE.FrontSide, THREE.DecrementWrapStencilOp);
      for (const mesh of meshes) {
        mesh.updateWorldMatrix(true, false);
        for (const [mat, k] of [[back, 0], [front, 1]] as const) {
          const s = new THREE.Mesh(mesh.geometry, mat);
          s.matrixAutoUpdate = false;
          s.matrix.copy(mesh.matrixWorld);
          s.renderOrder = i * 3 + 1 + k * 0.1;
          this.caps.add(s);
        }
      }
      this.caps.add(this.capPlanes[i]!);
    });
    this.vp.requestRender();
  }
}

function stencilMat(plane: THREE.Plane, side: THREE.Side, op: THREE.StencilOp): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    side,
    clippingPlanes: [plane],
    depthWrite: false,
    depthTest: false,
    colorWrite: false,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilFail: op,
    stencilZFail: op,
    stencilZPass: op,
  });
}

/** 점과 선분 사이 거리 (화면) */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const L = dx * dx + dy * dy;
  const k = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
}
