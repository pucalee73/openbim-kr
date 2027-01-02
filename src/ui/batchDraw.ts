// 묶어 그리기: 요소 수백 개를 한 덩이(묶음)로 합쳐 한 번에 그린다. 그리기 명령 수가 요소 수가 아니라 묶음 수에 비례한다.
// 요소마다의 메시(ModelView가 가진다)는 화면에 직접 올리지 않고 고르기·스냅·범위 계산에만 쓴다.
// 요소가 바뀌면 그 요소가 든 묶음에 표시만 해 두고, 화면을 그리기 직전에 표시된 묶음만 다시 만든다.
import * as THREE from 'three';
import { silhouetteCandidates } from './edgeLines';
import type { HiddenSeams } from '../geometry/flush';
import { pitch, surfaceOn, type SurfaceDress } from '../geometry/surface';
import { hatchKey } from '../geometry/hatch';
import type { CutHatch, SurfaceAnchor, SurfacePattern } from '../model/types';

export const COLOR = 0xd6d6d6;
const COLOR_SELECTED = 0xa9c8f5;
export const EDGE_COLOR = 0x1e2328;
const EDGE_SELECTED = 0x1f6fd1;
/** 뷰에서 숨긴 것을 표시할 때의 선 */
export const EDGE_HIDDEN = 0xc2287f;

/** 묶음 하나에 담는 양. 크면 그리기 명령이 줄고, 작으면 요소 하나를 고칠 때 다시 만드는 양이 준다 */
const MAX_ITEMS = 200;
const MAX_VERTS = 60_000;

/** 면을 어떻게 칠하나: 투명도(%)와 색(#rrggbb, 없으면 회색) */
export interface Paint {
  readonly transparency?: number;
  readonly color?: string | null;
  /** 공기로 채운 자리: 잘린 면을 채우지 않는다 */
  readonly hollow?: boolean;
  /** 겉면의 줄눈 */
  readonly surface?: SurfacePattern;
  /** 잘린 면의 해치 */
  readonly hatch?: CutHatch | undefined;
}
export type PaintOf = (material: string | null, finish?: string) => Paint;

/** 잘린 면을 비치게 칠할 메시의 색과 불투명도 (userData.glass). 없으면 불투명한 재료 */
export interface CapGlass {
  readonly color: number;
  readonly opacity: number;
}
const glassKey = (p: Paint) => `${p.color ?? ''}|${p.transparency}`;
const glassOf = (p: Paint): CapGlass => ({ color: p.color ? parseInt(p.color.slice(1), 16) : COLOR, opacity: 1 - p.transparency! / 100 });

/** 메시 하나를 잘린 면을 채울 조각으로: 불투명한 것 하나와 비치는 재료의 색마다 하나, 그리고 해치마다 하나 (userData.hatch. 공기는 뺀다). 정점은 함께 쓴다 */
export function capParts(geo: THREE.BufferGeometry, paintOf: PaintOf): THREE.Mesh[] {
  const from = geo.getIndex()?.array;
  const groups = new Map<string, { glass?: CapGlass; index: number[] }>();
  const hatches = new Map<string, { hatch: CutHatch; index: number[] }>();
  for (const c of (geo.userData.cuts ?? []) as readonly { material: string | null; finish?: string; start: number; count: number }[]) {
    const p = paintOf(c.material, c.finish);
    if (p.hollow) continue;
    const key = p.transparency ? glassKey(p) : '';
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { ...(key ? { glass: glassOf(p) } : {}), index: [] }));
    for (let i = c.start; i < c.start + c.count; i++) g.index.push(from ? from[i]! : i);
    if (!p.hatch) continue;
    const h = hatches.get(hatchKey(p.hatch)) ?? { hatch: p.hatch, index: [] };
    hatches.set(hatchKey(p.hatch), h);
    for (let i = c.start; i < c.start + c.count; i++) h.index.push(from ? from[i]! : i);
  }
  return [...groups.values(), ...hatches.values()].map(({ glass, hatch, index }: { glass?: CapGlass; hatch?: CutHatch; index: number[] }) => {
    const m = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', geo.getAttribute('position')).setIndex(index));
    if (glass) m.userData.glass = glass;
    if (hatch) m.userData.hatch = hatch;
    return m;
  });
}

