// 단면 상자 (레빗 "단면 상자", STEP 02 작업 11).
//
// - 뷰 설정이다: 모델이 아니라 이 뷰의 상태. 모델을 바꾸지 않으니 실행 취소 대상도 아니다.
// - 자르기: 상자 면 6개를 three.js 클리핑 평면으로 요소 재질에 건다(모델·레시피는 그대로).
// - 잘린 면 채움(캡): 스텐실 — 평면마다 요소의 뒷면은 +1, 앞면은 −1로 세고, 0이 아닌 곳(솔리드 안)에 그 평면을 단색으로 그린다.
// - 잘린 면의 외곽선: 평면도·단면도는 절단면 하나, 3D 단면 상자는 여섯 면 모두 (결정사항 2026-12-28 (6)).
// - 고르기: 테두리 선을 클릭(화면 거리 7px 안). 마우스를 올리면 연한 파란 강조, 고르면 진한 파란 강조(레빗처럼).
// - 크기 조정: 고른 상자의 면 그립(요소 면 그립과 같은 코드). 상자 = 직사각형 프로파일 + 바닥 Z + 높이.
import * as THREE from 'three';
import { addFatSegments, addSegmentsHighlight } from './highlight';
import { AIR } from '../model/types';
import type { GlobalId } from '../model/globalId';
import { outlineOf, type CutLoop } from '../geometry/flush';
import { withoutPairs, withoutSeams, withoutShared, withoutSplits } from '../geometry/seams';
import type { CutRange, ExtrusionShape, WallSeam } from './modelView';
import { cutSegments, sectionFrame } from '../geometry/viewPlane';
import type { Point2 } from '../model/types';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { CapGlass } from './batchDraw';
import { hatchKey } from '../geometry/hatch';
import { closedLoops } from '../io/drawing';
import { fillLoops } from './fillLoops';
import type { CutHatch } from '../model/types';
import { hatchMaterial, placeHatch } from './hatchMaterial';
import type { Viewport } from './viewport';

const FRAME_COLOR = 0xe8731a;
const CAP_COLOR = 0x8d969e;
const OUTLINE_COLOR = 0x14181c;
/** 출력 1 mm를 화면 몇 px로 보일까 (콘크리트 0.25 mm = 2.5 px) */
const PX_PER_MM = 10;
const MIN_PX = 0.8;
/** 가는 선으로 볼 때의 굵기: 모델의 모서리선과 같게 */
const THIN_PX = 1;
/** 상자 면을 끄는 동안 한 면을 다시 그리는 데 이보다 오래 걸리면(ms) 멈춘 뒤에 그린다 */
const SLOW_MS = 25;
const SETTLE_MS = 120;
/** 재료가 없는 것의 잘린 선 굵기 (출력 mm) */
export const NO_MATERIAL_WEIGHT = 0.15;

/** 테두리 선 고르기 허용 거리 (화면 px) */
const PICK_PX = 7;

/** 뷰가 정하는 자르기 상태: 끔 / 3D 단면 상자 / 평면도 뷰 범위(위·아래만) */
export type ClipState = { readonly kind: 'off' } | { readonly kind: 'box'; readonly box: THREE.Box3 } | { readonly kind: 'plan'; readonly z0: number; readonly z1: number }
  /** 단면도: 단면선 a→b의 왼쪽을 depth까지 */
  | { readonly kind: 'section'; readonly line: readonly [Point2, Point2]; readonly depth: number };

/** 평면도 뷰 범위의 가로 크기 (사실상 무한) */
const PLAN_XY = 1e7;
const PLAN_DEPTH_EPS = 1;

/** 메시 하나를 자른 선: 재료마다 */
interface CutPart {
  readonly material: GlobalId | null;
  /** 다듬기 전의 닫힌 윤곽 (안팎을 가릴 때) */
  readonly whole: readonly number[];
  readonly segs: readonly number[];
}

