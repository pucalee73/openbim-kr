// 모델 → three.js 메시. 저장소 이벤트의 "다시 계산할 요소"만 새로 만든다.
// 그립 드래그 같은 미리보기는 모델을 바꾸지 않고 메시만 임시로 바꾼다(놓을 때 명령 1회).
// 모델 인플레이스처럼 불리언이 필요한 요소는 형상 커널(OCCT, Worker)의 결과를 기다리는 동안 솔리드 형상들을 그대로 보여 준다.
// 모서리선: 꺾인 모서리만(접선으로 이어진 면 사이는 없음) + 곡면은 보는 방향에 따른 윤곽선(실루엣, 카메라가 바뀌면 다시 계산).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { jobKey, type GeometryKernel, type SolidResult } from '../geometry/kernel';
import { elementForms, isExtrusionSolid, needsKernel } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import { profileHoleLoops, profileToLoop, tessellateLoop, type Loop } from '../model/profile';
import type { ModelStore } from '../model/store';
import type { Profile } from '../model/types';
import type { Viewport } from './viewport';
import type { ModelEdge } from '../geometry/modelEdges';
import type { Vec3 } from '../geometry/workPlane';
import { extrusionEdges, extrusionModelEdges, silhouetteCandidates, silhouetteSegments } from './edgeLines';

/** 화면에 그릴 익스트루전 형상 (절대 좌표) */
export interface ExtrusionShape {
  readonly loop: Loop;
  /** 구멍 (반시계). 면 그립은 바깥 경계만 바꾸고 구멍은 그대로 둔다 */
  readonly holes: readonly Loop[];
  /** 아래면 절대 Z (mm) */
  readonly baseZ: number;
  readonly height: number;
  /** 모델 인플레이스의 보이드 형상 */
  readonly void?: boolean;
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
  /** 커널 결과를 기다리는 요소: 요청한 레시피 키 */
  private readonly pending = new Map<GlobalId, string>();
  /** 커널 결과 (체적 등) — 속성창이 쓴다 */
  private readonly results = new Map<GlobalId, SolidResult>();
  /** 커널 결과가 들어와 화면이 바뀌면 */
  onKernelResult: ((id: GlobalId) => void) | null = null;
  /** 요소 메시가 바뀌면 (단면 상자 캡을 다시 만든다) */
  onMeshesChanged: (() => void) | null = null;
  /** 단면 상자 클리핑 평면 (null = 안 자름) */
  private clip: THREE.Plane[] | null = null;

  constructor(
    private readonly vp: Viewport,
    private readonly store: ModelStore,
    private readonly kernel: GeometryKernel,
  ) {
    vp.scene.add(this.group);
    vp.scene.add(this.ghostGroup);
    store.subscribe((ev) => {
      for (const id of ev.affected.removed) {
        this.drop(id);
        this.pending.delete(id); // 지운 요소의 커널 결과는 버림
        this.results.delete(id);
      }
      for (const id of ev.affected.regenerate) this.rebuild(id);
      vp.requestRender();
      this.onMeshesChanged?.();
    });
    for (const el of store.query().all('element')) this.rebuild(el.id);
    vp.onCamera(() => this.updateSilhouettes());
  }

  private readonly viewDir = new THREE.Vector3();