/** 묶음에 넣을 요소 하나. mesh의 첫 자식 = 모서리선, userData.inkEdges = 거기서 골라 숨긴 선까지 뺀 것(있을 때만), userData.shownEdges = 이어진 면의 선을 뺀 것(고르면 요소의 윤곽 전부), userData.hiddenSeams = 그 뺀 선의 자리, userData.silCands = 곡면 윤곽선 후보 */
interface Item {
  mesh: THREE.Mesh;
  selected: boolean;
  verts: number;
  batch: Batch;
}

interface Batch {
  readonly items: Set<Item>;
  verts: number;
  dirty: boolean;
  readonly faces: THREE.Mesh;
  /** 투명한 재료의 면 */
  readonly glass: THREE.Mesh;
  /** 잘린 면을 채울 투명한 면, 색과 투명도마다 (공기는 뺀 것). 그리지는 않는다 */
  readonly glassCuts: Map<string, THREE.Mesh>;
  /** 해치마다 그 재료들의 면 (도면 뷰의 잘린 면). 그리지는 않는다 */
  readonly hatchCuts: Map<string, THREE.Mesh>;
  readonly edges: THREE.LineSegments;
  /** 숨긴 선의 자리를 면과 같은 색으로 메우는 띠: 뒤의 면이 한 픽셀쯤 비치는 것을 막는다 */
  readonly seams: THREE.Mesh;
  readonly outline: THREE.LineSegments;
}

export class BatchDraw {
  readonly group = new THREE.Group();
  private readonly items = new Map<string, Item>();
  private readonly batches: Batch[] = [];
  private readonly faceMat = faceMaterial();
  /** 투명한 면: 뒤를 가리지 않고, 정점 색의 넷째 값이 불투명도 */
  private readonly glassMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  private readonly screenH = { value: 1000 };
  private readonly seamMat = seamMaterial(this.screenH);
  private readonly edgeMat = new THREE.LineBasicMaterial({ vertexColors: true });
  private readonly outlineMat = silhouetteMaterial();

  /**
   * @param faded 흐리게: 구성 필터로 끈 것. 다른 요소를 가리지 않는다
   * @param paintOf 재료와 마감색 → 투명도와 색
   */
  constructor(scene: THREE.Scene, private readonly faded = false, private readonly paintOf: PaintOf = () => ({})) {
    scene.add(this.group);
    if (faded) {
      for (const [m, opacity] of [[this.faceMat, 0.1], [this.edgeMat, 0.22], [this.outlineMat, 0.22]] as const) Object.assign(m, { transparent: true, opacity, depthWrite: false });
    }
    // 그리기 직전 (화면 갱신과 화면 저장 모두)
    const before = scene.onBeforeRender;
    scene.onBeforeRender = (...a) => {
      before.apply(scene, a);
      this.screenH.value = a[0]?.domElement?.height || 1000;
      this.flush();
    };
  }

  set(id: string, mesh: THREE.Mesh, selected: boolean): void {
    this.remove(id);
    const verts = mesh.geometry.getAttribute('position')?.count ?? 0;
    const batch = this.batches.find((b) => !b.items.size || (b.items.size < MAX_ITEMS && b.verts + verts <= MAX_VERTS)) ?? this.addBatch();
    const it: Item = { mesh, selected, verts, batch };
    batch.items.add(it);
    batch.verts += verts;
    batch.dirty = true;
    this.items.set(id, it);
  }

  remove(id: string): void {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    it.batch.items.delete(it);
    it.batch.verts -= it.verts;
    it.batch.dirty = true;
  }

  setSelected(id: string, selected: boolean): void {
    const it = this.items.get(id);
    if (!it || it.selected === selected) return;
    it.selected = selected;
    it.batch.dirty = true;
  }

  /** 요소의 보임(mesh.visible)이 바뀌었다 */
  touch(id: string): void {
    const it = this.items.get(id);
    if (it) it.batch.dirty = true;
  }

