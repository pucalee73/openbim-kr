// 모델 → three.js 메시. 저장소 이벤트의 "다시 계산할 요소"만 새로 만든다.
// 그립 드래그 같은 미리보기는 모델을 바꾸지 않고 메시만 임시로 바꾼다(놓을 때 명령 1회).
// 모델 인플레이스처럼 불리언이 필요한 요소는 형상 커널(OCCT, Worker)의 결과를 기다리는 동안 솔리드 형상들을 그대로 보여 준다.
// 모서리선: 꺾인 모서리만(접선으로 이어진 면 사이는 없음) + 곡면은 보는 방향에 따른 윤곽선(실루엣).
// 요소마다의 메시는 고르기·스냅·범위 계산용이고, 화면에는 BatchDraw가 여러 요소를 묶어 그린다.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeResults, type GeometryKernel, type SolidForm, type SolidResult } from '../geometry/kernel';
import { faceEdges, prismTriangles, visibleEdges } from '../geometry/prism';
import { lineCut, resolveLine, withoutLines, type LineCut } from '../geometry/lineCut';
import type { HiddenLine } from '../model/types';
import { flatFaces, touching, withoutFlush, type Box3, type FlatFaces, type FlushMemo, type HiddenSeams } from '../geometry/flush';
import { withoutSeams, withoutShared, withoutSplits, type SeamLine } from '../geometry/seams';
import { isLayered } from '../model/floor';
import { FloorJoins, surfaceKey } from '../model/floorJoin';
import { surfaceColor } from '../model/materials';
import { elementForms, elementPart, elementParts, isExtrusionSolid, needsKernel, solidForm } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import { expandLoop, profileHoleLoops, profileToLoop, profileToSketch, splineOf, tessellateLoop, xy, type Loop } from '../model/profile';
import type { ModelStore } from '../model/store';
import type { Entity, Element, PartRole, Profile, SurfaceAnchor } from '../model/types';
import { AIR } from '../model/types';
import { BatchDraw, COLOR, EDGE_COLOR, type PaintOf } from './batchDraw';
import type { SurfaceDress } from '../geometry/surface';
import { fitSurfaces, fitUnits, type FitUnit } from '../geometry/surfaceFit';
import { circleOf } from '../geometry/modelEdges';
import type { Viewport } from './viewport';
import type { ModelEdge } from '../geometry/modelEdges';
import type { Vec3 } from '../geometry/workPlane';
import { extrusionEdges, extrusionModelEdges, silhouetteCandidates } from './edgeLines';

/** 구성 하나의 커널 결과 */
export interface PartResult {
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly part: PartRole;
  readonly result: SolidResult;
}

/** 화면에 그릴 익스트루전 형상 (절대 좌표) */
export interface ExtrusionShape {
  /** 재료 (절단선 굵기) */
  readonly material?: GlobalId | null;
  /** 마감색 */
  readonly finish?: GlobalId;
  readonly loop: Loop;
  /** 구멍 (반시계). 면 그립은 바깥 경계만 바꾸고 구멍은 그대로 둔다 */
  readonly holes: readonly Loop[];
  /** 아래면 절대 Z (mm) */
  readonly baseZ: number;
  readonly height: number;
  /** 모델 인플레이스의 보이드 형상 */
  readonly void?: boolean;
  /** loop에서 스플라인을 푼 변들: 그립으로 밀지 않는다 */
  readonly splineEdges?: readonly number[];
}

/** 공기로 채운 자리의 색 */
const AIR_COLOR = '#cfe4ee';

// 요소 메시는 직접 그리지 않으므로 재질을 함께 쓴다 (모델 인플레이스의 결과 메시는 kernelMesh에서 제 재질을 받는다)
const pickMat = new THREE.MeshBasicMaterial();
const edgeMat = new THREE.LineBasicMaterial({ color: EDGE_COLOR });

/** 화면에 보이는 요소 하나 */
export interface ShownItem {
  readonly id: GlobalId;
  readonly pos: ArrayLike<number>;
  readonly index: ArrayLike<number> | null;
  readonly z: number;
  readonly cuts: readonly CutRange[];
  /** 모서리 (여섯 수씩) */
  readonly edges: ArrayLike<number>;
  /** 곡면 윤곽선 후보: 두 점과 양쪽 면의 법선 (열두 수씩) */
  readonly outline: ArrayLike<number>;
  /** 겉면의 무늬를 그릴 때: 점마다의 법선, 맞춘 자리 */
  readonly nor?: ArrayLike<number>;
  readonly dress?: SurfaceDress;
}

export class ModelView {
  private readonly draw: BatchDraw;
  private readonly meshes = new Map<GlobalId, THREE.Mesh>();
  private selected = new Set<GlobalId>();
  /** 이동·복사·대칭 미리보기 (모서리만) */
  private readonly ghostGroup = new THREE.Group();
  /** 커널 결과를 기다리는 요소: 요청한 레시피 키 */
  private readonly pending = new Map<GlobalId, string>();
  /** 커널 결과 (구성마다 하나) */
  private readonly results = new Map<GlobalId, readonly PartResult[]>();
  /** 요소에 든 구성 */
  private readonly roles = new Map<GlobalId, readonly PartRole[]>();
  /** 구성 필터 (열린 뷰). null = 모두 */
  private show: ReadonlySet<PartRole> | null = null;
  private dim = false;
  /** 필터로 끈 구성을 흐리게 그리는 묶음과, 구성이 섞인 요소의 꺼진 부분 */
  private readonly dimDraw: BatchDraw;
  private readonly dimMeshes = new Map<GlobalId, THREE.Mesh>();
  /** 편집·미리보기 때문에 잠깐 숨긴 요소 */
  private readonly off = new Set<GlobalId>();
  /** 이어진 면 찾기: 요소마다의 평면들과, 바뀌어서 그 둘레의 선을 다시 봐야 하는 범위 */
  private readonly flat = new Map<GlobalId, FlatFaces>();
  private readonly cells = new Map<string, Set<GlobalId>>();
  private readonly changed: Box3[] = [];
  /** 커널 결과가 들어와 화면이 바뀌면 */
  onKernelResult: ((id: GlobalId) => void) | null = null;
  /** 요소 메시가 바뀌면 (단면 상자 캡을 다시 만든다) */
  onMeshesChanged: (() => void) | null = null;