  /** 곡면 윤곽선을 지금 보는 방향으로 */
  private updateSilhouettes(only?: THREE.Mesh): void {
    this.vp.camera.getWorldDirection(this.viewDir);
    for (const m of only ? [only] : this.meshes.values()) {
      const sil = m.children.find((c) => c.userData.silhouette) as THREE.LineSegments | undefined;
      const cands = m.userData.silCands as Float32Array | undefined;
      if (!sil || !cands?.length) continue;
      sil.geometry.dispose();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(silhouetteSegments(cands, this.viewDir), 3));
      sil.geometry = g;
    }
  }

  /** 일반 익스트루전 요소의 현재 형상 (면 그립·스케치 편집용). 모델 인플레이스는 null — shapesOf를 쓴다 */
  shapeOf(id: GlobalId): ExtrusionShape | null {
    const q = this.store.query();
    const el = q.get(id, 'element');
    if (!el || el.recipe.kind !== 'extrusion') return null;
    return this.shapesOf(id)[0] ?? null;
  }

  /** 요소의 압출 형상들 (절대 Z). 스냅·박스 선택·이동 미리보기·선 선택용. 보이드도 포함(void 표시) */
  shapesOf(id: GlobalId): ExtrusionShape[] {
    const q = this.store.query();
    const el = q.get(id, 'element');
    if (!el) return [];
    const baseZ = q.baseZ(el, this.store.registry);
    return elementForms(el, this.store.registry)
      .filter(isExtrusionSolid)
      .map((f) => formShape(f.profile, baseZ + f.z0, f.z1 - f.z0, f.void));
  }

  /** 회전·스윕이 있어 압출 형상만으로는 모양을 알 수 없는 요소인가 */
  isCurved(id: GlobalId): boolean {
    const el = this.store.query().get(id, 'element');
    return !!el && elementForms(el, this.store.registry).some((f) => !isExtrusionSolid(f));
  }

  /** 화면 메시의 선분 (두 점씩 절대 XYZ). triangles면 삼각형 변, 아니면 모서리(모서리가 없는 구 같은 형상은 삼각형 변) */
  segments(id: GlobalId, triangles = false): Float32Array {
    const m = this.meshes.get(id);
    const pos = m?.geometry.getAttribute('position');
    if (!m || !pos) return new Float32Array();
    const e = (m.children[0] as THREE.LineSegments).geometry.getAttribute('position');
    const out: number[] = [];
    const push = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) => out.push(a.getX(i), a.getY(i), a.getZ(i) + m.position.z);
    if (!triangles && e?.count) for (let i = 0; i < e.count; i++) push(e, i);
    else {
      const idx = m.geometry.getIndex();
      const n = idx ? idx.count : pos.count;
      const at = (i: number) => (idx ? idx.getX(i) : i);
      for (let i = 0; i < n; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) push(pos, at(i + a)), push(pos, at(i + b));
    }
    return new Float32Array(out);
  }

  /** 요소의 실제 모서리 (직선·원호, 절대 좌표). 커널 요소는 계산이 끝난 뒤에만 */
  edgesOf(id: GlobalId): ModelEdge[] {
    const q = this.store.query();
    const el = q.get(id, 'element');
    if (!el || this.meshes.get(id)?.visible === false) return [];
    if (!needsKernel(el)) return this.shapesOf(id).flatMap((s) => extrusionModelEdges(id, s));
    const z = q.baseZ(el, this.store.registry);
    return (this.results.get(id)?.curves ?? []).map((pts) => ({ owner: id, pts: pts.map((p): Vec3 => [p[0], p[1], p[2] + z]) }));
  }

  /** 형상 커널 결과(불리언 요소만). 아직이면 undefined */
  kernelResult(id: GlobalId): SolidResult | undefined {
    return this.results.get(id);
  }

  private drop(id: GlobalId): void {
    const m = this.meshes.get(id);
    if (!m) return;
    this.group.remove(m);
    dispose(m);
    this.meshes.delete(id);
  }

  private rebuild(id: GlobalId): void {
    this.drop(id);
    this.results.delete(id);
    const el = this.store.query().get(id, 'element');
    if (!el) {
      this.pending.delete(id);
      return;
    }
    if (!needsKernel(el)) {
      this.pending.delete(id);
      const shape = this.shapesOf(id)[0];
      if (shape) this.put(id, shape);
      return;
    }
    // 불리언 요소: 결과가 올 때까지 솔리드 형상들을 합쳐 보여 주고, 커널에 계산을 맡긴다
    const shapes = this.shapesOf(id);
    this.putMesh(id, mergedMesh(shapes.filter((s) => !s.void)));
    const job = { forms: elementForms(el, this.store.registry) };
    const key = jobKey(job);
    const baseZ = this.store.query().baseZ(el, this.store.registry);
    this.pending.set(id, key);
    this.kernel.build(job).then(
      (r) => {
        if (this.pending.get(id) !== key) return; // 그사이 바뀜
        this.pending.delete(id);
        this.results.set(id, r);
        const visible = this.meshes.get(id)?.visible ?? true;
        this.drop(id);
        const m = kernelMesh(r);
        m.position.z = baseZ;
        this.putMesh(id, m);
        m.visible = visible;
        this.vp.requestRender();
        this.onKernelResult?.(id);
        this.onMeshesChanged?.();
      },
      (e: unknown) => {
        if (this.pending.get(id) !== key) return;
        this.pending.delete(id);
        console.warn('형상 커널 실패 — 솔리드를 합치지 않은 형상으로 표시', e);
      },
    );
  }

  /** 커널 계산을 기다리는 요소가 있는가 */
  get busy(): boolean {
    return this.pending.size > 0;
  }

  private put(id: GlobalId, shape: ExtrusionShape): void {
    this.putMesh(id, buildMesh(shape));
  }

  private putMesh(id: GlobalId, m: THREE.Mesh): void {
    m.userData.id = id;
    // 곡면 윤곽선 (후보 변은 한 번만 계산)
    const cands = silhouetteCandidates(m.geometry);
    if (cands.length) {
      m.userData.silCands = cands;
      const sil = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMat);
      sil.userData.silhouette = true;
      m.add(sil);
      this.updateSilhouettes(m);
    }
    (m.material as THREE.Material).clippingPlanes = this.clip;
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
  ghost(shapes: readonly ExtrusionShape[] | null, segments: readonly Float32Array[] = []): void {
    for (const c of this.ghostGroup.children.slice()) {
      this.ghostGroup.remove(c);
      dispose(c);
    }
    const add = (g: THREE.BufferGeometry, z: number) => {
      const edges = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1f6fd1, transparent: true, opacity: 0.85, depthTest: false }));
      edges.position.z = z;
      edges.renderOrder = 12;
      this.ghostGroup.add(edges);
    };
    for (const s of shapes ?? []) {
      const m = buildMesh(s);
      add((m.children[0] as THREE.LineSegments).geometry.clone(), s.baseZ);
      dispose(m);
    }
    for (const p of segments) add(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)), 0);
    this.vp.requestRender();
  }

  /** 단면 상자로 자르기 (null = 끄기). 요소 재질과 모서리 재질에 같은 평면을 건다 */
  setClipping(planes: THREE.Plane[] | null): void {
    this.clip = planes;
    for (const m of this.meshes.values()) (m.material as THREE.Material).clippingPlanes = planes;
    edgeMat.clippingPlanes = planes;
    edgeMatSelected.clippingPlanes = planes;
    edgeMat.needsUpdate = edgeMatSelected.needsUpdate = true;
    for (const m of this.meshes.values()) (m.material as THREE.Material).needsUpdate = true;
    this.vp.requestRender();
  }

  /** 보이는 요소 메시 (단면 상자 캡용) */
  visibleMeshes(): THREE.Mesh[] {
    return [...this.meshes.values()].filter((m) => m.visible);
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
    for (const c of m.children) (c as THREE.LineSegments).material = sel ? edgeMatSelected : edgeMat;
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

export function formShape(profile: Profile, baseZ: number, height: number, isVoid = false): ExtrusionShape {
  return { loop: profileToLoop(profile), holes: profileHoleLoops(profile), baseZ, height, ...(isVoid ? { void: true } : {}) };
}

/** 커널 결과의 면 */
export function kernelGeometry(r: SolidResult): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(r.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(r.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(r.indices, 1));
  return geo;
}

/** 커널 결과 → 메시 (모서리는 커널이 준 실제 모서리) */
export function kernelMesh(r: SolidResult): THREE.Mesh {
  const geo = kernelGeometry(r);
  const mat = new THREE.MeshLambertMaterial({ color: COLOR, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const mesh = new THREE.Mesh(geo, mat);
  const eg = new THREE.BufferGeometry();
  eg.setAttribute('position', new THREE.BufferAttribute(r.edges, 3));
  mesh.add(new THREE.LineSegments(eg, edgeMat));
  return mesh;
}

/** 형상 여러 개를 메시 하나로 (커널 결과 전 임시 표시, 위치는 각 형상의 절대 Z를 정점에 넣음) */
function mergedMesh(shapes: readonly ExtrusionShape[]): THREE.Mesh {
  const parts = shapes.map(buildMesh);
  const geos: THREE.BufferGeometry[] = [];
  const edges: THREE.BufferGeometry[] = [];
  for (const m of parts) {
    m.updateMatrix();
    geos.push(m.geometry.clone().applyMatrix4(m.matrix).toNonIndexed());
    edges.push((m.children[0] as THREE.LineSegments).geometry.clone().applyMatrix4(m.matrix));
    dispose(m);
  }
  const mat = new THREE.MeshLambertMaterial({ color: COLOR, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const geo = geos.length ? mergeGeometries(geos.map((g) => (g.deleteAttribute('uv'), g))) : new THREE.BufferGeometry();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.add(new THREE.LineSegments(edges.length ? mergeGeometries(edges) : new THREE.BufferGeometry(), edgeMat));
  return mesh;
}

function buildMesh(shape: ExtrusionShape): THREE.Mesh {
  const v2 = (l: Loop) => tessellateLoop(l).map(([x, y]) => new THREE.Vector2(x, y));
  const outline = new THREE.Shape(v2(shape.loop));
  for (const h of shape.holes) outline.holes.push(new THREE.Path(v2(h))); // 방향은 three.js가 맞춘다
  const geo = new THREE.ExtrudeGeometry(outline, { depth: shape.height, bevelEnabled: false, steps: 1 });
  const mat = new THREE.MeshLambertMaterial({ color: COLOR, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.z = shape.baseZ;
  // 꺾인 모서리만 (직선·호가 접선으로 이어지는 자리엔 수직선 없음)
  const eg = new THREE.BufferGeometry();
  eg.setAttribute('position', new THREE.BufferAttribute(extrusionEdges([shape.loop, ...shape.holes], shape.height), 3));
  mesh.add(new THREE.LineSegments(eg, edgeMat));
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