  /** 재료의 투명도나 색이 바뀌었다 */
  refresh(): void {
    for (const b of this.batches) b.dirty = true;
  }

  private edgesOn = true;
  /** 모서리선을 그리는가. 꺼도 고른 것과 표시한 것의 선은 그린다 */
  setEdges(on: boolean): void {
    if (this.edgesOn === on) return;
    this.edgesOn = on;
    this.refresh();
  }

  /** 와이어프레임: 면을 그리지 않아 뒤의 선까지 다 보인다 */
  setWire(on: boolean): void {
    for (const m of [this.faceMat, this.glassMat, this.seamMat]) m.visible = !on;
  }

  setClipping(planes: THREE.Plane[] | null): void {
    for (const m of [this.faceMat, this.glassMat, this.seamMat, this.edgeMat, this.outlineMat]) {
      if (m.clippingPlanes === planes) continue;
      m.clippingPlanes = planes;
      m.clipShadows = true; // 잘라 낸 부분은 그림자도 없다
      m.needsUpdate = true;
    }
  }

  /** 면을 그리는 메시들 (잘린 면 채움용). 묶음은 비어도 버리지 않으므로 geometry가 바뀌지 않는다 */
  faceMeshes(): THREE.Mesh[] {
    this.flush(); // 투명한 면이 있는지는 만들어 봐야 안다
    return this.batches.flatMap((b) => [b.faces, ...b.glassCuts.values(), ...b.hatchCuts.values()]);
  }

  private addBatch(): Batch {
    const b: Batch = {
      items: new Set(),
      verts: 0,
      dirty: true,
      faces: new THREE.Mesh(new THREE.BufferGeometry(), this.faceMat),
      glass: new THREE.Mesh(new THREE.BufferGeometry(), this.glassMat),
      glassCuts: new Map(),
      hatchCuts: new Map(),
      seams: new THREE.Mesh(new THREE.BufferGeometry(), this.seamMat),
      edges: new THREE.LineSegments(new THREE.BufferGeometry(), this.edgeMat),
      outline: new THREE.LineSegments(new THREE.BufferGeometry(), this.outlineMat),
    };
    this.batches.push(b);
    b.seams.renderOrder = -1; // 모서리선보다 먼저
    // 그림자: 비치는 재료와 흐린 것은 그림자를 만들지 않는다
    b.faces.castShadow = !this.faded;
    b.faces.receiveShadow = b.seams.receiveShadow = b.glass.receiveShadow = !this.faded;
    this.group.add(b.faces, b.glass, b.seams, b.edges, b.outline);
    return b;
  }

  /** 바뀐 묶음만 다시 만든다 */
  flush(): void {
    for (const b of this.batches) {
      if (!b.dirty) continue;
      b.dirty = false;
      build(b, this.faded, this.paintOf, this.edgesOn);
    }
  }
}