  constructor(
    private readonly vp: Viewport,
    private readonly store: ModelStore,
    private readonly kernel: GeometryKernel,
  ) {
    // 묶음을 다시 만들기 전에 이어진 면의 선부터 (BatchDraw가 이 뒤에 이어 붙는다)
    const before = vp.scene.onBeforeRender;
    vp.scene.onBeforeRender = (...a) => {
      before.apply(vp.scene, a);
      this.settleEdges();
      this.settleFits();
    };
    this.draw = new BatchDraw(vp.scene, false, this.paintOf);
    this.dimDraw = new BatchDraw(vp.scene, true);
    vp.scene.add(this.ghostGroup);
    store.subscribe((ev) => {
      this.fitDirty = true;
      for (const id of ev.affected.removed) {
        this.drop(id);
        this.pending.delete(id); // 지운 요소의 커널 결과는 버림
        this.results.delete(id);
        this.made.delete(id);
        this.roles.delete(id);
        this.off.delete(id);
      }
      for (const id of ev.affected.regenerate) this.rebuild(id);
      // 재료의 투명도와 색은 형상을 다시 계산하지 않고 그리기만 다시
      const clear = (e: Entity | undefined) => (e?.kind === 'material' ? `${e.transparency}|${e.color}|${JSON.stringify(e.surface)}|${JSON.stringify(e.hatch)}` : e?.kind === 'finish' ? e.color : undefined);
      if (ev.change?.patches.some((p) => clear(p.before) !== clear(p.after))) this.draw.refresh();
      vp.requestRender();
      this.onMeshesChanged?.();
    });
    for (const el of store.query().all('element')) this.rebuild(el.id);
  }

  /** 열린 뷰에서 재료와 마감색을 칠하는 색과 투명도 (편집 중인 인플레이스도 같은 규칙) */
  readonly paintOf: PaintOf = (material, finish) => {
    const q = this.store.query();
    if (finish === AIR) return { transparency: 88, color: this.colored ? AIR_COLOR : null, hollow: true };
    const surface = material ? q.get(material, 'material')?.surface : undefined;
    const hatch = material ? q.get(material, 'material')?.hatch : undefined;
    return { ...(surface ? { surface } : {}), ...(hatch ? { hatch } : {}), transparency: (material && q.get(material, 'material')?.transparency) || 0, color: this.colored ? surfaceColor(q, material as GlobalId | null, finish as GlobalId | undefined) : null };
  };

  // ── 구성 필터 ──
  /** 열린 뷰의 필터. 바뀌었으면 true */
  setFilter(show: readonly PartRole[] | null, dim: boolean): boolean {
    const key = (s: Iterable<PartRole> | null) => (s ? [...s].join() : '');
    if (key(this.show) === key(show) && this.dim === dim) return false;
    this.show = show && new Set(show);
    this.dim = dim;
    for (const id of [...this.meshes.keys()]) this.refilter(id);
    this.vp.requestRender();
    this.onMeshesChanged?.();
    return true;
  }

  /** 열린 뷰에서 숨긴 요소들 (임시 숨기기·분리와 뷰에 저장된 숨기기). 구성 필터와는 따로 */
  private temp: ReadonlySet<GlobalId> = new Set();
  setHidden(ids: ReadonlySet<GlobalId>): void {
    const old = this.temp;
    if (old === ids || (!old.size && !ids.size)) return;
    this.temp = new Set(ids);
    const changed = [...new Set([...old, ...ids])].filter((id) => old.has(id) !== ids.has(id) && this.meshes.has(id));
    if (!changed.length) return;
    for (const id of changed) this.refilter(id);
    this.vp.requestRender();
    this.onMeshesChanged?.();
  }

  /** 뷰에서 숨긴 것을 표시하는 동안 다른 색으로 그릴 요소들 */
  private marked: ReadonlySet<GlobalId> = new Set();
  setMarked(ids: ReadonlySet<GlobalId>): void {
    const old = this.marked;
    if (!old.size && !ids.size) return;
    this.marked = new Set(ids);
    for (const id of new Set([...old, ...ids])) {
      const m = this.meshes.get(id);
      if (!m || !!m.userData.marked === ids.has(id)) continue;
      m.userData.marked = ids.has(id);
      this.draw.touch(id);
      this.vp.requestRender();
    }
  }

  private colored = false;
  /** 재료의 색으로 그리기. 끄면 회색 */
  setColored(on: boolean): void {
    if (this.colored === on) return;
    this.colored = on;
    this.vp.setColorLight(on);
    this.draw.refresh();
    this.vp.requestRender();
    this.onMeshesChanged?.(); // 비치는 재료의 잘린 면도 색을 따른다
  }

  /** 모서리 선을 그릴지. 꺼도 고른 요소의 선은 보인다 */
  setEdges(on: boolean): void {
    this.draw.setEdges(on);
    this.dimDraw.setEdges(on);
    this.vp.requestRender();
  }

  /** 와이어프레임: 면 없이 선만 */
  setWire(on: boolean): void {
    this.draw.setWire(on);
    this.dimDraw.setWire(on);
    this.vp.requestRender();
  }

