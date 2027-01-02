// 링크 파일(밑그림) 그리기와 선 찾기. 링크 하나에 선 묶음 하나·면 묶음 하나만 써서 모서리가 수십만 개여도 그리기 명령은 두 번이다.
import * as THREE from 'three';
import { edgePolyline, type ModelEdge } from '../../geometry/modelEdges';
import type { Vec3 } from '../../geometry/workPlane';
import type { GlobalId } from '../../model/globalId';
import type { ModelStore } from '../../model/store';
import type { PartRole, Underlay, View } from '../../model/types';
import { placeMatrix } from '../../underlay/place';
import type { UnderlayGeometry, UnderlayLayer, UnderlayMaterial } from '../../underlay/types';
import type { ShownItem } from '../modelView';
import type { Viewport } from '../viewport';
import { capParts, COLOR, EDGE_HIDDEN } from '../batchDraw';
import type { UnderlayFiles } from './files';

export type UnderlayStatus = 'loading' | 'ready' | 'missing' | 'failed';

interface Item {
  u: Underlay;
  status: UnderlayStatus;
  /** 지금 화면에 올린 파일 */
  key: string;
  g: UnderlayGeometry | null;
  group: THREE.Group | null;
  lines: THREE.LineSegments | null;
  faces: THREE.Mesh | null;
  /** 링크한 .obm의 투명한 재료 */
  glass: THREE.Mesh | null;
  /** 링크한 .obm: 절대 좌표로 옮긴 솔리드 (잘린 면과 내보내기용) */
  solid: { readonly key: string; readonly mesh: THREE.Mesh; readonly caps: readonly THREE.Mesh[]; readonly each: readonly THREE.Mesh[] } | null;
  image: THREE.Mesh | null;
  /** 선 조각마다 모서리 번호 */
  segEdge: Uint32Array;
  /** 화면에 켜진 도면층 */
  on: Uint8Array;
  /** 필터로 꺼서 흐리게만 그리는 도면층 (선만, 잡히지 않음) */
  faint: Uint8Array;
  look: string;
  matrix: THREE.Matrix4;
  /** 옮기는 중의 임시 자리 */
  preview: THREE.Matrix4 | null;
  /** 복사할 자리에 보여 주는 것 (원본은 제자리) */
  ghost?: THREE.Object3D | null;
}

/** 근처 모서리 하나와 그 묶음(원·스플라인이면 전체) */
export interface NearEdge {
  readonly edge: ModelEdge;
  readonly d: number;
  readonly whole: readonly ModelEdge[] | null;
}

const GRAY = 0x8b95a1;
const PICKED = 0x1f6fd1;
const FAINT = 0xdde1e6;
const GRAY_FACE = 0xb9c1c9;
const GRAY_SOLID = 0xe3e7ec;
const TEXT_MIN_PX = 5;
const TEXT_MAX = 3000;

/** 흰 바탕에서 보이게: 밝은 색(흰색·노란색)은 어둡게 */
export function onWhite(c: number): number {
  let [r, g, b] = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
  const L = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (L > 0.9 && Math.max(r, g, b) - Math.min(r, g, b) < 30) return 0x3a4046;
  if (L > 0.45) [r, g, b] = [r, g, b].map((v) => Math.round((v * 0.45) / L)) as [number, number, number];
  return (r << 16) | (g << 8) | b;
}

export class UnderlayView {
  private readonly items = new Map<GlobalId, Item>();
  private readonly canvas = document.createElement('canvas');
  private view: View | undefined;
  private clip: THREE.Plane[] | null = null;
  /** 숨긴 것을 표시하는 동안 다른 색으로 그릴 링크 */
  private marked: ReadonlySet<GlobalId> = new Set();
  /** 이 뷰에서 숨긴 링크 */
  private temp: ReadonlySet<GlobalId> = new Set();
  /** 고른 링크: 선을 파랗게 그린다 */
  selected: GlobalId | null = null;
  /** 뷰가 재료의 색으로 그리는가 (링크한 .obm이 따른다) */
  tinted = false;
  /** 뷰가 모서리 선을 숨기는가. 3D 링크만 따른다: 도면은 선이 곧 내용이다 */
  edgesOff = false;
  /** 와이어프레임: 3D 링크의 면을 그리지 않는다 */
  wire = false;
  /** 읽기가 끝나거나 실패하면 */
  onChange: ((id: GlobalId) => void) | null = null;

  constructor(
    private readonly vp: Viewport,
    private readonly store: ModelStore,
    private readonly files: UnderlayFiles,
  ) {
    this.canvas.className = 'underlay-text';
    this.canvas.dataset.testid = 'underlay-text';
    vp.onRender(() => this.drawTexts());
  }

  status(id: GlobalId): UnderlayStatus {
    return this.items.get(id)?.status ?? 'loading';
  }
  geometry(id: GlobalId): UnderlayGeometry | null {
    return this.items.get(id)?.g ?? null;
  }
  get busy(): boolean {
    return [...this.items.values()].some((i) => i.status === 'loading');
  }

