// 작업면을 기존 모델의 면 위에 잡기 (결정사항 2026-12-24). 평평한 면(경사면 포함)이나 참조 평면의 선에 마우스를 올리고 클릭한다.
import * as THREE from 'three';
import { planarFace, type PlanarFace } from '../geometry/planarFace';
import { planeThrough, type Vec3 } from '../geometry/workPlane';
import { t } from '../i18n';
import type { RefPlane, WorkPlane } from '../model/types';
import { addSegmentsHighlight } from './highlight';
import type { Viewport } from './viewport';

export interface FacePickerHost {
  readonly vp: Viewport;
  toast(msg: string): void;
  meshes(): THREE.Mesh[];
  /** 링크 파일의 면이면 그 물체의 삼각형들 (절대 좌표) */
  faceData?(mesh: THREE.Mesh, faceIndex: number): { pos: ArrayLike<number>; tri: number } | null;
  /** 그 메시의 정확한 모서리 점들 (절대 좌표) */
  exactPoints(mesh: THREE.Mesh): Vec3[];
  /** 메시로는 평평해 보이지만 호로 된 옆면인가 */
  onArc(mesh: THREE.Mesh, p: Vec3, normal: Vec3): boolean;
  refPlaneAt(ev: { clientX: number; clientY: number }): RefPlane | null;
  hoverRef(r: RefPlane | null): void;
  /** 고른 면 (절대 좌표) */
  face(plane: WorkPlane, pts: readonly Vec3[], normal: Vec3): void;
  ref(r: RefPlane): void;
  cancel(): void;
  changed(): void;
}

const BLUE = 0x1f6fd1;

export class FacePicker {
  readonly op = 'pickFace' as const;
  private readonly group = new THREE.Group();
  private hover: { mesh: THREE.Mesh; tri: number; face: PlanarFace | null } | null = null;
  private refHover: RefPlane | null = null;

  constructor(private readonly host: FacePickerHost) {
    host.vp.scene.add(this.group);
  }

  get label(): string {
    return t('op.workPlane');
  }

  hint(): string {
    return t(this.hover && !this.hover.face ? 'hint.pickFace.curved' : 'hint.pickFace');
  }

  dispose(): void {
    this.clear();
    this.host.hoverRef(null);
    this.host.vp.scene.remove(this.group);
    this.host.vp.requestRender();
  }

  pointerMove(ev: PointerEvent): void {
    const ref = this.host.refPlaneAt(ev);
    if (ref !== this.refHover) {
      this.refHover = ref;
      this.host.hoverRef(ref);
    }
    const hit = ref ? undefined : this.host.vp.intersect(ev, this.host.meshes());
    const mesh = hit?.object as THREE.Mesh | undefined;
    const tri = hit?.faceIndex ?? -1;
    if (mesh === this.hover?.mesh && tri === (this.hover?.tri ?? -1)) return;
    const before = this.hover?.face;
    this.hover = mesh && hit ? { mesh, tri, face: this.find(mesh, tri, hit.point) } : null;
    if (before === this.hover?.face && before !== null) return;
    this.redraw();
    this.host.changed();
  }

  private find(mesh: THREE.Mesh, tri: number, at: THREE.Vector3): PlanarFace | null {
    // 같은 면 안에서 움직이는 동안은 다시 찾지 않는다
    const h = this.hover;
    if (h?.face && h.mesh === mesh && h.face.has(tri)) return h.face;
    const far = this.host.faceData?.(mesh, tri);
    if (far) {
      const r = planarFace({ pos: far.pos, index: null, normals: null, offset: [0, 0, 0] }, far.tri, []);
      return r && { ...r, has: (t) => t === tri };
    }
    const g = mesh.geometry;
    const o = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    const f = planarFace(
      { pos: g.getAttribute('position').array, index: g.getIndex()?.array ?? null, normals: g.getAttribute('normal')?.array ?? null, offset: [o.x, o.y, o.z] },
      tri,
      this.host.exactPoints(mesh),
    );
    return f && !this.host.onArc(mesh, [at.x, at.y, at.z], f.normal) ? f : null;
  }

  pointerDown(ev: PointerEvent): void {
    this.pointerMove(ev);
    if (this.refHover) return this.host.ref(this.refHover);
    if (!this.hover) return this.host.toast(t('msg.pickFaceNone'));
    const { face } = this.hover;
    if (!face) return this.host.toast(t('msg.pickFaceCurved'));
    this.host.face(planeThrough(face.pts, face.normal), face.pts, face.normal);
  }

  cancelStep(): void {
    this.host.cancel();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape') return false;
    this.cancelStep();
    return true;
  }

  private clear(): void {
    for (const c of this.group.children.slice()) {
      this.group.remove(c);
      const o = c as THREE.Mesh;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  redraw(): void {
    this.clear();
    const f = this.hover?.face;
    if (f) {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(f.tris, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: BLUE, transparent: true, opacity: 0.3, depthTest: false, side: THREE.DoubleSide }));
      m.renderOrder = 20;
      this.group.add(m);
      addSegmentsHighlight(this.group, f.border, 'hover', this.host.vp);
    }
    this.host.vp.requestRender();
  }
}