  /** 요소에 든 구분들 */
  usedParts(): Set<PartRole> {
    return new Set([...this.roles.values()].flat());
  }

  shows(part: PartRole): boolean {
    return !this.show || this.show.has(part);
  }

  /** 필터에 조금이라도 보이는 요소인가 */
  isShown(id: GlobalId): boolean {
    if (this.temp.has(id)) return false;
    return !this.show || (this.roles.get(id) ?? []).some((r) => this.shows(r));
  }

  /** 필터가 바뀐 뒤 요소 하나: 구성이 하나면 켜고 끄기만, 섞였으면 보이는 부분만으로 다시 */
  private refilter(id: GlobalId): void {
    if ((this.roles.get(id)?.length ?? 0) > 1) this.compose(id);
    else this.applyVisible(id);
  }

  /** 필터에 보이는 형상들 (요소 기준면 좌표). 스냅용 */
  formsOf(el: Element): SolidForm[] {
    if (this.temp.has(el.id)) return [];
    if (el.recipe.kind === 'wall' || el.recipe.kind === 'floor' || el.recipe.kind === 'ceiling') return elementParts(el, this.store.registry, this.store.query()).flatMap((p) => (this.shows(p.part) ? p.forms : []));
    if (!this.show || el.recipe.kind === 'extrusion' || el.recipe.kind === 'family') return this.isShown(el.id) ? elementForms(el, this.store.registry, this.store.query()) : [];
    const base = elementPart(el, this.store.registry);
    if (!this.isShown(el.id)) return [];
    return el.recipe.forms.filter((f) => (f.void && !f.part) || this.shows(f.part ?? base)).map(solidForm);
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
    return this.formsOf(el)
      .filter(isExtrusionSolid)
      .map((f) => formShape(f.profile, baseZ + f.z0, f.z1 - f.z0, f.void));
  }

  /** 회전·스윕이 있어 압출 형상만으로는 모양을 알 수 없는 요소인가 */
  isCurved(id: GlobalId): boolean {
    const el = this.store.query().get(id, 'element');
    return !!el && elementForms(el, this.store.registry, this.store.query()).some((f) => !isExtrusionSolid(f));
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
    if (!needsKernel(el)) {
      if (!this.isCurved(id)) return this.shapesOf(id).flatMap((s) => extrusionModelEdges(id, s));
      const e = this.segments(id);
      return Array.from({ length: e.length / 6 }, (_, i): ModelEdge => ({ owner: id, pts: [[e[i * 6]!, e[i * 6 + 1]!, e[i * 6 + 2]!], [e[i * 6 + 3]!, e[i * 6 + 4]!, e[i * 6 + 5]!]] }));
    }
    const z = q.baseZ(el, this.store.registry);
    return this.shownResults(id).flatMap((r) => r.curves).map((pts) => ({ owner: id, pts: pts.map((p): Vec3 => [p[0], p[1], p[2] + z]) }));
  }

  /** 형상 커널 결과(불리언 요소만). 아직이면 undefined */
  kernelResult(id: GlobalId): readonly PartResult[] | undefined {
    return this.results.get(id);
  }

  private shownResults(id: GlobalId): SolidResult[] {
    return (this.results.get(id) ?? []).filter((r) => this.shows(r.part)).map((r) => r.result);
  }

  private drop(id: GlobalId): void {
    this.dropDim(id);
    const m = this.meshes.get(id);
    if (!m) return;
    this.draw.remove(id);
    this.unflat(id);
    dispose(m);
    this.meshes.delete(id);
  }

  private dropDim(id: GlobalId): void {
    this.dimDraw.remove(id);
    const m = this.dimMeshes.get(id);
    if (m) dispose(m);
    this.dimMeshes.delete(id);
  }

  /** 요소마다 지금 메시를 만든 재료: 이것이 그대로면 다시 만들어도 같은 메시다 */
  private readonly made = new Map<GlobalId, string>();
  /** 메시를 정하는 것 전부: 형상과 재료, 높이, 이음선, 맞닿은 이웃의 모서리 */
  private madeFrom(el: Element, parts: ReturnType<typeof elementParts>): string {
    const q = this.store.query();
    const base = q.baseZ(el, this.store.registry);
    if (!isLayered(el)) return JSON.stringify([base, parts]);
    const joins = FloorJoins.of(q, this.store.registry);
    const partners = joins.partners(el.id);
    const next = joins.sloped(el.id) ? partners.map((x) => [q.baseZ(q.get(x, 'element')!, this.store.registry), joins.shape(x)?.solids]) : partners.length ? [...joins.partnerEdges(el.id)] : [];
    return JSON.stringify([base, parts, joins.sloped(el.id), this.seamsOf(el), this.splitsOf(el), partners, next]);
  }

