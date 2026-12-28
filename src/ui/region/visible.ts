// 화면의 사각형 안에 실제로 보이는 요소와 재료를 찾는다: 요소의 재료마다 번호를 색으로 삼아 안 보이는 곳에 한 번 그리고 픽셀을 센다.
// 뒤에 가려진 것은 나오지 않는다. 유리처럼 비치는 재료는 뺀 채로 한 번 더 그려서 그 너머로 보이는 것도 찾는다.
import * as THREE from 'three';
import type { GlobalId } from '../../model/globalId';
import type { CutRange } from '../modelView';
import type { ScreenRect, Viewport } from '../viewport';

export interface SeenCut {
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  /** 사각형 넓이에서 차지하는 비율 (0~1). 유리 너머로 보이는 것까지 */
  readonly share: number;
}

export interface Seen {
  readonly id: GlobalId;
  /** 바로 보이는 비율 */
  readonly share: number;
  /** 유리 같은 비치는 재료 너머로 보이는 비율 */
  readonly through: number;
  readonly cuts: readonly SeenCut[];
  /** 보이는 부분의 가운데쯤에 있는 점 (절대 좌표) */
  readonly at: THREE.Vector3 | null;
}

/** 번호 그림의 긴 변 (px). 화면이 크든 작든 같은 촘촘함으로 센다 */
const SIZE = 700;
/** 이보다 적은 픽셀은 스친 것으로 보고 뺀다 */
const MIN_PIXELS = 6;

interface Slot {
  readonly mesh: THREE.Mesh;
  readonly cut: { readonly material: GlobalId | null; readonly finish?: GlobalId };
}
interface Tally {
  mesh: THREE.Mesh;
  total: number;
  through: number;
  cuts: Map<Slot, number>;
  pixels: number[];
}

export function visibleIn(vp: Viewport, meshes: readonly THREE.Mesh[], rect: ScreenRect, clear: (material: GlobalId | null, finish?: GlobalId) => boolean): Seen[] {
  const [w, h] = [rect.x1 - rect.x0, rect.y1 - rect.y0];
  const k = SIZE / Math.max(w, h);
  const [tw, th] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  const scene = new THREE.Scene();
  const slots: Slot[] = [];
  const glass: THREE.Mesh[] = [];
  vp.cropped(rect, vp.width / w, vp.height / h, () => {
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(vp.camera.projectionMatrix, vp.camera.matrixWorldInverse));
    for (const mesh of meshes) {
      const g = mesh.geometry;
      const pos = g.getAttribute('position');
      if (mesh.userData.empty || !pos?.count || !frustum.intersectsObject(mesh)) continue;
      const all: CutRange = { material: null, start: 0, count: g.getIndex()?.count ?? pos.count };
      const cuts = (g.userData.cuts as readonly CutRange[] | undefined) ?? [];
      for (const cut of cuts.length ? cuts : [all]) {
        if (!cut.count) continue;
        slots.push({ mesh, cut });
        const n = slots.length;
        const geo = new THREE.BufferGeometry().setAttribute('position', pos).setIndex(g.getIndex());
        geo.setDrawRange(cut.start, cut.count);
        // 잘린 면은 그 솔리드의 뒷면이 보인다 — 뒷면도 그린다
        const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
        if (vp.clipPlanes) mat.clippingPlanes = [...vp.clipPlanes];
        mat.color.setRGB((n & 255) / 255, ((n >> 8) & 255) / 255, ((n >> 16) & 255) / 255);
        const m = new THREE.Mesh(geo, mat);
        m.position.copy(mesh.position);
        m.frustumCulled = false;
        scene.add(m);
        if (clear(cut.material, cut.finish)) glass.push(m);
      }
    }
  });
  const draw = () => vp.drawPixels(scene, rect, tw, th);
  const found = new Map<THREE.Mesh, Tally>();
  const slotAt = (px: Uint8Array, i: number): Slot | undefined => slots[(px[i * 4]! | (px[i * 4 + 1]! << 8) | (px[i * 4 + 2]! << 16)) - 1];
  /** front를 주면 그 그림과 다른 자리(유리였던 곳)만 센다 */
  const count = (px: Uint8Array, front?: Uint8Array) => {
    for (let i = 0; i < tw * th; i++) {
      const slot = slotAt(px, i);
      if (!slot || (front && slotAt(front, i) === slot)) continue;
      let f = found.get(slot.mesh);
      if (!f) found.set(slot.mesh, (f = { mesh: slot.mesh, total: 0, through: 0, cuts: new Map(), pixels: [] }));
      if (front) f.through++;
      else f.total++;
      f.cuts.set(slot, (f.cuts.get(slot) ?? 0) + 1);
      f.pixels.push(i);
    }
  };
  try {
    const front = draw();
    count(front);
    if (glass.length) {
      for (const m of glass) m.visible = false;
      count(draw(), front);
    }
  } finally {
    for (const m of scene.children as THREE.Mesh[]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
  const all = tw * th;
  const box = vp.canvas.getBoundingClientRect();
  /** 보이는 픽셀 가운데 중심에 가장 가까운 것을 지나는 광선이 요소에 닿는 자리 */
  const pointOf = (f: Tally) => {
    const [sx, sy] = f.pixels.reduce(([a, b], i) => [a + (i % tw), b + Math.floor(i / tw)], [0, 0]);
    const [cx, cy] = [sx / f.pixels.length, sy / f.pixels.length];
    const off = (i: number) => Math.hypot((i % tw) - cx, Math.floor(i / tw) - cy);
    const best = f.pixels.reduce((a, b) => (off(b) < off(a) ? b : a));
    const at = { clientX: box.left + rect.x0 + (((best % tw) + 0.5) / tw) * w, clientY: box.top + rect.y1 - ((Math.floor(best / tw) + 0.5) / th) * h };
    return vp.intersect(at, [f.mesh])?.point ?? null;
  };
  return [...found.values()]
    .filter((f) => f.pixels.length >= MIN_PIXELS)
    .sort((a, b) => b.pixels.length - a.pixels.length)
    .map((f) => {
      // 같은 재료의 구간이 여럿이면 합친다
      const cuts = new Map<string, SeenCut>();
      for (const [{ cut }, n] of f.cuts) {
        const key = `${cut.material}|${cut.finish ?? ''}`;
        cuts.set(key, { material: cut.material, ...(cut.finish ? { finish: cut.finish } : {}), share: (cuts.get(key)?.share ?? 0) + n / all });
      }
      return { id: f.mesh.userData.id as GlobalId, share: f.total / all, through: f.through / all, cuts: [...cuts.values()].sort((a, b) => b.share - a.share), at: pointOf(f) };
    });
}