  /** 문서·뷰에 맞춘다. 바뀐 것만 새로 만든다 */
  sync(view: View | undefined, clip: THREE.Plane[] | null, hidden: ReadonlySet<GlobalId> = new Set(), marked: ReadonlySet<GlobalId> = new Set()): void {
    this.view = view;
    this.temp = hidden;
    this.marked = marked;
    this.clip = clip;
    const q = this.store.query();
    const list = q.underlays();
    const alive = new Set(list.map((u) => u.id));
    for (const [id, it] of this.items)
      if (!alive.has(id)) {
        this.unload(it);
        this.items.delete(id);
        this.version++;
        this.vp.requestRender();
      }
    for (const u of list) {
      let it = this.items.get(u.id);
      if (!it) {
        it = { u, status: 'loading', key: '', g: null, group: null, lines: null, faces: null, glass: null, solid: null, image: null, segEdge: new Uint32Array(), on: new Uint8Array(), faint: new Uint8Array(), look: '', matrix: new THREE.Matrix4(), preview: null };
        this.items.set(u.id, it);
      }
      it.u = u;
      this.load(it);
      this.update(it);
    }
  }

  private load(it: Item): void {
    const { u } = it;
    const key = `${u.format}:${u.fileId}:${u.page ?? 1}`;
    if (it.key === key && it.status !== 'missing') return;
    const p = this.files.read(u.fileId, u.format, u.page, u.fileName);
    if (!p) {
      if (it.key !== key) this.unload(it);
      it.key = key;
      it.status = 'missing';
      return;
    }
    it.key = key;
    it.status = 'loading';
    p.then(
      (g) => {
        if (it.key !== key || this.items.get(u.id) !== it) return;
        this.unload(it);
        it.status = 'ready';
        it.g = g;
        this.build(it, g);
        this.update(it);
        this.vp.requestRender();
        this.onChange?.(u.id);
      },
      (e: unknown) => {
        if (it.key !== key) return;
        console.warn('링크 파일을 읽지 못함', e);
        this.unload(it);
        it.status = 'failed';
        this.onChange?.(u.id);
      },
    );
  }

  private unload(it: Item): void {
    if (it.group) this.vp.scene.remove(it.group);
    it.ghost?.removeFromParent();
    it.ghost = null;
    it.solid = null; // 그리기에 직접 쓰지 않아 놓기만 하면 된다
    for (const o of [it.lines, it.faces, it.glass, it.image]) {
      o?.geometry.dispose();
      const m = o?.material as THREE.MeshBasicMaterial | undefined;
      m?.map?.dispose();
      m?.dispose();
    }
    it.group = it.lines = it.faces = it.glass = it.image = it.g = null;
    it.look = '';
  }