/** 도면 뷰의 해치: 축척의 분모와 재료마다의 무늬 */
export interface HatchPaint {
  readonly scale: number;
  of(material: GlobalId | null): CutHatch | undefined;
}

export class SectionBox {
  enabled = false;
  /** 평면도 뷰 범위나 단면도로 쓰는 중 (테두리·고르기·그립 없음) */
  planMode = false;
  /** 채우고 외곽선을 그리는 절단면 (planMode일 때): 평면도는 위(5), 단면도는 단면선(0) */
  private cutIndex = 5;
  private stateKey = '';
  private readonly outline = new THREE.Group();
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
  /** 지금 만들어 둔 잘린 면 채움의 구성 */
  private capKey = '';
  private readonly capMats: THREE.MeshBasicMaterial[] = [];
  private readonly capPlanes: THREE.Mesh[] = [];

  /** 비치는 재료의 잘린 면: 그 면이 놓인 평면의 번호와 함께 (3D 단면 상자) */
  private readonly glassPlanes: { readonly mesh: THREE.Mesh; readonly plane: number }[] = [];

  constructor(private readonly vp: Viewport) {
    this.frame = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: FRAME_COLOR, dashSize: 120, gapSize: 80, depthTest: false, transparent: true, opacity: 0.9 }));
    this.frame.renderOrder = 20;
    this.frame.visible = false;
    vp.scene.add(this.frame, this.caps, this.hatches, this.hl, this.outline);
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
    this.vp.clipPlanes = on ? this.planes : null;
    this.frame.visible = on;
    this.caps.visible = on && this.filled;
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
    // 자르는 자리가 바뀌면 잘린 면과 외곽선도 다시 만든다 (3D 단면 상자는 평면만 옮기면 된다)
    const key = s.kind === 'box' || s.kind === 'off' ? s.kind : JSON.stringify(s);
    const changed = key !== this.stateKey;
    this.stateKey = key;
    if (s.kind === 'off') {
      if (was) this.setEnabled(false);
      this.planMode = false;
      this.clearOutline();
      clearTimeout(this.settle);
      this.last = null;
      return was;
    }
    if (s.kind === 'section') {
      if (!changed) return false;
      this.enabled = this.planMode = true;
      this.cutIndex = 0;
      this.setSection(s.line, s.depth);
      this.vp.clipBox = null;
      this.vp.clipPlanes = this.planes;
      this.frame.visible = false;
      this.caps.visible = this.hatches.visible = this.filled;
      this.selected = this.hovered = false;
      this.updateLook();
      return true;
    }
    // 평면도: 뷰 깊이 면은 1 mm 아래로 — 뷰 깊이에 딱 놓인 바닥 윗면이 보이게(겹친 면 깜빡임 없이)
    const box =
      s.kind === 'box' ? s.box : new THREE.Box3(new THREE.Vector3(-PLAN_XY, -PLAN_XY, s.z0 - PLAN_DEPTH_EPS), new THREE.Vector3(PLAN_XY, PLAN_XY, s.z1));
    this.planMode = s.kind === 'plan';
    this.cutIndex = 5;
    // 자르는 방식이 바뀌면 부르는 쪽이 곧 전부 다시 그린다
    if (!was || changed) {
      this.clearOutline();
      this.last = null;
    }
    if (!this.box.equals(box) || !was || changed) {
      this.enabled = true;
      this.vp.clipBox = this.box;
      this.vp.clipPlanes = this.planes;
      this.setBox(box);
      this.frame.visible = !this.planMode;
      this.caps.visible = this.hatches.visible = this.filled;
      if (this.planMode) this.selected = this.hovered = false;
      this.updateLook();
    }
    return !was || changed;
  }

  /** 단면도의 여섯 평면: 단면선, 뷰 깊이, 왼쪽·오른쪽 끝, 아래·위(끝없음) */
  private setSection(line: readonly [Point2, Point2], depth: number): void {
    const { u, look } = sectionFrame(line);
    const [a, b] = line;
    const along = (n: Point2, p: Point2) => n[0] * p[0] + n[1] * p[1];
    const set = (i: number, n: readonly [number, number, number], c: number) => this.planes[i]!.set(new THREE.Vector3(...n), c);
    set(0, [look[0], look[1], 0], -along(look, a));
    set(1, [-look[0], -look[1], 0], along(look, a) + depth);
    set(2, [u[0], u[1], 0], -along(u, a));
    set(3, [-u[0], -u[1], 0], along(u, b));
    set(4, [0, 0, 1], PLAN_XY);
    set(5, [0, 0, -1], PLAN_XY);
    this.placeCaps(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0), 2e6);
  }

  private placeCaps(center: THREE.Vector3, size: number): void {
    this.capPlanes.forEach((m) => {
      const plane = m.userData.plane as THREE.Plane;
      plane.projectPoint(center, m.position);
      m.up.set(0, Math.abs(plane.normal.z) > 0.5 ? 1 : 0, Math.abs(plane.normal.z) > 0.5 ? 0 : 1);
      m.lookAt(m.position.clone().sub(plane.normal));
      m.scale.set(size, size, 1);
    });
    this.followGlass();
    this.vp.requestRender();
  }

  /** 도면의 오른쪽과 위. 평면도는 +X·+Y, 단면도는 바라보는 쪽의 오른쪽과 +Z */
  private paperAxes({ normal: n }: THREE.Plane): [THREE.Vector3, THREE.Vector3] {
    return Math.abs(n.z) > 0.5 ? [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)] : [new THREE.Vector3(n.y, -n.x, 0), new THREE.Vector3(0, 0, 1)];
  }

  /** 도면 뷰의 재료 해치. 회색 채움 위에 잘린 자리만큼의 면을 깐다 */
  private readonly hatches = new THREE.Group();
  /** 윤곽마다 나눈 삼각형 (절대 좌표). 요소가 그대로면 윤곽도 그대로라 다시 나누지 않는다 */
  private readonly fills = new WeakMap<readonly number[], readonly number[]>();
  private drawHatches(paint: HatchPaint | null): void {
    for (const c of this.hatches.children.slice() as THREE.Mesh[]) {
      this.hatches.remove(c);
      c.geometry.dispose();
      (c.material as THREE.Material).dispose();
    }
    const plane = this.cutPlane;
    if (!paint || !plane) return;
    const [u, v] = this.paperAxes(plane);
    const o = plane.normal.clone().multiplyScalar(-plane.constant);
    const byHatch = new Map<string, { hatch: CutHatch; pos: number[] }>();
    for (const { material, segs } of this.cutAreas) {
      const hatch = paint.of(material);
      if (!hatch || !segs.length) continue;
      let tris = this.fills.get(segs);
      if (!tris) {
        const flat = (i: number) => [segs[i]! * u.x + segs[i + 1]! * u.y + segs[i + 2]! * u.z, segs[i]! * v.x + segs[i + 1]! * v.y + segs[i + 2]! * v.z] as const;
        const lines = Array.from({ length: segs.length / 6 }, (_, i) => [...flat(i * 6), ...flat(i * 6 + 3)] as const);
        this.fills.set(segs, (tris = fillLoops(closedLoops(lines)).flatMap(([x, y]) => [o.x + u.x * x + v.x * y, o.y + u.y * x + v.y * y, o.z + u.z * x + v.z * y])));
      }
      const own = byHatch.get(hatchKey(hatch)) ?? { hatch, pos: [] };
      byHatch.set(hatchKey(hatch), own);
      for (const n of tris) own.pos.push(n);
    }
    for (const { hatch, pos } of byHatch.values()) {
      const mat = hatchMaterial(hatch, this.planes.filter((_, i) => i !== this.cutIndex));
      const m = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), mat);
      m.renderOrder = this.cutIndex * 3 + 2.6; // 회색 채움(2.5)과 잘린 선(19) 사이
      m.onBeforeRender = (renderer, _scene, camera) => placeHatch(mat, renderer, camera, plane, u, v, paint.scale);
      this.hatches.add(m);
    }
  }

  private followGlass(): void {
    for (const { mesh, plane } of this.glassPlanes) {
      const p = this.capPlanes[plane]!;
      mesh.position.copy(p.position);
      mesh.quaternion.copy(p.quaternion);
      mesh.scale.copy(p.scale);
    }
  }

  /** 잘린 면을 채우는가 (와이어프레임에서는 채우지 않는다) */
  private filled = true;
  setFilled(on: boolean): void {
    this.filled = on;
    this.caps.visible = this.hatches.visible = this.enabled && on;
  }

  /** 잘린 선을 그리는가 (3D 뷰에서 모서리 선을 숨기면 함께 숨는다) */
  setOutlineShown(on: boolean): void {
    this.outline.visible = on;
  }

  /** 모든 선을 가늘게 (레빗의 "가는 선") */
  private thinLines = false;
  setThin(on: boolean): void {
    this.thinLines = on;
    for (const c of this.outline.children) ((c as THREE.Mesh).material as LineMaterial).linewidth = this.widthOf(c.userData.weight as number);
    this.vp.requestRender();
  }
  private widthOf(weight: number): number {
    return this.thinLines ? THIN_PX : Math.max(MIN_PX, weight * PX_PER_MM);
  }

  /** index가 있으면 그 평면의 선만 */
  private clearOutline(index?: number): void {
    for (const c of this.outline.children.slice()) {
      if (index !== undefined && c.userData.plane !== index) continue;
      this.outline.remove(c);
      (c as THREE.Mesh).geometry.dispose();
      ((c as THREE.Mesh).material as THREE.Material).dispose();
    }
  }

  /** 요소마다, 평면마다 절단선을 기억해 바뀐 요소만 다시 자른다 */
  private readonly cuts = new WeakMap<THREE.BufferGeometry, { at: string; parts: readonly CutPart[] }[]>();
  /** 외곽선을 그린 재료들. 3D 상자의 면을 끌 때 다시 쓴다 */
  private last: { readonly meshes: readonly THREE.Mesh[]; readonly weightOf: (material: GlobalId | null) => number } | null = null;
  /** 평면마다 외곽선을 그린 자리 */
  private readonly drawnAt: number[] = [];
  private cost = 0;
  private settle: ReturnType<typeof setTimeout> | undefined;

  private drawOutline(meshes: readonly THREE.Mesh[], weightOf: (material: GlobalId | null) => number): void {
    this.clearOutline();
    clearTimeout(this.settle);
    this.last = this.enabled ? { meshes, weightOf } : null;
    this.cutLines = [];
    this.cutAreas = [];
    if (!this.enabled) return;
    if (this.planMode) this.drawPlane(this.cutIndex);
    else for (let i = 0; i < 6; i++) this.drawPlane(i);
  }

  /** 3D 상자의 면이 움직였으면 그 면의 선만 다시 그린다. 다른 면의 선은 평면이 잘라 준다 */
  private moveOutline(): void {
    if (!this.last || this.planMode) return;
    const moved = this.planes.flatMap((p, i) => (p.constant === this.drawnAt[i] ? [] : [i]));
    if (!moved.length) return;
    clearTimeout(this.settle);
    const redraw = () => {
      const from = performance.now();
      for (const i of moved) {
        this.clearOutline(i);
        this.drawPlane(i);
      }
      this.cost = performance.now() - from;
      this.vp.requestRender();
    };
    if (this.cost < SLOW_MS) return redraw();
    for (const i of moved) {
      this.clearOutline(i);
      this.drawnAt[i] = NaN; // 제자리로 돌아와도 다시 그리게
    }
    this.settle = setTimeout(redraw, SETTLE_MS);
  }

  /** 도면 뷰의 잘린 선: 재료마다 선분들(절대 좌표, 여섯 수씩). 도면 파일로 내보낼 때 쓴다 */
  cutLines: readonly { readonly material: GlobalId | null; readonly weight: number; readonly segs: readonly number[] }[] = [];
  /** 도면 뷰의 잘린 면: 메시마다 재료의 닫힌 윤곽 (다듬기 전의 선분들). 해치를 도면 파일로 내보낼 때 쓴다 */
  cutAreas: readonly { readonly material: GlobalId | null; readonly segs: readonly number[] }[] = [];
  /** 도면 뷰의 절단면 (보는 사람 쪽) */
  get cutPlane(): THREE.Plane | null {
    return this.enabled && this.planMode ? this.planes[this.cutIndex]! : null;
  }

  private drawPlane(index: number): void {
    const { meshes, weightOf } = this.last!;
    const lines = new Map<GlobalId | null, number[]>();
    const { normal: n, constant } = this.planes[index]!;
    this.drawnAt[index] = constant;
    /** 굵기 → 선분들 */
    const segs = new Map<number, number[]>();
    const draw = (material: GlobalId | null, more: readonly number[]) => {
      const w = weightOf(material);
      let list = segs.get(w);
      if (!list) segs.set(w, (list = []));
      for (const v of more) list.push(v);
      if (!this.planMode) return;
      let own = lines.get(material);
      if (!own) lines.set(material, (own = []));
      for (const v of more) own.push(v);
    };
    const all: { mesh: THREE.Mesh; parts: readonly CutPart[] }[] = [];
    const byOwner = new Map<GlobalId, readonly CutPart[]>();
    for (const m of meshes) {
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!pos) continue;
      m.updateWorldMatrix(true, false);
      const o = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld);
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      if (!this.planMode && misses(m.geometry.boundingBox!, o, n, constant)) continue;
      const at = `${n.x},${n.y},${n.z},${constant},${o.x},${o.y},${o.z}`;
      let mine = this.cuts.get(m.geometry);
      if (!mine) this.cuts.set(m.geometry, (mine = []));
      let c = mine[index];
      if (c?.at !== at) mine[index] = (c = { at, parts: this.cutParts(m.geometry, [o.x, o.y, o.z], [n.x, n.y, n.z], constant) });
      all.push({ mesh: m, parts: c.parts });
      if (m.geometry.userData.owner) byOwner.set(m.geometry.userData.owner as GlobalId, c.parts);
    }
    /** 재료마다: 맞닿은 선을 뺀 윤곽과 겹친 부분의 테두리 (문·창은 저마다) */
    const joined = new Map<GlobalId, CutLoop[]>();
    for (const { mesh, parts } of all) {
      // 벽과 바닥이 만난 자리: 같은 재료끼리 맞닿은 선은 어느 쪽도 그리지 않는다
      const partners = ((mesh.geometry.userData.partners ?? []) as GlobalId[]).flatMap((id) => byOwner.get(id) ?? []);
      for (const p of parts) {
        if (!p.segs.length) continue;
        const same = p.material ? partners.filter((x) => x.material === p.material).map((x) => x.segs) : [];
        const mine = same.length ? withoutShared(p.segs, same) : p.segs;
        if (p.material && !mesh.geometry.userData.apart) {
          let list = joined.get(p.material);
          if (!list) joined.set(p.material, (list = []));
          list.push({ whole: p.whole, segs: mine });
        } else draw(p.material, mine);
      }
    }
    for (const [material, list] of joined) draw(material, outlineOf(list, [n.x, n.y, n.z]));
    this.cutAreas = this.planMode ? all.flatMap(({ parts }) => parts.map((p) => ({ material: p.material, segs: p.whole }))) : [];
    this.cutLines = [...lines].map(([material, segs]) => ({ material, weight: weightOf(material), segs }));
    // 가는 것부터: 두 재료가 맞닿은 선은 굵은 쪽이 덮는다
    const planes = this.planes.filter((_, i) => i !== index);
    [...segs].sort((a, b) => a[0] - b[0]).forEach(([w, list], i) => {
      if (!list.length) return;
      const l = addFatSegments(this.outline, list, OUTLINE_COLOR, this.widthOf(w), this.vp, 19 + i / 100, planes, !this.planMode);
      l.userData = { plane: index, weight: w };
    });
  }

  /** 메시를 재료마다 자른다 */
  private cutParts(geo: THREE.BufferGeometry, o: readonly [number, number, number], n: readonly [number, number, number], constant: number) {
    const pos = geo.getAttribute('position').array;
    const index = geo.getIndex()?.array ?? null;
    const all: CutRange[] = geo.userData.cuts ?? [{ material: null, start: 0, count: index ? index.length : pos.length / 3 }];
    const seams: readonly WallSeam[] = geo.userData.seams ?? [];
    const splits: readonly number[] = geo.userData.splits ?? [];
    // 재료마다 모은 뒤에 지운다: 위아래로 나뉜 조각은 서로 다른 구간에 들어 있다
    const byMaterial = new Map<GlobalId | null, number[]>();
    // 공기로 채운 자리의 둘레는 이웃한 자재의 선과 같은 자리다
    for (const r of all) if (r.finish !== AIR) byMaterial.set(r.material, [...(byMaterial.get(r.material) ?? []), ...cutSegments(pos, index, o, n, constant, r.start, r.count)]);
    return [...byMaterial].map(([material, segs]) => {
      const mine = seams.filter((s) => s.material === material);
      const clean = mine.length ? withoutSeams(segs, mine, 'cut') : segs;
      return { material, whole: segs, segs: geo.userData.pieces ? withoutPairs(clean) : splits.length ? withoutSplits(clean, splits) : clean };
    });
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
    // 강조하는 동안은 점선을 숨긴다: 파란 선 밑으로 비치면 두꺼워 보인다
    this.frame.visible = this.enabled && !this.planMode && !this.selected && !this.hovered;
    if (this.enabled && (this.selected || this.hovered)) addSegmentsHighlight(this.hl, this.edges, this.selected ? 'boxPicked' : 'boxHover', this.vp);
    this.vp.requestRender();
  }

  setBox(b: THREE.Box3): void {
    this.box.copy(b);
    const { min, max } = b;
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    this.planes[0]!.set(v(1, 0, 0), -min.x);
    this.planes[1]!.set(v(-1, 0, 0), max.x);
    this.planes[2]!.set(v(0, 1, 0), -min.y);
    this.planes[3]!.set(v(0, -1, 0), max.y);
    this.planes[4]!.set(v(0, 0, 1), -min.z);
    this.planes[5]!.set(v(0, 0, -1), max.z);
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
    this.placeCaps(b.getCenter(new THREE.Vector3()), b.getSize(new THREE.Vector3()).length() * 2 + 1000);
    this.moveOutline();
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
   * solids = 요소마다의 메시(절단선 계산), drawn = 화면에 그리는 메시(여러 요소를 묶은 것 — 그리기 명령을 줄이려고).
   * hatch = 도면 뷰에서 재료의 해치 (null = 회색으로만).
   * 평면 i마다: 요소 뒷면 +1 / 앞면 −1 (평면 i로만 자름) → 캡은 스텐실 ≠ 0인 곳
   */
  rebuildCaps(solids: readonly THREE.Mesh[], drawn: () => readonly THREE.Mesh[], weightOf: (material: GlobalId | null) => number, hatch: HatchPaint | null = null): void {
    this.drawOutline(solids, weightOf);
    this.drawHatches(hatch);
    // 묶음의 geometry는 내용만 바뀌므로, 구성이 그대로면 다시 만들 것이 없다
    // 자르지 않는 뷰에서는 그릴 묶음을 달라고 하지 않는다 (달라고 하면 미뤄 둔 선 계산이 명령마다 돈다)
    const meshes = this.enabled ? drawn() : [];
    const glassIn = (m: THREE.Mesh) => (this.planMode ? undefined : (m.userData.glass as CapGlass | undefined));
    const look = (g: CapGlass | undefined) => (g ? `${g.color}/${g.opacity}` : '');
    const key = this.enabled ? [this.planMode ? this.cutIndex : 'box', ...meshes.map((m) => m.geometry.uuid + look(glassIn(m)))].join() : '';
    if (key === this.capKey) return this.vp.requestRender();
    this.capKey = key;
    for (const c of this.caps.children.slice()) {
      this.caps.remove(c);
      if (!this.capPlanes.includes(c as THREE.Mesh)) (c as THREE.Mesh).material && ((c as THREE.Mesh).material as THREE.Material).dispose();
    }
    this.glassPlanes.length = 0;
    if (!this.enabled) return;
    /** 평면도·단면도에서는 모두 한 색으로 채우고, 3D 단면 상자에서는 비치는 재료를 색마다 따로 센다 */
    const solid = meshes.filter((m) => !glassIn(m));
    const clear = new Map<string, { glass: CapGlass; list: THREE.Mesh[] }>();
    for (const m of meshes) {
      const glass = glassIn(m);
      if (!glass) continue;
      const g = clear.get(look(glass));
      if (g) g.list.push(m);
      else clear.set(look(glass), { glass, list: [m] });
    }
    this.planes.forEach((plane, i) => {
      // 평면도·단면도는 절단면만 채운다 — 레빗처럼 뷰 깊이 면은 채우지 않음
      if (this.planMode && i !== this.cutIndex) return;
      const count = (list: readonly THREE.Mesh[], order: number, step: number, see: boolean) => {
        const back = stencilMat(plane, THREE.BackSide, THREE.IncrementWrapStencilOp, see);
        const front = stencilMat(plane, THREE.FrontSide, THREE.DecrementWrapStencilOp, see);
        for (const mesh of list) {
          mesh.updateWorldMatrix(true, false);
          for (const [mat, k] of [[back, 0], [front, 1]] as const) {
            const s = new THREE.Mesh(mesh.geometry, mat);
            s.matrixAutoUpdate = false;
            s.matrix.copy(mesh.matrixWorld);
            s.renderOrder = order + k * step;
            this.caps.add(s);
          }
        }
      };
      count(solid, i * 3 + 1, 0.1, false);
      this.caps.add(this.capPlanes[i]!);
      // 비치는 면은 불투명한 것과 유리의 겉면을 다 그린 뒤에 (three.js는 transparent인 것을 나중에 그린다). 잘린 선(19)보다는 먼저
      [...clear.values()].forEach(({ glass, list }, k) => {
        const order = 10 + i + k / clear.size;
        const step = 0.2 / clear.size;
        count(list, order, step, true);
        const base = this.capPlanes[i]!;
        const mat = this.capMats[i]!.clone();
        mat.clippingPlanes = this.capMats[i]!.clippingPlanes; // clone은 평면을 복사해 상자를 따라 움직이지 않는다
        mat.color.set(glass.color);
        Object.assign(mat, { transparent: true, opacity: glass.opacity, depthWrite: false });
        const m = new THREE.Mesh(base.geometry, mat);
        m.renderOrder = order + step * 2;
        m.onAfterRender = base.onAfterRender;
        this.glassPlanes.push({ mesh: m, plane: i });
        this.caps.add(m);
      });
    });
    this.followGlass();
    this.vp.requestRender();
  }
}

/** 요소가 평면의 한쪽에만 있는가 (잘리지 않는가) */
function misses(b: THREE.Box3, o: THREE.Vector3, n: THREE.Vector3, constant: number): boolean {
  let lo = n.dot(o) + constant;
  let hi = lo;
  for (const k of ['x', 'y', 'z'] as const) {
    const [p, q] = [n[k] * b.min[k], n[k] * b.max[k]];
    lo += Math.min(p, q);
    hi += Math.max(p, q);
  }
  return lo > 0.5 || hi < -0.5;
}

function stencilMat(plane: THREE.Plane, side: THREE.Side, op: THREE.StencilOp, transparent: boolean): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    side,
    transparent,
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