function build(b: Batch, faded: boolean, paintOf: PaintOf, edges: boolean): void {
  const list = [...b.items].filter((it) => (faded || it.mesh.visible) && it.verts && (it.selected || !it.mesh.userData.empty)); // 구멍만 있는 개구부는 골랐을 때만
  const lined = (it: Item) => edges || it.selected || !!it.mesh.userData.marked;
  const edgeOf = (it: Item) => !lined(it) ? undefined : (!it.selected && ((it.mesh.userData.inkEdges ?? it.mesh.userData.shownEdges) as THREE.BufferAttribute | undefined)) || (it.mesh.children[0] as THREE.LineSegments).geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const candsOf = (it: Item) => (lined(it) ? (it.mesh.userData.silCands as Float32Array | undefined) : undefined);
  let [nv, ni, ne, ns] = [0, 0, 0, 0];
  for (const it of list) {
    nv += it.verts;
    ni += it.mesh.geometry.getIndex()?.count ?? it.verts;
    ne += edgeOf(it)?.count ?? 0;
    ns += ((candsOf(it)?.length ?? 0) / 12) * 2;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const col = new Uint16Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const epos = new Float32Array(ne * 3);
  const ecol = new Uint16Array(ne * 3);
  const spos = new Float32Array(ns * 3);
  const scol = new Uint16Array(ns * 3);
  const n1 = new Float32Array(ns * 3);
  const n2 = new Float32Array(ns * 3);
  /** 투명한 면의 색인과 정점마다의 불투명도 */
  const gidx: number[] = [];
  const joints = faded ? null : new Joints(nv);
  const caps = new Map<string, { glass: CapGlass; index: number[] }>();
  const hatches = new Map<string, { hatch: CutHatch; index: number[] }>();
  const alpha: { at: number; opacity: number }[] = [];
  let [v, i, e, s] = [0, 0, 0, 0];
  for (const it of list) {
    const { geometry: g, position } = it.mesh;
    const z = position.z; // 요소 메시는 Z로만 옮겨져 있다
    copyUp(pos, v, g.getAttribute('position').array, it.verts, z);
    nor.set(g.getAttribute('normal').array, v * 3);
    fill(col, v, it.verts, it.selected ? COLOR_SELECTED : COLOR);
    const gi = g.getIndex()?.array;
    const n = gi?.length ?? it.verts;
    // 재료마다의 삼각형 구간 (modelView의 setCuts). 흐린 묶음은 이미 비친다
    const cuts = faded ? [] : ((g.userData.cuts ?? []) as readonly { material: string | null; finish?: string; start: number; count: number }[]).map((c) => {
      const p = paintOf(c.material, c.finish);
      return { ...c, t: p.transparency ?? 0, color: p.color, hollow: p.hollow, paint: p };
    });
    if (!it.selected) {
      for (const c of cuts) {
        if (!c.color) continue;
        const hex = parseInt(c.color.slice(1), 16);
        if (!gi) fill(col, v + c.start, c.count, hex);
        else for (let k = c.start; k < c.start + c.count; k++) fill(col, v + gi[k]!, 1, hex);
      }
    }
    for (const c of cuts) if (c.paint.surface && !c.t) joints!.add(it.mesh, c, c.paint.surface, v, it.selected ? undefined : c.color);
    const clear = cuts.filter((c) => c.t > 0).map((c) => {
      if (c.hollow) return { ...c, cap: null };
      const key = glassKey(c.paint);
      const cap = caps.get(key) ?? { glass: glassOf(c.paint), index: [] };
      caps.set(key, cap);
      return { ...c, cap: cap.index };
    });
    for (const c of cuts) {
      const { hatch } = c.paint;
      if (!hatch || c.hollow) continue;
      const own = hatches.get(hatchKey(hatch)) ?? { hatch, index: [] };
      hatches.set(hatchKey(hatch), own);
      for (let k = c.start; k < c.start + c.count; k++) own.index.push(v + (gi ? gi[k]! : k));
    }
    for (let k = 0; k < n; k++) {
      const at = v + (gi ? gi[k]! : k);
      const c = clear.length ? clear.find((x) => k >= x.start && k < x.start + x.count) : undefined;
      if (!c) idx[i++] = at;
      else {
        gidx.push(at);
        c.cap?.push(at);
        alpha.push({ at, opacity: 1 - c.t / 100 });
      }
    }
    v += it.verts;
    const line = it.selected ? EDGE_SELECTED : it.mesh.userData.marked ? EDGE_HIDDEN : EDGE_COLOR;
    const ep = edgeOf(it);
    if (ep) {
      copyUp(epos, e, ep.array, ep.count, z);
      fill(ecol, e, ep.count, line);
      e += ep.count;
    }
    const c = candsOf(it);
    if (c?.length) {
      const count = (c.length / 12) * 2;
      fill(scol, s, count, line);
      for (let k = 0; k < c.length; k += 12) {
        for (let end = 0; end < 2; end++, s++) {
          for (let a = 0; a < 3; a++) {
            spos[s * 3 + a] = c[k + end * 3 + a]! + (a === 2 ? z : 0);
            n1[s * 3 + a] = c[k + 6 + a]!;
            n2[s * 3 + a] = c[k + 9 + a]!;
          }
        }
      }
    }
  }
  const attr = (a: Float32Array | Uint16Array) => new THREE.BufferAttribute(a, 3, a instanceof Uint16Array);
  // 옛 버퍼를 그래픽 메모리에서 먼저 지운다 (geometry 객체는 그대로 다시 쓴다)
  for (const o of [b.faces, b.glass, ...b.glassCuts.values(), ...b.hatchCuts.values(), b.seams, b.edges, b.outline]) o.geometry.dispose();
  const f = b.faces.geometry;
  f.setAttribute('position', attr(pos)).setAttribute('normal', attr(nor)).setAttribute('color', attr(col));
  f.setIndex(new THREE.BufferAttribute(i < idx.length ? idx.slice(0, i) : idx, 1));
  joints?.apply(f);
  const gl = b.glass.geometry;
  if (gidx.length) {
    const rgba = new Uint16Array(nv * 4);
    for (let k = 0; k < nv; k++) rgba.set(col.subarray(k * 3, k * 3 + 3), k * 4);
    for (const a of alpha) rgba[a.at * 4 + 3] = Math.round(a.opacity * 65535);
    gl.setAttribute('position', f.getAttribute('position')).setAttribute('normal', f.getAttribute('normal')).setAttribute('color', new THREE.BufferAttribute(rgba, 4, true));
    gl.setIndex(gidx);
    gl.computeBoundingSphere();
  } else {
    for (const name of Object.keys(gl.attributes)) gl.deleteAttribute(name);
    gl.setIndex(null);
  }
  b.glass.visible = gidx.length > 0;
  for (const key of [...b.glassCuts.keys()]) if (!caps.has(key)) b.glassCuts.delete(key);
  for (const [key, { glass, index }] of caps) {
    let m = b.glassCuts.get(key);
    if (!m) b.glassCuts.set(key, (m = new THREE.Mesh(new THREE.BufferGeometry())));
    m.userData.glass = glass;
    m.geometry.setAttribute('position', f.getAttribute('position')).setIndex(index);
    m.geometry.computeBoundingSphere();
  }
  for (const key of [...b.hatchCuts.keys()]) if (!hatches.has(key)) b.hatchCuts.delete(key);
  for (const [key, { hatch, index }] of hatches) {
    let m = b.hatchCuts.get(key);
    if (!m) b.hatchCuts.set(key, (m = new THREE.Mesh(new THREE.BufferGeometry())));
    m.userData.hatch = hatch;
    m.geometry.setAttribute('position', f.getAttribute('position')).setIndex(index);
    m.geometry.computeBoundingSphere();
  }
  b.edges.geometry.setAttribute('position', attr(epos)).setAttribute('color', attr(ecol));
  b.outline.geometry.setAttribute('position', attr(spos)).setAttribute('color', attr(scol)).setAttribute('n1', attr(n1)).setAttribute('n2', attr(n2));
  const bands = seamBands(faded ? [] : list, paintOf);
  b.seams.geometry.setAttribute('position', attr(bands.pos)).setAttribute('normal', attr(bands.nor)).setAttribute('side', attr(bands.side)).setAttribute('color', attr(bands.col));
  bands.joints.apply(b.seams.geometry);
  b.seams.geometry.setIndex(new THREE.BufferAttribute(bands.idx, 1));
  b.seams.visible = bands.idx.length > 0;
  for (const o of [b.faces, b.seams, b.edges, b.outline]) o.geometry.computeBoundingSphere();
  b.faces.visible = i > 0;
  b.edges.visible = ne > 0;
  b.outline.visible = ns > 0;
}

/** 숨긴 선의 자리마다 면 위의 얇은 띠 (네 점). 투명한 재료와 고른 요소(윤곽을 다 그린다)는 뺀다 */
function seamBands(list: readonly Item[], paintOf: PaintOf): { pos: Float32Array; nor: Float32Array; side: Float32Array; col: Uint16Array; idx: Uint32Array; joints: Joints } {
  const joints = new Joints(list.reduce((n, it) => n + (((it.mesh.userData.hiddenSeams as HiddenSeams | undefined)?.materials.length ?? 0) * 4), 0));
  const [pos, nor, side, hex]: [number[], number[], number[], number[]] = [[], [], [], []];
  for (const it of list) {
    const s = it.mesh.userData.hiddenSeams as HiddenSeams | undefined;
    if (!s || it.selected) continue;
    const z = it.mesh.position.z;
    s.materials.forEach((key, i) => {
      const [material, finish] = key.split('|');
      const p = paintOf(material!, finish || undefined);
      if (p.transparency) return;
      const [ax, ay, az, bx, by, bz] = s.segs.slice(i * 6, i * 6 + 6) as [number, number, number, number, number, number];
      const n = s.normals[i]!;
      const L = Math.hypot(bx - ax, by - ay, bz - az) || 1;
      const u = [(bx - ax) / L, (by - ay) / L, (bz - az) / L] as const;
      const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]] as const;
      pos.push(ax, ay, az + z, bx, by, bz + z, bx, by, bz + z, ax, ay, az + z);
      // 끝은 안쪽으로 조금 줄여 그 자리의 모서리선을 가리지 않는다
      for (const [k, d] of [[-1, 1], [-1, -1], [1, -1], [1, 1]] as const) {
        nor.push(...n);
        side.push(w[0] * k + u[0] * d, w[1] * k + u[1] * d, w[2] * k + u[2] * d);
      }
      if (p.surface) joints.put(hex.length * 4, 4, pos, nor, p.surface, it.mesh.userData.dress as SurfaceDress | undefined, p.color);
      hex.push(p.color ? parseInt(p.color.slice(1), 16) : COLOR);
    });
  }
  const col = new Uint16Array(hex.length * 12);
  const idx = new Uint32Array(hex.length * 6);
  hex.forEach((h, i) => {
    fill(col, i * 4, 4, h);
    idx.set([0, 1, 2, 0, 2, 3].map((k) => i * 4 + k), i * 6);
  });
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), side: new Float32Array(side), col, idx, joints };
}