  private rebuild(id: GlobalId): void {
    const el = this.store.query().get(id, 'element');
    const parts = el ? elementParts(el, this.store.registry, this.store.query()) : [];
    // 벽 하나를 옮기면 이웃이 모두 다시 불려 온다. 모양이 그대로인 것은 건너뛴다 (커널 계산도 그대로 쓴다)
    const from = el && this.madeFrom(el, parts);
    if (from && this.made.get(id) === from && this.meshes.has(id)) return this.dress(id);
    this.results.delete(id);
    this.pending.delete(id);
    this.made.delete(id);
    if (!el) return this.drop(id);
    this.made.set(id, from!);
    this.roles.set(id, parts.map((p) => p.part));
    this.compose(id);
    if (!needsKernel(el)) return;
    // 불리언 요소: 결과가 올 때까지 솔리드 형상들을 합쳐 보여 주고(compose), 커널에 계산을 맡긴다
    const key = JSON.stringify(parts);
    this.pending.set(id, key);
    Promise.all(parts.map(async (p): Promise<PartResult> => ({ part: p.part, material: p.material, ...(p.finish ? { finish: p.finish } : {}), result: await this.kernel.build({ forms: p.forms }) }))).then(
      (r) => {
        if (this.pending.get(id) !== key) return; // 그사이 바뀜
        this.pending.delete(id);
        this.results.set(id, r);
        this.compose(id);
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

  /** 요소의 메시를 다시 만든다: 필터에 보이는 구성만 (하나도 안 보이면 전체를 만들어 숨겨 둔다) */
  private compose(id: GlobalId): void {
    this.drop(id);
    const el = this.store.query().get(id, 'element');
    if (!el) return;
    if (el.recipe.kind === 'extrusion') {
      const shape = this.solidShapes(el, () => true)[0];
      if (shape) this.put(id, shape);
      return;
    }
    const any = this.isShown(id);
    const mesh = this.partMesh(el, any ? (p) => this.shows(p) : () => true);
    if (el.ifcClass === 'IfcOpeningElement') mesh.userData.empty = true;
    this.putMesh(id, mesh);
    if (any && this.dim && this.roles.get(id)!.some((p) => !this.shows(p))) {
      const m = this.partMesh(el, (p) => !this.shows(p));
      silhouettes(m);
      this.dimMeshes.set(id, m);
      this.applyVisible(id);
    }
  }

  /** 고른 구성만의 메시: 커널 결과가 있으면 그것으로, 아직이면 솔리드 형상들을 합쳐서 */
  private partMesh(el: Element, want: (p: PartRole) => boolean): THREE.Mesh {
    const r = this.results.get(el.id);
    if (!r) {
      if (!isLayered(el)) return mergedMesh(this.solidShapes(el, want));
      const joins = FloorJoins.of(this.store.query(), this.store.registry);
      const partners = joins.partners(el.id);
      if (joins.sloped(el.id)) {
        // 경사 바닥과 그에 맞물린 벽: 조각들로 그리고, 조각끼리 이어진 자리의 선은 뺀다
        const m = this.prismMesh(el.id, want);
        Object.assign(m.geometry.userData, { owner: el.id, partners, pieces: true });
        hideSeams(m, this.seamsOf(el), []);
        return m;
      }
      const m = mergedMesh(this.solidShapes(el, want), partners.length ? joins.partnerEdges(el.id) : undefined);
      if (partners.length) Object.assign(m.geometry.userData, { owner: el.id, partners });
      hideSeams(m, this.seamsOf(el), this.splitsOf(el));
      return m;
    }
    const m = resultMesh(r.filter((x) => want(x.part)));
    m.position.z = this.store.query().baseZ(el, this.store.registry);
    return m;
  }

  private prismMesh(id: GlobalId, want: (p: PartRole) => boolean): THREE.Mesh {
    const joins = FloorJoins.of(this.store.query(), this.store.registry);
    const near = joins.partners(id).map((x) => joins.prisms(x, want));
    const [positions, normals, edges]: [number[], number[], number[]] = [[], [], []];
    const cuts: { material: GlobalId | null; finish?: GlobalId; count: number }[] = [];
    for (const [key, { material, finish, prisms: ps }] of joins.prisms(id, want)) {
      const t = prismTriangles(ps);
      for (const v of t.positions) positions.push(v);
      for (const v of t.normals) normals.push(v);
      for (const v of visibleEdges(faceEdges(ps), material ? near.flatMap((m) => faceEdges(m.get(key)?.prisms ?? [])) : [])) edges.push(v);
      cuts.push({ material, ...(finish ? { finish } : {}), count: t.positions.length / 3 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    setCuts(geo, cuts);
    const m = new THREE.Mesh(geo, pickMat);
    m.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(edges, 3)), edgeMat));
    return m;
  }

  /** 필터와 상관없는 솔리드 압출 형상들 (보이드 빼고) */
  private solidShapes(el: Element, want: (p: PartRole) => boolean): ExtrusionShape[] {
    const q = this.store.query();
    const baseZ = q.baseZ(el, this.store.registry);
    return elementParts(el, this.store.registry, q)
      .filter((p) => want(p.part))
      .flatMap((p) => p.forms.filter(isExtrusionSolid).filter((f) => !f.void).map((f) => ({ ...formShape(f.profile, baseZ + f.z0, f.z1 - f.z0), material: p.material, ...(p.finish ? { finish: p.finish } : {}) })));
  }

  /** 높이가 다른 벽과 만나 위아래로 나뉜 자리 (절대 높이) */
  private splitsOf(el: Element): number[] {
    const q = this.store.query();
    const z = q.baseZ(el, this.store.registry);
    const zs = [...new Set((FloorJoins.of(q, this.store.registry).shape(el.id)?.solids ?? []).map((s) => s.z0))];
    const low = Math.min(...zs);
    return zs.filter((v) => v > low + 0.01).map((v) => v + z);
  }

  /** 벽 접합의 이음선 (절대 높이) */
  private seamsOf(el: Element): WallSeam[] {
    const q = this.store.query();
    const z = q.baseZ(el, this.store.registry);
    return (FloorJoins.of(q, this.store.registry).shape(el.id)?.seams ?? []).map((s) => ({ ...s, z0: s.z0 + z, z1: s.z1 + z }));
  }

  /** 보임 = 잠깐 숨긴 것이 아니고 필터에 보임. 꺼진 구성은 흐린 묶음으로 */
  private applyVisible(id: GlobalId): void {
    const m = this.meshes.get(id);
    if (!m) return;
    const off = this.off.has(id) || this.temp.has(id);
    const visible = !off && this.isShown(id);
    if (m.visible !== visible) {
      m.visible = visible;
      const f = this.flat.get(id);
      if (f) this.changed.push(f.box);
      this.draw.touch(id);
    }
    this.dimDraw.remove(id);
    const faded = off || !this.dim ? undefined : this.isShown(id) ? this.dimMeshes.get(id) : m;
    if (faded) this.dimDraw.set(id, faded, false);
  }

  // ── 이어진 면의 선 ──
  private addFlat(id: GlobalId, m: THREE.Mesh): void {
    // 문·창은 빼기: 같은 재료의 틀이 나란해도 따로 만든 물건이다
    if (this.store.query().get(id, 'element')?.recipe.kind === 'family') return void (m.geometry.userData.apart = true);
    const pos = m.geometry.getAttribute('position');
    const cuts = m.geometry.userData.cuts as readonly CutRange[] | undefined;
    if (!pos || !cuts?.some((c) => c.material)) return;
    // 재료가 같아도 색이 다르면 사이의 선이 보여야 한다
    const f = flatFaces(pos.array, m.geometry.getIndex()?.array ?? null, cuts.map((c) => ({ ...c, material: c.material && surfaceKey(c) })), m.position.z);
    if (!f.planes.length) return;
    this.flat.set(id, f);
    for (const k of cellsOf(f.box) ?? [FAR]) {
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = new Set()));
      c.add(id);
    }
    this.changed.push(f.box);
  }

  private unflat(id: GlobalId): void {
    const f = this.flat.get(id);
    if (!f) return;
    this.flat.delete(id);
    for (const k of cellsOf(f.box) ?? [FAR]) this.cells.get(k)?.delete(id);
    this.changed.push(f.box);
  }

  private around(box: Box3): GlobalId[] {
    const at = cellsOf(box);
    const ids = at ? new Set([...at, FAR].flatMap((k) => [...(this.cells.get(k) ?? [])])) : this.flat.keys();
    return [...ids].filter((id) => touching(this.flat.get(id)!.box, box));
  }

  /** 바뀐 요소와 그 둘레의 선을 다시 본다 (그리기 직전에 한 번) */
  private settleEdges(): void {
    this.settleFlush();
    if (this.inkDirty) this.settleInk();
  }

  // ── 골라 숨긴 선 ──
  private lines: readonly HiddenLine[] = [];
  private inkDirty = false;
  private readonly inked = new Set<GlobalId>();
  /** 열린 뷰에서 골라 숨긴 모서리들 */
  setHiddenLines(lines: readonly HiddenLine[]): void {
    if (this.lines === lines || (!this.lines.length && !lines.length)) return;
    this.lines = lines;
    this.inkDirty = true;
    this.vp.requestRender();
  }

  /** 골라 숨긴 선을 지금의 모서리로 (절대 좌표). 모양이 바뀌어 길이가 달라졌으면 달라진 대로 */
  hiddenLineEdges(): { readonly line: HiddenLine; readonly edges: readonly ModelEdge[] }[] {
    const q = this.store.query();
    const cache = new Map<GlobalId, ModelEdge[]>();
    return this.lines.flatMap((line) => {
      const el = q.get(line.elementId, 'element');
      if (!el || !this.meshes.get(el.id)?.visible) return [];
      const z = q.baseZ(el, this.store.registry);
      let own = cache.get(el.id);
      if (!own) cache.set(el.id, (own = this.edgesOf(el.id)));
      return [{ line, edges: resolveLine(line.pts.map((p): Vec3 => [p[0], p[1], p[2] + z]), own).map((pts) => ({ owner: el.id, pts })) }];
    });
  }

  /** 숨긴 선이 지나는 요소마다 그 자리를 덜어 낸 모서리를 만든다. 같은 자리에 겹친 이웃의 선도 함께 */
  private settleInk(): void {
    this.inkDirty = false;
    const cuts: LineCut[] = this.hiddenLineEdges().flatMap((x) => x.edges.map((e) => lineCut(e.pts)));
    const before = new Set(this.inked);
    this.inked.clear();
    if (cuts.length) {
      for (const [id, m] of this.meshes) {
        if (!m.visible || !m.geometry.getAttribute('position')) continue;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        const { min, max } = m.geometry.boundingBox!;
        const z = m.position.z;
        const near = cuts.filter((c) => c.min[0] <= max.x && c.max[0] >= min.x && c.min[1] <= max.y && c.max[1] >= min.y && c.min[2] <= max.z + z && c.max[2] >= min.z + z);
        if (!near.length) continue;
        const e = (m.userData.shownEdges as THREE.BufferAttribute | undefined) ?? ((m.children[0] as THREE.LineSegments).geometry.getAttribute('position') as THREE.BufferAttribute | undefined);
        const left = e && withoutLines(e.array, z, near);
        if (!left) continue;
        m.userData.inkEdges = new THREE.BufferAttribute(left, 3);
        this.inked.add(id);
        this.draw.touch(id);
      }
    }
    for (const id of before) {
      const m = this.meshes.get(id);
      if (!m || this.inked.has(id) || !m.userData.inkEdges) continue;
      m.userData.inkEdges = undefined;
      this.draw.touch(id);
    }
  }

  private settleFlush(): void {
    if (!this.changed.length) return;
    this.inkDirty ||= this.lines.length > 0;
    const changed = this.changed.splice(0);
    const ids = new Set(changed.flatMap((b) => this.around(b)));
    for (const id of ids) {
      const m = this.meshes.get(id);
      const e = m && (m.children[0] as THREE.LineSegments).geometry.getAttribute('position');
      if (!m?.visible || !e) continue;
      const own = this.flat.get(id)!;
      const near = this.around(own.box).filter((x) => x !== id && this.meshes.get(x)?.visible).map((x) => this.flat.get(x)!);
      const raw = m.userData.rawEdges as ArrayLike<number> | undefined;
      const memo = (m.userData.flush ??= { edges: [], raw: [] }) as { edges: FlushMemo; raw: FlushMemo }; // 메시를 새로 만들면 비워진다
      const hidden: HiddenSeams = { segs: [], normals: [], materials: [] };
      m.userData.shownEdges = new THREE.BufferAttribute(withoutFlush(e.array, m.position.z, own, near, raw ? undefined : hidden, memo.edges, changed), 3);
      if (raw) withoutFlush(raw, m.position.z, own, near, hidden, memo.raw, changed);
      m.userData.hiddenSeams = hidden.segs.length ? hidden : undefined;
      this.draw.touch(id);
    }
  }

  /** 화면에 보이는 요소들의 메시와, 이어진 면의 선을 뺀 모서리 (파일로 내보내기용). z = 메시의 높이 */
  shownItems(): ShownItem[] {
    this.settleEdges();
    this.settleFits();
    return [...this.meshes].flatMap(([id, m]): ShownItem[] => {
      const pos = m.geometry.getAttribute('position');
      if (!m.visible || m.userData.empty || !pos) return [];
      const index = m.geometry.getIndex()?.array ?? null;
      const edges = ((m.userData.inkEdges ?? m.userData.shownEdges) as THREE.BufferAttribute | undefined) ?? (m.children[0] as THREE.LineSegments).geometry.getAttribute('position');
      return [{ id, nor: m.geometry.getAttribute('normal').array, dress: m.userData.dress as SurfaceDress, pos: pos.array, index, z: m.position.z, cuts: (m.geometry.userData.cuts as readonly CutRange[] | undefined) ?? [{ material: null, start: 0, count: index?.length ?? pos.count }], edges: edges?.array ?? [], outline: (m.userData.silCands as Float32Array | undefined) ?? [] }];
    });
  }

  /** 커널 계산을 기다리는 요소가 있는가 */
  get busy(): boolean {
    return this.pending.size > 0;
  }

  private put(id: GlobalId, shape: ExtrusionShape): void {
    this.putMesh(id, buildMesh(shape));
  }

  /** 표면 무늬를 맞춘 자리와 휜 벽의 중심을 메시에 적는다. 바뀌었으면 다시 그린다 */
  private dress(id: GlobalId, preview?: readonly SurfaceAnchor[]): void {
    const m = this.meshes.get(id);
    const el = this.store.query().get(id, 'element');
    if (!m || !el) return;
    const anchors = preview ?? el.surfaceAnchors;
    const line = el.recipe.kind === 'wall' && el.recipe.line.mid ? el.recipe.line : null;
    const c = line && circleOf(line.a, line.mid!, line.b);
    const next: SurfaceDress = { ...(anchors ? { anchors } : {}), ...(el.recipe.kind === 'wall' ? { wall: true } : {}), ...(c ? { arc: { c: [c.x, c.y], mid: Math.atan2(line.mid![1] - c.y, line.mid![0] - c.x) } } : {}) };
    this.setDress(id, m, next, (m.userData.dress as SurfaceDress | undefined)?.fits);
  }
  private setDress(id: GlobalId, m: THREE.Mesh, dress: SurfaceDress, fits: SurfaceDress['fits']): void {
    const { fits: _old, ...rest } = dress;
    const next: SurfaceDress = { ...rest, ...(fits?.length ? { fits } : {}) };
    const old = m.userData.dress as SurfaceDress | undefined;
    m.userData.dress = next;
    if (old && JSON.stringify(old) !== JSON.stringify(next)) this.draw.touch(id);
  }

  // ── 무늬의 등분 (결정사항 2027-01-01 (3)) ──
  /** 형상이나 재료가 바뀌었다 */
  private fitDirty = true;
  private fitted = false;
  /** 이어진 면마다 장수를 다시 나눈다. 숨긴 요소도 함께 세어 뷰마다 나누기가 달라지지 않는다 */
  private settleFits(): void {
    if (!this.fitDirty) return;
    this.fitDirty = false;
    const mats = new Map(this.store.query().materials().flatMap((m) => (m.surface?.fit ? [[m.id as string, m.surface] as const] : [])));
    if (!mats.size && !this.fitted) return;
    this.fitted = mats.size > 0;
    const units = new Map<string, readonly FitUnit[]>();
    const ids = [...mats.keys()].join();
    for (const [id, m] of this.meshes) {
      const cuts = (m.geometry.userData.cuts as readonly CutRange[] | undefined)?.flatMap((c) => (c.material && c.finish !== AIR && mats.has(c.material) ? [{ material: c.material as string, start: c.start, count: c.count }] : []));
      const [pos, nor] = [m.geometry.getAttribute('position'), m.geometry.getAttribute('normal')];
      if (!cuts?.length || !pos || !nor) continue;
      const { arc, wall } = (m.userData.dress ?? {}) as SurfaceDress;
      // 안 바뀐 메시는 지난번에 모은 면을 그대로 쓴다
      const key = `${ids}|${m.position.z}|${JSON.stringify(arc)}`;
      let c = m.userData.fitUnits as { key: string; at: THREE.BufferGeometry; units: FitUnit[] } | undefined;
      if (c?.key !== key || c.at !== m.geometry) m.userData.fitUnits = c = { key, at: m.geometry, units: fitUnits({ pos: pos.array, nor: nor.array, index: m.geometry.getIndex()?.array ?? null, z: m.position.z, ...(arc ? { arc } : {}), ...(wall ? { wall } : {}), cuts }) };
      units.set(id, c.units);
    }
    const fits = fitSurfaces(units, (k) => mats.get(k));
    for (const [id, m] of this.meshes) {
      const dress = m.userData.dress as SurfaceDress | undefined;
      if (dress && (dress.fits || fits.has(id))) this.setDress(id, m, dress, fits.get(id));
    }
  }
  /** 줄눈을 맞추는 동안의 미리보기. null이면 저장된 대로 */
  previewSurface(ids: Iterable<GlobalId>, anchors: ((id: GlobalId) => readonly SurfaceAnchor[]) | null): void {
    for (const id of ids) this.dress(id, anchors?.(id));
    this.vp.requestRender();
  }

  private putMesh(id: GlobalId, m: THREE.Mesh): void {
    m.userData.id = id;
    m.userData.marked = this.marked.has(id);
    silhouettes(m);
    if (m.material !== pickMat) (m.material as THREE.Material).dispose();
    m.material = pickMat;
    m.updateMatrixWorld(); // 화면(scene)에 없어 저절로 갱신되지 않는다
    this.meshes.set(id, m);
    this.fitDirty = true;
    this.dress(id);
    this.inkDirty ||= this.lines.length > 0;
    this.addFlat(id, m);
    this.draw.set(id, m, this.selected.has(id));
    this.applyVisible(id);
  }

  /** 미리보기: 모델은 그대로 두고 메시만 바꾼다. null이면 모델대로 되돌림 */
  preview(id: GlobalId, shape: ExtrusionShape | null): void {
    this.made.delete(id);
    this.drop(id);
    const s = shape ?? this.shapeOf(id);
    if (s) this.put(id, s);
    this.vp.requestRender();
  }

  /** 편집·미리보기 동안 잠깐 숨기기 (구성 필터와는 따로) */
  setVisible(id: GlobalId, visible: boolean): void {
    if (visible) this.off.delete(id);
    else this.off.add(id);
    this.applyVisible(id);
    this.vp.requestRender();
  }

  setSelected(ids: readonly GlobalId[]): void {
    const prev = this.selected;
    this.selected = new Set(ids);
    for (const id of new Set([...prev, ...ids])) this.draw.setSelected(id, this.selected.has(id));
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

  /** 단면 상자로 자르기 (null = 끄기) */
  setClipping(planes: THREE.Plane[] | null): void {
    this.draw.setClipping(planes);
    this.dimDraw.setClipping(planes);
    this.vp.requestRender();
  }

  /** 실제로 화면에 그리는 묶음 메시 (잘린 면 채움용) */
  drawnMeshes(): THREE.Mesh[] {
    this.settleEdges();
    this.settleFits();
    return this.draw.faceMeshes();
  }

  /** 보이는 요소 메시 (고르기·절단선용) */
  visibleMeshes(): THREE.Mesh[] {
    return [...this.meshes.values()].filter((m) => m.visible);
  }

  /** 화면에 보이는 요소들 */
  ids(): GlobalId[] {
    return [...this.meshes.keys()].filter((id) => this.meshes.get(id)!.visible);
  }

  pick(ev: { clientX: number; clientY: number }): GlobalId | null {
    const hit = this.vp.intersect(ev, [...this.meshes.values()].filter((m) => m.visible), true);
    return hit ? (hit.object.userData.id as GlobalId) : null;
  }

  /** 커서 밑의 보이는 표면 위의 점 */
  surfaceAt(ev: { clientX: number; clientY: number }): readonly [number, number, number] | null {
    const p = this.vp.intersect(ev, [...this.meshes.values()].filter((m) => m.visible))?.point;
    return p ? [p.x, p.y, p.z] : null;
  }

  boundsOf(id: GlobalId): THREE.Box3 {
    const m = this.meshes.get(id);
    return m ? new THREE.Box3().setFromObject(m) : new THREE.Box3();
  }

  /** 보이는 요소마다의 범위 (ids가 있으면 그것만) */
  boxes(ids?: readonly GlobalId[]): THREE.Box3[] {
    const out: THREE.Box3[] = [];
    for (const [id, m] of this.meshes) {
      if (!m.visible || m.userData.empty || (ids && !ids.includes(id))) continue;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!;
      if (!b.isEmpty()) out.push(b.clone().translate(m.position));
    }
    return out;
  }

  bounds(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const m of this.meshes.values()) if (m.visible) box.expandByObject(m);
    return box;
  }
}

/** 이웃 찾기용 평면 격자 */
const CELL = 5000;
/** 아주 넓은 요소를 따로 두는 칸 */
const FAR = 'far';
function cellsOf(b: Box3): string[] | null {
  const [x0, y0, x1, y1] = [b.min[0] - 1, b.min[1] - 1, b.max[0] + 1, b.max[1] + 1].map((v) => Math.floor(v / CELL)) as [number, number, number, number];
  if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= 400)) return null;
  const out: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(`${x},${y}`);
  return out;
}

