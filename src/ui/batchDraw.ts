// 묶어 그리기: 요소 수백 개를 한 덩이(묶음)로 합쳐 한 번에 그린다. 그리기 명령 수가 요소 수가 아니라 묶음 수에 비례한다.
// 요소마다의 메시(ModelView가 가진다)는 화면에 직접 올리지 않고 고르기·스냅·범위 계산에만 쓴다.
// 요소가 바뀌면 그 요소가 든 묶음에 표시만 해 두고, 화면을 그리기 직전에 표시된 묶음만 다시 만든다.
import * as THREE from 'three';

export const COLOR = 0xd6d6d6;
const COLOR_SELECTED = 0xa9c8f5;
export const EDGE_COLOR = 0x1e2328;
const EDGE_SELECTED = 0x1f6fd1;

/** 묶음 하나에 담는 양. 크면 그리기 명령이 줄고, 작으면 요소 하나를 고칠 때 다시 만드는 양이 준다 */
const MAX_ITEMS = 200;
const MAX_VERTS = 60_000;

/** 묶음에 넣을 요소 하나. mesh의 첫 자식 = 모서리선, userData.shownEdges = 이어진 면의 선을 뺀 것(고르면 요소의 윤곽 전부), userData.silCands = 곡면 윤곽선 후보 */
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
  readonly edges: THREE.LineSegments;
  readonly outline: THREE.LineSegments;
}

export class BatchDraw {
  readonly group = new THREE.Group();
  private readonly items = new Map<string, Item>();
  private readonly batches: Batch[] = [];
  private readonly faceMat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  /** 투명한 면: 뒤를 가리지 않고, 정점 색의 넷째 값이 불투명도 */
  private readonly glassMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  private readonly edgeMat = new THREE.LineBasicMaterial({ vertexColors: true });
  private readonly outlineMat = silhouetteMaterial();

  /**
   * @param faded 흐리게: 구성 필터로 끈 것. 다른 요소를 가리지 않는다
   * @param transparencyOf 재료의 투명도 (%)
   */
  constructor(scene: THREE.Scene, private readonly faded = false, private readonly transparencyOf: (material: string | null) => number = () => 0) {
    scene.add(this.group);
    if (faded) {
      for (const [m, opacity] of [[this.faceMat, 0.1], [this.edgeMat, 0.22], [this.outlineMat, 0.22]] as const) Object.assign(m, { transparent: true, opacity, depthWrite: false });
    }
    // 그리기 직전 (화면 갱신과 화면 저장 모두)
    const before = scene.onBeforeRender;
    scene.onBeforeRender = (...a) => {
      before.apply(scene, a);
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

  /** 재료의 투명도가 바뀌었다 */
  refresh(): void {
    for (const b of this.batches) b.dirty = true;
  }

  setClipping(planes: THREE.Plane[] | null): void {
    for (const m of [this.faceMat, this.glassMat, this.edgeMat, this.outlineMat]) {
      if (m.clippingPlanes === planes) continue;
      m.clippingPlanes = planes;
      m.needsUpdate = true;
    }
  }

  /** 면을 그리는 메시들 (잘린 면 채움용). 묶음은 비어도 버리지 않으므로 geometry가 바뀌지 않는다 */
  faceMeshes(): THREE.Mesh[] {
    this.flush(); // 투명한 면이 있는지는 만들어 봐야 안다
    return this.batches.flatMap((b) => (b.glass.visible ? [b.faces, b.glass] : [b.faces]));
  }

  private addBatch(): Batch {
    const b: Batch = {
      items: new Set(),
      verts: 0,
      dirty: true,
      faces: new THREE.Mesh(new THREE.BufferGeometry(), this.faceMat),
      glass: new THREE.Mesh(new THREE.BufferGeometry(), this.glassMat),
      edges: new THREE.LineSegments(new THREE.BufferGeometry(), this.edgeMat),
      outline: new THREE.LineSegments(new THREE.BufferGeometry(), this.outlineMat),
    };
    this.batches.push(b);
    this.group.add(b.faces, b.glass, b.edges, b.outline);
    return b;
  }

  /** 바뀐 묶음만 다시 만든다 */
  flush(): void {
    for (const b of this.batches) {
      if (!b.dirty) continue;
      b.dirty = false;
      build(b, this.faded, this.transparencyOf);
    }
  }
}

function build(b: Batch, faded: boolean, transparencyOf: (material: string | null) => number): void {
  const list = [...b.items].filter((it) => (faded || it.mesh.visible) && it.verts);
  const edgeOf = (it: Item) => (!it.selected && (it.mesh.userData.shownEdges as THREE.BufferAttribute | undefined)) || (it.mesh.children[0] as THREE.LineSegments).geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const candsOf = (it: Item) => it.mesh.userData.silCands as Float32Array | undefined;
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
    const cuts = faded ? [] : ((g.userData.cuts ?? []) as readonly { material: string | null; start: number; count: number }[]).map((c) => ({ ...c, t: transparencyOf(c.material) })).filter((c) => c.t > 0);
    for (let k = 0; k < n; k++) {
      const at = v + (gi ? gi[k]! : k);
      const c = cuts.length ? cuts.find((x) => k >= x.start && k < x.start + x.count) : undefined;
      if (!c) idx[i++] = at;
      else {
        gidx.push(at);
        alpha.push({ at, opacity: 1 - c.t / 100 });
      }
    }
    v += it.verts;
    const line = it.selected ? EDGE_SELECTED : EDGE_COLOR;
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
  for (const o of [b.faces, b.glass, b.edges, b.outline]) o.geometry.dispose();
  const f = b.faces.geometry;
  f.setAttribute('position', attr(pos)).setAttribute('normal', attr(nor)).setAttribute('color', attr(col));
  f.setIndex(new THREE.BufferAttribute(i < idx.length ? idx.slice(0, i) : idx, 1));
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
  b.edges.geometry.setAttribute('position', attr(epos)).setAttribute('color', attr(ecol));
  b.outline.geometry.setAttribute('position', attr(spos)).setAttribute('color', attr(scol)).setAttribute('n1', attr(n1)).setAttribute('n2', attr(n2));
  for (const o of [b.faces, b.edges, b.outline]) o.geometry.computeBoundingSphere();
  b.faces.visible = i > 0;
  b.edges.visible = ne > 0;
  b.outline.visible = ns > 0;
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
function silhouetteMaterial(): THREE.LineBasicMaterial {
  const m = new THREE.LineBasicMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 n1;\nattribute vec3 n2;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec3 look = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        float s1 = dot(n1, look);
        float s2 = dot(n2, look);
        if ((s1 < 0.0) == (s2 < 0.0) || max(abs(s1), abs(s2)) <= 1e-3) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
      );
  };
  m.customProgramCacheKey = () => 'silhouette';
  return m;
}