/** 띠의 폭은 화면에서 정한다: 양쪽으로 SEAM_PX 픽셀 (비스듬히 보는 면은 그만큼 넓게). 가까이 볼수록 실제 폭은 줄어 이웃한 모서리를 덮지 않는다 */
const SEAM_PX = 1.5;
function seamMaterial(height: { value: number }): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 1 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.screenH = height;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 side;\nuniform float screenH;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 seamAt = modelViewMatrix * vec4(position, 1.0);
        float seamPx = 2.0 * (projectionMatrix * seamAt).w / (projectionMatrix[1][1] * screenH);
        vec3 seamRay = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(seamAt.xyz);
        transformed += side * seamPx * ${SEAM_PX.toFixed(1)} / max(abs(dot(normalMatrix * normal, seamRay)), 0.2);
        vJoint.xy += vec2(dot(transformed - position, jointU), dot(transformed - position, jointV));`,
      );
    jointShader(sh, true);
  };
  return m;
}

// ── 겉면의 줄눈 ──
// 선을 하나하나 만들지 않고, 면의 점마다 (가로, 세로) 자리를 적어 두면 그래픽 칩이 줄눈을 칠한다. 벽돌이 수만 장이어도 그리는 양이 같다.

/** 줄눈 색을 정하지 않았을 때: 재료의 색을 이만큼 어둡게 */
const DARKER = 0.5;

/** 점마다 적는 것: joint = (u, v, 단마다의 어긋남), jointSize = (가로 간격, 세로 간격, 줄눈 폭, 1), jointColor */
class Joints {
  private a: { uv: Float32Array; size: Float32Array; col: Uint16Array } | null = null;
  constructor(private readonly n: number) {}

  add(mesh: THREE.Mesh, c: { start: number; count: number }, s: SurfacePattern, at: number, color: string | null | undefined): void {
    const g = mesh.geometry;
    const [gi, pos, nor] = [g.getIndex()?.array, g.getAttribute('position').array, g.getAttribute('normal').array];
    const dress = mesh.userData.dress as SurfaceDress | undefined;
    if (!gi) return this.put(at + c.start, c.count, pos, nor, s, dress, color, c.start, mesh.position.z);
    for (let k = c.start; k < c.start + c.count; k++) this.put(at + gi[k]!, 1, pos, nor, s, dress, color, gi[k]!, mesh.position.z);
  }

  /** 점 count개를 to부터. pos·nor에서는 from부터 읽는다 (없으면 to) */
  put(to: number, count: number, pos: ArrayLike<number>, nor: ArrayLike<number>, s: SurfacePattern, dress?: SurfaceDress, color?: string | null, from = to, z = 0): void {
    const a = (this.a ??= { uv: new Float32Array(this.n * 3), size: new Float32Array(this.n * 4), col: new Uint16Array(this.n * 3) });
    const base = new THREE.Color(s.color && color !== undefined ? s.color : color ? color : COLOR); // 고른 것(color가 없음)은 파란 바탕에 어두운 줄눈
    if (!(s.color && color)) base.multiplyScalar(DARKER);
    const rgb = [base.r, base.g, base.b].map((x) => Math.round(x * 65535)) as [number, number, number];
    let last: readonly [number, number, number] = [0, 0, 0];
    let on = surfaceOn(s, [0, 0, 1], [0, 0, 0]);
    let [pu, pv] = pitch(s);
    for (let k = 0; k < count; k++) {
      const i = (from + k) * 3;
      const n = [nor[i]!, nor[i + 1]!, nor[i + 2]!] as const;
      if (dress?.wall && Math.abs(n[2]) > 0.9) continue; // 벽의 윗면과 밑면
      const p = [pos[i]!, pos[i + 1]!, pos[i + 2]! + z] as const;
      // 등분은 같은 쪽을 보는 면이라도 평면마다 다르다
      if (dress?.fits || n[0] !== last[0] || n[1] !== last[1] || n[2] !== last[2]) {
        on = surfaceOn(s, n, p, dress);
        [pu, pv] = pitch(on.size);
        last = n;
      }
      const [u, v] = on.chart.uv(p);
      const at = to + k;
      a.uv.set([u - on.origin[0], v - on.origin[1], s.shift], at * 3);
      a.size.set([pu, pv, s.joint, 1], at * 4);
      a.col.set(rgb, at * 3);
    }
  }

  apply(g: THREE.BufferGeometry): void {
    if (this.a) {
      g.setAttribute('joint', new THREE.BufferAttribute(this.a.uv, 3)).setAttribute('jointSize', new THREE.BufferAttribute(this.a.size, 4)).setAttribute('jointColor', new THREE.BufferAttribute(this.a.col, 3, true));
    } else for (const name of ['joint', 'jointSize', 'jointColor']) g.deleteAttribute(name);
  }
}

function faceMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  m.onBeforeCompile = (sh) => jointShader(sh, false);
  return m;
}

/**
 * 줄눈 칠하기. 줄눈의 폭이 한 픽셀보다 가늘면 한 픽셀로 그리고, 멀어져 간격이 몇 픽셀 안 되면 제 비율만큼만 옅게 섞는다(물결무늬가 생기지 않는다).
 * 무늬가 없는 묶음은 속성이 없어 jointSize가 (0, 0, 0, 1)로 읽히므로 아무것도 하지 않는다.
 */
function jointShader(sh: { vertexShader: string; fragmentShader: string }, axes: boolean): void {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec3 joint;\nattribute vec4 jointSize;\nattribute vec3 jointColor;\nvarying vec3 vJoint;\nvarying vec3 vJointSize;\nvarying vec3 vJointColor;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vJoint = joint; vJointSize = jointSize.xyz; vJointColor = jointColor;
      ${axes ? 'float jointL = length(normal.xy); vec3 jointU = jointL < 1e-3 ? vec3(1.0, 0.0, 0.0) : vec3(-normal.y, normal.x, 0.0) / jointL; vec3 jointV = jointL < 1e-3 ? vec3(0.0, sign(normal.z), 0.0) : cross(normal, jointU);' : ''}`,
    );
  sh.fragmentShader = sh.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vJoint; varying vec3 vJointSize; varying vec3 vJointColor;
      float jointSum(float t, float gap, float w) { return floor(t / gap) * w + min(mod(t, gap), w); }
      // 이 픽셀(폭 px)에서 줄눈이 덮는 비율. 줄눈의 가운데는 x = 0, step, 2·step …
      float jointCover(float x, float gap, float w, float px) {
        w = mix(max(w, min(px, gap * 0.3)), w, smoothstep(0.2, 0.5, px / gap));
        float t = x + w * 0.5;
        return clamp((jointSum(t + px * 0.5, gap, w) - jointSum(t - px * 0.5, gap, w)) / px, 0.0, 1.0);
      }`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        vec2 jointPx = max(fwidth(vJoint.xy), vec2(1e-5));
        float cover = 0.0;
        if (vJointSize.y > 0.5) cover = jointCover(vJoint.y, vJointSize.y, vJointSize.z, jointPx.y);
        if (vJointSize.x > 0.5) {
          float row = vJointSize.y > 0.5 ? floor(vJoint.y / vJointSize.y) : 0.0;
          cover = max(cover, jointCover(vJoint.x - row * vJoint.z * vJointSize.x, vJointSize.x, vJointSize.z, jointPx.x));
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, vJointColor, cover);
      }`,
    );
}