  private build(it: Item, g: UnderlayGeometry): void {
    const b = it.u.base;
    const pos: number[] = [];
    const seg: number[] = [];
    for (let i = 0; i < g.arc.length; i++) {
      const pts = edgePolyline(fileEdge(g, i));
      for (let k = 1; k < pts.length; k++) {
        const [p, q] = [pts[k - 1]!, pts[k]!];
        pos.push(p[0] - b[0], p[1] - b[1], p[2] - b[2], q[0] - b[0], q[1] - b[1], q[2] - b[2]);
        seg.push(i);
      }
    }
    it.segEdge = Uint32Array.from(seg);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    it.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true }));
    it.group = new THREE.Group();
    it.group.matrixAutoUpdate = false;
    it.group.userData.underlay = it.u.id;
    it.group.add(it.lines);
    if (g.triLayer.length) {
      const fg = new THREE.BufferGeometry();
      const fp = new Float32Array(g.tris.length);
      for (let i = 0; i < fp.length; i++) fp[i] = g.tris[i]! - b[i % 3]!;
      fg.setAttribute('position', new THREE.BufferAttribute(fp, 3));
      fg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(fp.length), 3));
      fg.computeVertexNormals();
      const opt = { vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 };
      it.faces = new THREE.Mesh(fg, g.solid ? new THREE.MeshLambertMaterial(opt) : new THREE.MeshBasicMaterial({ ...opt, transparent: true, opacity: 0.35, depthWrite: false }));
      it.faces.castShadow = it.faces.receiveShadow = !!g.solid;
      it.group.add(it.faces);
      if (g.model?.materials.some((m) => m.transparency)) {
        // 위치와 법선은 함께 쓰고 색에만 불투명도를 더한다
        const gg = new THREE.BufferGeometry();
        gg.setAttribute('position', fg.getAttribute('position'));
        gg.setAttribute('normal', fg.getAttribute('normal'));
        gg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.triLayer.length * 12), 4));
        it.glass = new THREE.Mesh(gg, new THREE.MeshLambertMaterial({ ...opt, transparent: true, depthWrite: false }));
        it.group.add(it.glass);
      }
    }
    if (g.image) {
      const { bitmap, w, h } = g.image;
      const ig = new THREE.BufferGeometry();
      const [x, y, z] = [-b[0], -b[1], -b[2]];
      ig.setAttribute('position', new THREE.Float32BufferAttribute([x, y, z, x + w, y, z, x + w, y + h, z, x, y + h, z], 3));
      // ImageBitmap은 뒤집어 올릴 수 없어 좌표를 뒤집는다
      ig.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
      ig.setIndex([0, 1, 2, 0, 2, 3]);
      const map = new THREE.Texture(bitmap as unknown as HTMLImageElement);
      map.flipY = false;
      map.colorSpace = THREE.SRGBColorSpace;
      map.needsUpdate = true;
      it.image = new THREE.Mesh(ig, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 3 }));
      it.image.renderOrder = -1;
      it.group.add(it.image);
    }
    this.vp.scene.add(it.group);
  }

  /** 이 뷰에서 보이는가. 도면(평면)은 그 도면을 정면으로 보는 뷰와 3D 뷰에서만 */
  private shown(it: Item): { on: boolean; clip: boolean } {
    const { u, g } = it;
    const v = this.view;
    if (u.hidden || this.temp.has(u.id) || !g || !v) return { on: false, clip: false };
    if (g.solid || v.viewType === '3d') return { on: true, clip: true };
    if (v.viewType === 'plan') return { on: !u.upright && v.levelId === u.levelId, clip: false };
    if (!u.upright) return { on: false, clip: false };
    const n = new THREE.Vector3().setFromMatrixColumn(it.matrix, 2).normalize();
    return { on: Math.abs(n.dot(this.vp.camera.getWorldDirection(new THREE.Vector3()))) > 0.999, clip: false };
  }

  private update(it: Item): void {
    this.version++;
    const { u, g } = it;
    const z = this.store.query().get(u.levelId, 'level')?.elevation ?? 0;
    it.matrix = placeMatrix(u, z);
    if (!g || !it.group || !it.lines) return;
    // 기준점이 바뀌면 버퍼를 다시 (다시 로드 뒤 등)
    const at = u.base.join();
    if (it.group.userData.base !== undefined && it.group.userData.base !== at) {
      const [key, status] = [it.key, it.status];
      this.unload(it);
      Object.assign(it, { g, key, status });
      this.build(it, g);
    }
    const group = it.group!;
    group.userData.base = at;
    group.matrix.copy(it.preview ?? placeMatrix(u, z, true));
    group.matrixWorldNeedsUpdate = true;
    const s = this.shown(it);
    group.visible = s.on;
    const lm = it.lines.material as THREE.LineBasicMaterial;
    const picked = u.id === this.selected;
    for (const m of [it.faces, it.glass]) if (m && g.solid) (m.material as THREE.Material).visible = !this.wire;
    it.lines!.visible = !this.edgesOff || !g.solid || picked || this.marked.has(u.id);
    if (lm.vertexColors === picked) {
      lm.vertexColors = !picked;
      lm.color.set(picked ? PICKED : 0xffffff);
      lm.needsUpdate = true;
    }
    for (const o of [it.lines, it.faces, it.glass, it.image]) {
      const m = o?.material as THREE.Material | undefined;
      const planes = s.clip ? this.clip : null;
      if (m && m.clippingPlanes !== planes) {
        m.clippingPlanes = planes;
        m.needsUpdate = true;
      }
    }
    // 평면도·입면도·단면도에서 그림은 바탕: 높이와 관계없이 모델보다 먼저 그린다 (낮춘 바닥을 가리지 않게).
    // three.js는 불투명한 것부터 그리므로 transparent를 끄고 섞기만 직접 한다
    const back = !!this.view && this.view.viewType !== '3d';
    const im = it.image?.material as THREE.MeshBasicMaterial | undefined;
    if (im && im.transparent === back) {
      im.transparent = im.depthTest = !back;
      im.blending = back ? THREE.CustomBlending : THREE.NormalBlending;
      im.blendSrcAlpha = back ? THREE.OneFactor : null;
      im.blendDstAlpha = back ? THREE.OneMinusSrcAlphaFactor : null;
      im.needsUpdate = true;
    }
    const v = this.view;
    const shows = (p: PartRole | undefined) => !p || !v?.showParts || v.showParts.includes(p);
    const look = `${u.colored ? 1 : 0}|${u.hiddenLayers?.join('\u0000') ?? ''}|${u.part ?? ''}|${JSON.stringify(u.layerParts ?? {})}|${v?.showParts?.join() ?? ''}|${v?.dimOthers ? 1 : 0}|${this.marked.has(u.id) ? 1 : 0}|${g.model && this.tinted ? 1 : 0}|${g.model ? this.store.query().all('part').map((p) => p.id + p.name).join() : ''}`;
    if (it.look !== look) {
      it.look = look;
      const off = new Set(u.hiddenLayers);
      const partOf = (l: UnderlayLayer) => this.partOf(u, g, l);
      it.on = Uint8Array.from(g.layers, (l) => (off.has(l.name) || !shows(partOf(l)) ? 0 : 1));
      it.faint = Uint8Array.from(g.layers, (l) => (v?.dimOthers && !off.has(l.name) && !shows(partOf(l)) ? 1 : 0));
      this.paint(it, g);
      if (it.image) {
        // 그림은 도면층이 없어 파일의 구분만 따른다
        it.image.visible = shows(u.part) || !!v?.dimOthers;
        (it.image.material as THREE.MeshBasicMaterial).opacity = shows(u.part) ? (u.colored ? 1 : 0.5) : 0.15;
      }
    }
    this.vp.requestRender();
  }

  /** 도면층의 구분: 따로 정한 것 → 우리 모델이면 그 요소의 구분 → 링크의 구분 */
  private partOf(u: Underlay, g: UnderlayGeometry, l: UnderlayLayer): PartRole | undefined {
    if (u.layerParts && Object.hasOwn(u.layerParts, l.name)) return u.layerParts[l.name];
    if (g.model) return (l.part as PartRole | undefined) ?? this.store.query().all('part').find((p) => p.name === l.name)?.id ?? u.part;
    return u.part;
  }

  /** 도면층 켜고 끄기와 색 */
  private paint(it: Item, g: UnderlayGeometry): void {
    const c = new THREE.Color();
    const fill = (geo: THREE.BufferGeometry, n: number, per: number, layer: (i: number) => number, color: (i: number) => number, gray: number, tone: (c: number) => number = onWhite, faint = false, only: ((i: number) => boolean) | null = null, alpha: ((i: number) => number) | null = null) => {
      const col = geo.getAttribute('color') as THREE.BufferAttribute;
      const idx = new Uint32Array(n * per);
      let k = 0;
      for (let i = 0; i < n; i++) {
        const mark = faint && this.marked.has(it.u.id);
        const pale = faint && !!it.faint[layer(i)];
        if (!it.on[layer(i)] && !pale) continue;
        if (only && !only(i)) continue;
        c.set(pale ? FAINT : mark ? EDGE_HIDDEN : it.u.colored ? tone(color(i)) : gray);
        for (let j = i * per; j < (i + 1) * per; j++) {
          idx[k++] = j;
          if (alpha) col.setXYZW(j, c.r, c.g, c.b, alpha(i));
          else col.setXYZ(j, c.r, c.g, c.b);
        }
      }
      col.needsUpdate = true;
      geo.setIndex(new THREE.BufferAttribute(idx.slice(0, k), 1));
    };
    const e = it.segEdge;
    const md = g.model;
    const clear = (i: number) => md!.materials[md!.triMaterial[i]!]!.transparency;
    fill(it.lines!.geometry, e.length, 2, (i) => g.edgeLayer[e[i]!]!, (i) => g.edgeColor[e[i]!]!, GRAY, md ? (v) => v : onWhite, true);
    if (it.faces) fill(it.faces.geometry, g.triLayer.length, 3, (i) => g.triLayer[i]!, (i) => (md && !this.tinted ? COLOR : g.triColor[i]!), g.solid ? GRAY_SOLID : GRAY_FACE, g.solid ? (v) => v : onWhite, false, md ? (i) => !clear(i) : null);
    if (it.glass) fill(it.glass.geometry, g.triLayer.length, 3, (i) => g.triLayer[i]!, (i) => (this.tinted ? g.triColor[i]! : COLOR), GRAY_SOLID, (v) => v, false, (i) => !!clear(i), (i) => 1 - clear(i) / 100);
  }

  /** 옮기는 중: 모델 좌표에서의 변환을 얹어 보여 준다. null이면 원래 자리 */
  preview(id: GlobalId, T: THREE.Matrix4 | null, copy = false): void {
    const it = this.items.get(id);
    if (!it) return;
    const z = this.store.query().get(it.u.levelId, 'level')?.elevation ?? 0;
    if (it.ghost && !(T && copy)) {
      it.ghost.removeFromParent();
      it.ghost = null;
      this.vp.requestRender();
    }
    if (T && copy) {
      if (!it.group) return;
      if (!it.ghost) it.group.parent?.add((it.ghost = it.group.clone())); // 형상과 재질은 함께 쓴다
      it.ghost!.matrix.copy(T).multiply(placeMatrix(it.u, z, true));
      it.ghost!.matrixWorldNeedsUpdate = true;
      this.vp.requestRender();
      T = null;
    }
    it.preview = T && T.clone().multiply(placeMatrix(it.u, z, true));
    this.update(it);
  }

  /** 커서 근처(px)의 보이는 모서리, 가까운 것부터. 좌표는 모델의 절대 좌표 */
  near(m: { x: number; y: number }, px: number, max = 40, except: GlobalId | null = null): NearEdge[] {
    const out: NearEdge[] = [];
    for (const { it, i, d } of this.scan(m)) {
      if (d >= px || out.length >= max) break;
      if (it.u.id === except) continue;
      const edge = this.placed(it, i);
      if (this.shown(it).clip && !edge.pts.some((p) => this.vp.unclipped(new THREE.Vector3(...p), 1))) continue;
      const grp = it.g!.edgeGroup[i]!;
      out.push({ edge, d, whole: grp < 0 ? null : this.groupOf(it, grp) });
    }
    return out;
  }

  /** 클릭한 자리(px 안)의 링크와 그 선 위의 점. 그림은 선이 없어 테두리로 고른다 */
  pick(m: { x: number; y: number }, px: number): { id: GlobalId; at: Vec3 } | null {
    if (this.vp.isPerspective) return null;
    let best: { id: GlobalId; at: Vec3; d: number } | null = null;
    const along = (id: GlobalId, pts: readonly Vec3[]) => {
      for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1]!, pts[k]!];
        const [p, q] = [this.vp.toScreen(...a), this.vp.toScreen(...b)];
        const [dx, dy] = [q.x - p.x, q.y - p.y];
        const r = Math.max(0, Math.min(1, ((m.x - p.x) * dx + (m.y - p.y) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(p.x + dx * r - m.x, p.y + dy * r - m.y);
        if (d < px && (!best || d < best.d)) best = { id, d, at: [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r] };
      }
    };
    for (const { it, i, d } of this.scan(m)) {
      if (d >= px) break;
      const edge = this.placed(it, i);
      if (this.shown(it).clip && !edge.pts.some((p) => this.vp.unclipped(new THREE.Vector3(...p), 1))) continue;
      along(it.u.id, edgePolyline(edge));
      break; // 가까운 것부터 온다
    }
    for (const it of this.items.values()) {
      const im = it.g?.image;
      if (!im || !it.image?.visible || !this.shown(it).on) continue;
      along(it.u.id, [[0, 0], [im.w, 0], [im.w, im.h], [0, im.h], [0, 0]].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(it.matrix).toArray() as Vec3));
    }
    return best;
  }

  private scanned: { key: string; found: { it: Item; i: number; d: number }[] } | null = null;
  /** 링크나 뷰가 바뀐 횟수 */
  private version = 0;

  /** 마우스에서 60 px 안의 모든 모서리. 마우스가 한 번 움직일 때 여러 도구가 부르므로 같은 자리면 다시 쓴다 */
  private scan(m: { x: number; y: number }): { it: Item; i: number; d: number }[] {
    const px = 60;
    if (this.vp.isPerspective) return []; // 아래 셈은 직교 투영에서만 맞다. 투시 뷰에서는 밑그림에 스냅하지 않는다
    const cam = this.vp.camera;
    const key = [m.x, m.y, this.version, this.vp.width, this.vp.height, ...cam.matrixWorld.elements, ...cam.projectionMatrix.elements].join();
    if (this.scanned?.key === key) return this.scanned.found;
    const found: { it: Item; i: number; d: number }[] = [];
    const { camera } = this.vp;
    const [W, H] = [this.vp.width, this.vp.height];
    for (const it of this.items.values()) {
      const g = it.g;
      const s = this.shown(it);
      if (!g || !s.on) continue;
      // 직교 투영이라 화면 좌표 = 파일 좌표의 일차식
      const M = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(it.matrix).elements;
      const [ax, bx, cx, dx] = [(M[0]! * W) / 2, (M[4]! * W) / 2, (M[8]! * W) / 2, ((M[12]! + 1) * W) / 2];
      const [ay, by, cy, dy] = [(-M[1]! * H) / 2, (-M[5]! * H) / 2, (-M[9]! * H) / 2, ((1 - M[13]!) * H) / 2];
      const E = g.edges;
      const { x: mx, y: my } = m;
      for (let i = 0, o = 0; i < g.arc.length; i++, o += 9) {
        if (!it.on[g.edgeLayer[i]!]) continue;
        const X0 = ax * E[o]! + bx * E[o + 1]! + cx * E[o + 2]! + dx;
        const Y0 = ay * E[o]! + by * E[o + 1]! + cy * E[o + 2]! + dy;
        const X1 = ax * E[o + 3]! + bx * E[o + 4]! + cx * E[o + 5]! + dx;
        const Y1 = ay * E[o + 3]! + by * E[o + 4]! + cy * E[o + 5]! + dy;
        // 호는 현에서 볼록한 만큼 넓게 걸러 낸 뒤 정확히 잰다
        const grow = px + (g.arc[i] ? 2.5 * Math.hypot(ax * E[o + 6]! + bx * E[o + 7]! + cx * E[o + 8]! + dx - (X0 + X1) / 2, ay * E[o + 6]! + by * E[o + 7]! + cy * E[o + 8]! + dy - (Y0 + Y1) / 2) : 0);
        if (mx < Math.min(X0, X1) - grow || mx > Math.max(X0, X1) + grow || my < Math.min(Y0, Y1) - grow || my > Math.max(Y0, Y1) + grow) continue;
        let d: number;
        if (!g.arc[i]) d = segDist(mx, my, X0, Y0, X1, Y1);
        else {
          const p = edgePolyline(fileEdge(g, i)).map((v) => [ax * v[0] + bx * v[1] + cx * v[2] + dx, ay * v[0] + by * v[1] + cy * v[2] + dy] as const);
          d = Infinity;
          for (let k = 1; k < p.length; k++) d = Math.min(d, segDist(mx, my, p[k - 1]![0], p[k - 1]![1], p[k]![0], p[k]![1]));
        }
        if (d < px) found.push({ it, i, d });
      }
    }
    found.sort((a, b) => a.d - b.d);
    const seen = this.dropHidden(m, found);
    this.scanned = { key, found: seen };
    return seen;
  }

  /** 3D 링크: 커서 자리의 앞면보다 뒤에 있는 모서리는 뺀다 (벽 너머의 선이 잡히지 않게) */
  private dropHidden(m: { x: number; y: number }, found: { it: Item; i: number; d: number }[]): typeof found {
    if (!found.some((f) => f.it.g!.solid)) return found;
    const r = this.vp.canvas.getBoundingClientRect();
    const ray = this.vp.ray({ clientX: r.left + m.x, clientY: r.top + m.y });
    const f = ray.direction;
    let front = Infinity;
    for (const it of this.items.values()) if (it.g?.solid && this.shown(it).on) front = Math.min(front, this.frontOf(it, ray));
    if (front === Infinity) return found;
    front += ray.origin.dot(f);
    const wpp = this.vp.worldPerPixel();
    return found.filter((x) => {
      if (!x.it.g!.solid) return true;
      const e = this.placed(x.it, x.i).pts;
      const depth = Math.min(...e.map((p) => p[0] * f.x + p[1] * f.y + p[2] * f.z));
      return depth < front + (x.d + 15) * wpp * 3;
    });
  }

  /** 광선이 처음 만나는 보이는 면까지의 거리. 삼각형이 수십만 개라 three.js 광선 검사 대신 숫자 배열을 바로 훑는다 */
  private frontOf(it: Item, ray: THREE.Ray): number {
    const g = it.g!;
    const inv = it.matrix.clone().invert();
    const o = ray.origin.clone().applyMatrix4(inv);
    const d = ray.origin.clone().add(ray.direction).applyMatrix4(inv).sub(o); // 길이를 그대로 두어 t = 모델에서의 거리
    const T = g.tris;
    let best = Infinity;
    const p = new THREE.Vector3();
    for (let i = 0, k = 0; i < g.triLayer.length; i++, k += 9) {
      const ax = T[k]! - o.x, ay = T[k + 1]! - o.y, az = T[k + 2]! - o.z;
      const bx = T[k + 3]! - o.x, by = T[k + 4]! - o.y, bz = T[k + 5]! - o.z;
      const cx = T[k + 6]! - o.x, cy = T[k + 7]! - o.y, cz = T[k + 8]! - o.z;
      // 광선이 세 변의 같은 쪽을 지나는가 (부피의 부호)
      const u = d.x * (cy * bz - cz * by) + d.y * (cz * bx - cx * bz) + d.z * (cx * by - cy * bx);
      const v = d.x * (ay * cz - az * cy) + d.y * (az * cx - ax * cz) + d.z * (ax * cy - ay * cx);
      if (u < 0 !== v < 0 && u !== 0 && v !== 0) continue;
      const w = d.x * (by * az - bz * ay) + d.y * (bz * ax - bx * az) + d.z * (bx * ay - by * ax);
      if ((w < 0 !== u < 0 && u !== 0 && w !== 0) || (w < 0 !== v < 0 && v !== 0 && w !== 0)) continue;
      const s = u + v + w;
      if (!s || !it.on[g.triLayer[i]!]) continue;
      const hx = (u * ax + v * bx + w * cx) / s, hy = (u * ay + v * by + w * cy) / s, hz = (u * az + v * bz + w * cz) / s;
      const t = (hx * d.x + hy * d.y + hz * d.z) / (d.x * d.x + d.y * d.y + d.z * d.z);
      if (t <= 0 || t >= best) continue;
      if (this.vp.clipPlanes && !this.vp.unclipped(p.copy(ray.origin).addScaledVector(ray.direction, t))) continue;
      best = t;
    }
    return best;
  }

  // ── 링크한 .obm: 요소처럼 자르고 내보낸다 ──
  /** 재료의 키 → 재료 (잘린 면과 내보내기에서 우리 재료의 id 자리에 쓴다) */
  material(key: string | null): UnderlayMaterial | null {
    const [id, n] = key?.split('|') ?? [];
    return (n && this.items.get(id as GlobalId)?.g?.model?.materials[Number(n)]) || null;
  }
  private models(): { it: Item; g: UnderlayGeometry }[] {
    return [...this.items.values()].flatMap((it) => (it.g?.model && !it.preview && this.shown(it).on ? [{ it, g: it.g }] : []));
  }
  /** 켜진 도면층의 솔리드를 절대 좌표의 메시로: 통째로 하나(면 채우기)와 물체마다 하나(잘린 선. 이웃한 벽끼리 이어진 선을 빼려면 따로여야 한다) */
  private solidOf(it: Item, g: UnderlayGeometry): NonNullable<Item['solid']> {
    const key = `${it.key}|${this.tinted ? 1 : 0}|${it.on.join('')}|${it.matrix.elements.join()}`;
    if (it.solid?.key === key) return it.solid;
    const { triMaterial, apart } = g.model!;
    const list = [...triMaterial.keys()].filter((i) => it.on[g.triLayer[i]!]).sort((a, b) => g.triOwner[a]! - g.triOwner[b]! || triMaterial[a]! - triMaterial[b]! || a - b);
    const pos = new Float32Array(list.length * 9);
    const p = new THREE.Vector3();
    const cuts: { material: GlobalId; start: number; count: number; owner: number }[] = [];
    list.forEach((i, n) => {
      for (let k = 0; k < 9; k += 3) p.set(g.tris[i * 9 + k]!, g.tris[i * 9 + k + 1]!, g.tris[i * 9 + k + 2]!).applyMatrix4(it.matrix).toArray(pos, n * 9 + k);
      const material = `${it.u.id}|${triMaterial[i]}` as GlobalId;
      const last = cuts.at(-1);
      if (last?.material === material && last.owner === g.triOwner[i]) last.count += 3;
      else cuts.push({ material, start: n * 3, count: 3, owner: g.triOwner[i]! });
    });
    const meshOf = (own: typeof cuts) => {
      const from = own[0]?.start ?? 0;
      const n = own.reduce((k, c) => k + c.count, 0);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(from * 3, (from + n) * 3), 3));
      geo.userData.cuts = own.map((c) => ({ material: c.material, start: c.start - from, count: c.count }));
      if (apart.has(own[0]?.owner ?? -1)) geo.userData.apart = true;
      return new THREE.Mesh(geo);
    };
    const byOwner = new Map<number, typeof cuts>();
    for (const c of cuts) (byOwner.get(c.owner) ?? byOwner.set(c.owner, []).get(c.owner)!).push(c);
    const whole = meshOf(cuts);
    delete whole.geometry.userData.apart;
    const colorOf = new Map(cuts.map((c) => [c.material as string, g.triColor[list[c.start / 3]!]!]));
    const caps = capParts(whole.geometry, (m) => ({ transparency: this.material(m)?.transparency ?? 0, hatch: this.material(m)?.hatch, color: this.tinted ? `#${(colorOf.get(m!) ?? COLOR).toString(16).padStart(6, '0')}` : null }));
    return (it.solid = { key, mesh: whole, caps, each: [...byOwner.values()].map(meshOf) });
  }
  /** 보이는 .obm 링크마다의 솔리드 (잘린 면 채우기, 범위) */
  cutMeshes(): THREE.Mesh[] {
    return this.models().flatMap(({ it, g }) => this.solidOf(it, g).caps);
  }
  /** 물체마다의 솔리드 (잘린 선) */
  cutBodies(): THREE.Mesh[] {
    return this.models().flatMap(({ it, g }) => this.solidOf(it, g).each);
  }
  /** 보이는 .obm 링크를 요소처럼 (도면·스케치업 내보내기) */
  shownItems(): ShownItem[] {
    return this.models().map(({ it, g }): ShownItem => {
      const geo = this.solidOf(it, g).mesh.geometry;
      const p = new THREE.Vector3();
      const at = (a: Float64Array, i: number) => p.set(a[i]!, a[i + 1]!, a[i + 2]!).applyMatrix4(it.matrix).toArray();
      const dir = (a: Float64Array, i: number) => p.set(a[i]!, a[i + 1]!, a[i + 2]!).transformDirection(it.matrix).toArray();
      const edges: number[] = [];
      for (let i = 0; i < g.arc.length; i++) if (it.on[g.edgeLayer[i]!]) edges.push(...at(g.edges, i * 9), ...at(g.edges, i * 9 + 3));
      const { outline: o, outlineLayer } = g.model!;
      const outline: number[] = [];
      for (let i = 0; i < outlineLayer.length; i++) if (it.on[outlineLayer[i]!]) outline.push(...at(o, i * 12), ...at(o, i * 12 + 3), ...dir(o, i * 12 + 6), ...dir(o, i * 12 + 9));
      return { id: it.u.id, pos: geo.getAttribute('position').array, index: null, z: 0, cuts: geo.userData.cuts, edges, outline };
    });
  }

  /** 보이는 3D 링크의 면들 (가림·면 고르기용) */
  solidMeshes(): THREE.Mesh[] {
    return [...this.items.values()].filter((it) => it.g?.solid && it.faces && this.shown(it).on).map((it) => it.faces!);
  }

  /** 면 고르기: 맞은 삼각형이 속한 물체만 절대 좌표의 메시로 */
  faceData(mesh: THREE.Mesh, faceIndex: number): { pos: Float64Array; tri: number } | null {
    const it = [...this.items.values()].find((x) => x.faces === mesh);
    const g = it?.g;
    if (!it || !g) return null;
    const hit = Math.floor(mesh.geometry.getIndex()!.getX(faceIndex * 3) / 3);
    const owner = g.triOwner[hit]!;
    const out: number[] = [];
    let tri = 0;
    const p = new THREE.Vector3();
    for (let i = 0; i < g.triOwner.length; i++) {
      if (g.triOwner[i] !== owner) continue;
      if (i === hit) tri = out.length / 9;
      for (let k = 0; k < 9; k += 3) {
        p.set(g.tris[i * 9 + k]!, g.tris[i * 9 + k + 1]!, g.tris[i * 9 + k + 2]!).applyMatrix4(it.matrix);
        out.push(p.x, p.y, p.z);
      }
    }
    return { pos: Float64Array.from(out), tri };
  }

  private groupOf(it: Item, grp: number): ModelEdge[] {
    const g = it.g!;
    const out: ModelEdge[] = [];
    for (let i = 0; i < g.edgeGroup.length; i++) if (g.edgeGroup[i] === grp) out.push(this.placed(it, i));
    return out;
  }

  private placed(it: Item, i: number): ModelEdge {
    const pts = fileEdge(it.g!, i).pts.map((p): Vec3 => new THREE.Vector3(...p).applyMatrix4(it.matrix).toArray());
    return { owner: it.u.id, pts };
  }

  /** 화면에 켜진 것의 범위. 멀리 튀어 나간 객체에 끌려가지 않게 양 끝 0.5%는 뺀다 */
  bounds(id?: GlobalId): THREE.Box3 {
    const box = new THREE.Box3();
    for (const it of this.items.values()) {
      const g = it.g;
      if (!g || (id ? it.u.id !== id : !this.shown(it).on)) continue;
      const pts: number[][] = [[], [], []];
      const add = (a: Float64Array, o: number) => [0, 1, 2].forEach((k) => pts[k]!.push(a[o + k]!));
      for (let i = 0; i < g.arc.length; i++) if (it.on[g.edgeLayer[i]!]) add(g.edges, i * 9), add(g.edges, i * 9 + 3), g.arc[i] && add(g.edges, i * 9 + 6);
      for (let i = 0; i < g.triLayer.length; i++) if (it.on[g.triLayer[i]!]) for (let k = 0; k < 9; k += 3) add(g.tris, i * 9 + k);
      const im = g.image;
      if (im && it.image?.visible !== false) for (const p of [[0, 0, 0], [im.w, im.h, 0]]) p.forEach((v, k) => pts[k]!.push(v));
      for (const x of g.texts) if (it.on[x.layer]) x.p.forEach((v, k) => pts[k]!.push(v));
      const n = pts[0]!.length;
      if (!n) continue;
      const cut = n > 400 ? Math.floor(n * 0.005) : 0;
      const r = pts.map((v) => Float64Array.from(v).sort()).map((v) => [v[cut]!, v[n - 1 - cut]!] as const);
      box.union(new THREE.Box3(new THREE.Vector3(r[0]![0], r[1]![0], r[2]![0]), new THREE.Vector3(r[0]![1], r[1]![1], r[2]![1])).applyMatrix4(it.matrix));
    }
    return box;
  }

  /** 글자: 화면 위에 덮어 그린다. 너무 작으면 그리지 않는다 */
  private drawTexts(): void {
    const { vp, canvas } = this;
    const list = [...this.items.values()].filter((it) => it.g?.texts.length && this.shown(it).on);
    if (!list.length) return canvas.remove();
    if (!canvas.isConnected) vp.canvas.after(canvas);
    const dpr = window.devicePixelRatio;
    const [W, H] = [Math.round(vp.width * dpr), Math.round(vp.height * dpr)];
    if (canvas.width !== W || canvas.height !== H) (canvas.width = W), (canvas.height = H);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';
    ctx.font = '100px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
    let n = 0;
    const v3 = new THREE.Vector3();
    for (const it of list) {
      const M = new THREE.Matrix4().multiplyMatrices(vp.camera.projectionMatrix, vp.camera.matrixWorldInverse);
      const place = it.preview ? it.preview.clone().multiply(new THREE.Matrix4().makeTranslation(-it.u.base[0], -it.u.base[1], -it.u.base[2])) : it.matrix;
      M.multiply(place);
      const scr = (p: Vec3, dir: Vec3 | null, k: number) => {
        v3.set(p[0] + (dir ? dir[0] * k : 0), p[1] + (dir ? dir[1] * k : 0), p[2] + (dir ? dir[2] * k : 0)).applyMatrix4(M);
        return [((v3.x + 1) / 2) * vp.width, ((1 - v3.y) / 2) * vp.height] as const;
      };
      for (const x of it.g!.texts) {
        if (!it.on[x.layer]) continue;
        if (vp.isPerspective && M.elements[3]! * x.p[0] + M.elements[7]! * x.p[1] + M.elements[11]! * x.p[2] + M.elements[15]! < 1) continue; // 눈 뒤
        const o = scr(x.p, null, 0);
        const v = scr(x.p, x.v, x.h);
        const hp = Math.hypot(v[0] - o[0], v[1] - o[1]);
        if (hp < TEXT_MIN_PX || hp > 4 * vp.height) continue;
        if (o[0] < -vp.width || o[0] > 2 * vp.width || o[1] < -vp.height || o[1] > 2 * vp.height) continue;
        if (++n > TEXT_MAX) return;
        const u = scr(x.p, x.u, x.h * x.w);
        // 캐드 글자 높이 = 대문자 높이 (글꼴 크기의 약 0.72)
        const f = dpr / 72;
        ctx.setTransform((u[0] - o[0]) * f, (u[1] - o[1]) * f, -(v[0] - o[0]) * f, -(v[1] - o[1]) * f, o[0] * dpr, o[1] * dpr);
        ctx.fillStyle = `#${(it.u.colored ? onWhite(x.color) : 0x737d88).toString(16).padStart(6, '0')}`;
        const step = 120;
        const total = 72 + (x.lines.length - 1) * step;
        x.lines.forEach((line, i) => {
          const w = x.ax || x.len ? ctx.measureText(line).width : 0;
          if (x.len && w) ctx.transform((x.len * 72) / x.h / w, 0, 0, 1, 0, 0);
          ctx.fillText(line, -w * x.ax, 72 - total * (1 - x.ay) + i * step);
        });
      }
    }
  }
}

const fileEdge = (g: UnderlayGeometry, i: number): ModelEdge => {
  const [e, o] = [g.edges, i * 9];
  const at = (k: number): Vec3 => [e[o + k]!, e[o + k + 1]!, e[o + k + 2]!];
  return { owner: '', pts: g.arc[i] ? [at(0), at(6), at(3)] : [at(0), at(3)] };
};

function segDist(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  const [vx, vy] = [x1 - x0, y1 - y0];
  const k = Math.min(1, Math.max(0, ((x - x0) * vx + (y - y0) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(x0 + vx * k - x, y0 + vy * k - y);
}
