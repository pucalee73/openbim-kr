// 모델 → three.js 메시. 저장소 이벤트의 "다시 계산할 요소"만 새로 만든다.
// 그립 드래그 같은 미리보기는 모델을 바꾸지 않고 메시만 임시로 바꾼다(놓을 때 명령 1회).
import * as THREE from 'three';
import type { GlobalId } from '../model/globalId';
import { profileHoleLoops, profileToLoop, tessellateLoop, type Loop } from '../model/profile';
import type { ModelStore } from '../model/store';
import type { Element } from '../model/types';
import type { Viewport } from './viewport';

/** 화면에 그릴 익스트루전 형상 (절대 좌표) */
export interface ExtrusionShape {
  readonly loop: Loop;
  /** 구멍 (반시계). 면 그립은 바깥 경계만 바꾸고 구멍은 그대로 둔다 */
  readonly holes: readonly Loop[];
  /** 아래면 절대 Z (mm) */
  readonly baseZ: number;
  readonly height: number;
}

const COLOR = 0xd6d6d6;
const COLOR_SELECTED = 0xa9c8f5;
const edgeMat = new THREE.LineBasicMaterial({ color: 0x1e2328 });
const edgeMatSelected = new THREE.LineBasicMaterial({ color: 0x1f6fd1 });

export class ModelView {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<GlobalId, THREE.Mesh>();
  private selected = new Set<GlobalId>();
  /** 이동·복사·대칭 미리보기 (모서리만) */
  private readonly ghostGroup = new THREE.Group();

  constructor(
    private readonly vp: Viewport,
    private readonly store: ModelStore,
  ) {
    vp.scene.add(this.group);
    vp.scene.add(this.ghostGroup);
    store.subscribe((ev) => {
      for (const id of ev.affected.removed) this.drop(id);
      for (const id of ev.affected.regenerate) this.rebuild(id);
      vp.requestRender();
    });
    for (const el of store.query().all('element')) this.rebuild(el.id);
  }

  /** 요소의 현재 형상 (모델 기준) */
  shapeOf(id: GlobalId): ExtrusionShape | null {
    const q = this.store.query();
    const el = q.get(id, 'element');
    if (!el) return null;
    return elementShape(el, q.baseZ(el, this.store.registry), Number(this.store.registry.valueOf(el.params, 'height')));
  }

  private drop(id: GlobalId): void {
    const m = this.meshes.get(id);
    if (!m) return;
    this.group.remove(m);
    dispose(m);
    this.meshes.delete(id);
  }

  private rebuild(id: GlobalId): void {
    const shape = this.shapeOf(id);
    this.drop(id);
    if (!shape) return;
    this.put(id, shape);
  }

  private put(id: GlobalId, shape: ExtrusionShape): void {
    const m = buildMesh(shape);
    m.userData.id = id;
    this.meshes.set(id, m);
    this.group.add(m);
    this.applyLook(id);
  }

  /** 미리보기: 모델은 그대로 두고 메시만 바꾼다. null이면 모델대로 되돌림 */
  preview(id: GlobalId, shape: ExtrusionShape | null): void {
    this.drop(id);
    const s = shape ?? this.shapeOf(id);
    if (s) this.put(id, s);
    this.vp.requestRender();
  }

  setVisible(id: GlobalId, visible: boolean): void {
    const m = this.meshes.get(id);
    if (m) m.visible = visible;
    this.vp.requestRender();
  }

  setSelected(ids: readonly GlobalId[]): void {
    const prev = this.selected;
    this.selected = new Set(ids);
    for (const id of new Set([...prev, ...ids])) this.applyLook(id);
    this.vp.requestRender();
  }

  /** 미리보기 형상들 (모서리를 파란 선으로). null이면 지움 */
  ghost(shapes: readonly ExtrusionShape[] | null): void {
    for (const c of this.ghostGroup.children.slice()) {
      this.ghostGroup.remove(c);
      dispose(c);
    }
    for (const s of shapes ?? []) {
      const m = buildMesh(s);
      const edges = new THREE.LineSegments(
        (m.children[0] as THREE.LineSegments).geometry.clone(),
        new THREE.LineBasicMaterial({ color: 0x1f6fd1, transparent: true, opacity: 0.85, depthTest: false }),
      );
      edges.position.z = s.baseZ;
      edges.renderOrder = 12;
      this.ghostGroup.add(edges);
      dispose(m);
    }
    this.vp.requestRender();
  }

  /** 화면에 보이는 요소들 */
  ids(): GlobalId[] {
    return [...this.meshes.keys()].filter((id) => this.meshes.get(id)!.visible);
  }

  private applyLook(id: GlobalId): void {
    const m = this.meshes.get(id);
    if (!m) return;
    const sel = this.selected.has(id);
    (m.material as THREE.MeshLambertMaterial).color.set(sel ? COLOR_SELECTED : COLOR);
    (m.children[0] as THREE.LineSegments).material = sel ? edgeMatSelected : edgeMat;
  }

  pick(ev: { clientX: number; clientY: number }): GlobalId | null {
    const hit = this.vp.intersect(ev, [...this.meshes.values()].filter((m) => m.visible));
    return hit ? (hit.object.userData.id as GlobalId) : null;
  }

  bounds(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const m of this.meshes.values()) if (m.visible) box.expandByObject(m);
    return box;
  }
}

export function elementShape(el: Element, baseZ: number, height: number): ExtrusionShape {
  return { loop: profileToLoop(el.recipe.profile), holes: profileHoleLoops(el.recipe.profile), baseZ, height };
}

function buildMesh(shape: ExtrusionShape): THREE.Mesh {
  const v2 = (l: Loop) => tessellateLoop(l).map(([x, y]) => new THREE.Vector2(x, y));
  const outline = new THREE.Shape(v2(shape.loop));
  for (const h of shape.holes) outline.holes.push(new THREE.Path(v2(h))); // 방향은 three.js가 맞춘다
  const geo = new THREE.ExtrudeGeometry(outline, { depth: shape.height, bevelEnabled: false, steps: 1 });
  const mat = new THREE.MeshLambertMaterial({ color: COLOR, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.z = shape.baseZ;
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 15), edgeMat));
  return mesh;
}

function dispose(o: THREE.Object3D): void {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | undefined;
    if (mat && mat !== edgeMat && mat !== edgeMatSelected) mat.dispose();
  });
}