function copyUp(to: Float32Array, at: number, from: ArrayLike<number>, count: number, z: number): void {
  to.set(from, at * 3);
  if (z) for (let k = at * 3 + 2, end = (at + count) * 3; k < end; k += 3) to[k]! += z;
}

const LINEAR = new Map<number, readonly [number, number, number]>();
/** 색을 정점에 (three.js의 정점 색은 선형 값, 어두운 색이 뭉개지지 않게 16비트) */
function fill(to: Uint16Array, at: number, count: number, hex: number): void {
  let c = LINEAR.get(hex);
  if (!c) {
    const q = new THREE.Color(hex);
    LINEAR.set(hex, (c = [Math.round(q.r * 65535), Math.round(q.g * 65535), Math.round(q.b * 65535)]));
  }
  for (let k = at * 3, end = (at + count) * 3; k < end; k += 3) {
    to[k] = c[0];
    to[k + 1] = c[1];
    to[k + 2] = c[2];
  }
}

/**
 * 곡면 윤곽선: 후보 변을 모두 그래픽 칩에 두고, 지금 보는 방향에서 한 삼각형은 앞면·다른 하나는 뒷면인 변만 그린다.
 * 화면을 돌려도 다시 계산해 올릴 것이 없다. 거의 옆에서 보는 면(둘 다 0에 가까움)은 뺀다 — 위에서 본 원기둥 옆면처럼 점으로만 보이고 깜빡임.
 */