/** 곡면 윤곽선 후보 */
function silhouettes(m: THREE.Mesh): void {
  const cands = silhouetteCandidates(m.geometry);
  if (cands.length) m.userData.silCands = cands;
}

export function formShape(profile: Profile, baseZ: number, height: number, isVoid = false): ExtrusionShape {
  const splineEdges: number[] = [];
  if (profile.splines) {
    let at = 0;
    const sketch = profileToSketch(profile);
    sketch.forEach((v, i) => {
      const n = splineOf(v) ? expandLoop([v, xy(sketch[(i + 1) % sketch.length]!)], false).length - 1 : 1;
      for (let k = 0; k < n; k++, at++) if (splineOf(v)) splineEdges.push(at);
    });
  }
  return { loop: profileToLoop(profile), holes: profileHoleLoops(profile), baseZ, height, ...(isVoid ? { void: true } : {}), ...(splineEdges.length ? { splineEdges } : {}) };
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

/** 메시의 어느 삼각형들이 어느 재료인가 (절단선 굵기용). start·count는 정점(색인이 있으면 색인) 수 */
export interface CutRange {
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly start: number;
  readonly count: number;
}
const setCuts = (geo: THREE.BufferGeometry, list: readonly { material: GlobalId | null; finish?: GlobalId | undefined; count: number }[]): void => {
  let start = 0;
  geo.userData.cuts = list.map(({ material, finish, count }): CutRange => ({ material, ...(finish ? { finish } : {}), start: (start += count) - count, count }));
};

/** 재료마다의 구간(cuts)을 저마다의 색과 투명도로 칠한다. 묶어 그리지 않는 메시용 (편집 중인 인플레이스) */
export function paintMesh(m: THREE.Mesh, paintOf: PaintOf): void {
  const old = m.material;
  m.castShadow = m.receiveShadow = true;
  m.geometry.clearGroups();
  m.material = ((m.geometry.userData.cuts ?? []) as readonly CutRange[]).map((c, i) => {
    m.geometry.addGroup(c.start, c.count, i);
    const p = paintOf(c.material, c.finish);
    const clear = p.transparency ?? 0;
    return new THREE.MeshLambertMaterial({ color: p.color ?? COLOR, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...(clear ? { transparent: true, opacity: 1 - clear / 100, depthWrite: false } : {}) });
  });
  for (const x of Array.isArray(old) ? old : [old]) x.dispose();
}

/** 구분·재료마다의 커널 결과를 나란히 담은 메시 */
export function resultMesh(rs: readonly Pick<PartResult, 'material' | 'finish' | 'result'>[]): THREE.Mesh {
  const m = kernelMesh(mergeResults(rs.map((r) => r.result)));
  setCuts(m.geometry, rs.map((r) => ({ material: r.material, finish: r.finish, count: r.result.indices.length })));
  return m;
}

/** 이음선. material = 그 재료의 선만 지운다 */
export type WallSeam = SeamLine & { readonly material: GlobalId | null };

/** 같은 재료끼리 이어진 자리의 모서리를 지우고, 절단선에서도 빼도록 적어 둔다 */
function hideSeams(m: THREE.Mesh, seams: readonly WallSeam[], splits: readonly number[]): void {
  if (!seams.length && !splits.length) return;
  Object.assign(m.geometry.userData, { seams, splits });
  const e = (m.children[0] as THREE.LineSegments).geometry;
  const pos = e.getAttribute('position');
  if (pos) m.userData.rawEdges ??= pos.array; // 접합이 먼저 지운 선의 자리도 메워야 한다
  if (pos) e.setAttribute('position', new THREE.Float32BufferAttribute(withoutSplits(withoutSeams(pos.array, seams, 'edge'), splits), 3));
}

/** 형상 여러 개를 메시 하나로 (커널 결과 전 임시 표시, 위치는 각 형상의 절대 Z를 정점에 넣음) */
function mergedMesh(shapes: readonly ExtrusionShape[], shared?: ReadonlyMap<string, readonly number[]>): THREE.Mesh {
  const parts = shapes.map(buildMesh);
  const geos: THREE.BufferGeometry[] = [];
  const edges: THREE.BufferGeometry[] = [];
  /** 지우기 전의 모서리 */
  const raw: number[] = [];
  parts.forEach((m, i) => {
    m.updateMatrix();
    geos.push(flatGeometry(m));
    const e = (m.children[0] as THREE.LineSegments).geometry.clone().applyMatrix4(m.matrix);
    const other = shared?.get(surfaceKey(shapes[i]!));
    if (shared) raw.push(...e.getAttribute('position').array);
    if (other) e.setAttribute('position', new THREE.Float32BufferAttribute(withoutShared(e.getAttribute('position').array, [other]), 3));
    edges.push(e);
    dispose(m);
  });
  const geo = geos.length ? mergeGeometries(geos.map((g) => (g.deleteAttribute('uv'), g))) : new THREE.BufferGeometry();
  setCuts(geo, shapes.map((s, i) => ({ material: s.material ?? null, finish: s.finish, count: geos[i]!.getAttribute('position').count })));
  const mesh = new THREE.Mesh(geo, pickMat);
  if (raw.length) mesh.userData.rawEdges = raw;
  mesh.add(new THREE.LineSegments(edges.length ? mergeGeometries(edges) : new THREE.BufferGeometry(), edgeMat));
  return mesh;
}

function buildMesh(shape: ExtrusionShape): THREE.Mesh {
  const v2 = (l: Loop) => tessellateLoop(l).map(([x, y]) => new THREE.Vector2(x, y));
  const outline = new THREE.Shape(v2(shape.loop));
  for (const h of shape.holes) outline.holes.push(new THREE.Path(v2(h))); // 방향은 three.js가 맞춘다
  const geo = new THREE.ExtrudeGeometry(outline, { depth: shape.height, bevelEnabled: false, steps: 1 });
  setCuts(geo, [{ material: shape.material ?? null, finish: shape.finish, count: geo.getAttribute('position').count }]);
  const mesh = new THREE.Mesh(geo, pickMat);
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
    if (mat && mat !== edgeMat && mat !== pickMat) mat.dispose();
  });
}

/** 메시의 형상을 놓인 자리로 옮긴 사본. 색인이 있을 때만 푼다 (없는데 풀면 three.js가 매번 경고를 찍는다) */
function flatGeometry(m: THREE.Mesh): THREE.BufferGeometry {
  const g = m.geometry.clone().applyMatrix4(m.matrix);
  return g.getIndex() ? g.toNonIndexed() : g;
}