/** 묶어 그리지 않는 메시(편집 중인 인플레이스)의 곡면 윤곽선. 없으면 null */
export function outlineOf(geo: THREE.BufferGeometry): THREE.LineSegments | null {
  const c = silhouetteCandidates(geo);
  if (!c.length) return null;
  const n = (c.length / 12) * 2;
  const [pos, n1, n2] = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3)];
  for (let k = 0, s = 0; k < c.length; k += 12) {
    for (let end = 0; end < 2; end++, s += 3) {
      pos.set(c.subarray(k + end * 3, k + end * 3 + 3), s);
      n1.set(c.subarray(k + 6, k + 9), s);
      n2.set(c.subarray(k + 9, k + 12), s);
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, a] of [['position', pos], ['n1', n1], ['n2', n2]] as const) g.setAttribute(name, new THREE.BufferAttribute(a, 3));
  return new THREE.LineSegments(g, silhouetteMaterial(EDGE_COLOR));
}

/** @param color 정점마다의 색 대신 한 색으로 */
function silhouetteMaterial(color?: number): THREE.LineBasicMaterial {
  const m = new THREE.LineBasicMaterial(color === undefined ? { vertexColors: true } : { color });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 n1;\nattribute vec3 n2;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec3 look = isOrthographic ? -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(position - cameraPosition);
        float s1 = dot(n1, look);
        float s2 = dot(n2, look);
        if ((s1 < 0.0) == (s2 < 0.0) || max(abs(s1), abs(s2)) <= 1e-3) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
      );
  };
  m.customProgramCacheKey = () => 'silhouette';
  return m;
}
