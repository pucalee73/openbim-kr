// 링크한 .obm의 형상: 화면을 그리는 ModelView를 화면 없이 한 번 더 돌려 얻는다. 우리가 그 파일을 열었을 때와 같은 면과 모서리가 나온다.
// 도면층 = 요소 구분(구조, 내부마감 …). 그래서 뷰의 표시 필터가 링크에도 저절로 듣는다.
import * as THREE from 'three';
import { linkedModels } from '../../io/otherModel';
import { ObmError } from '../../io/obm';
import type { GeometryKernel } from '../../geometry/kernel';
import type { Vec3 } from '../../geometry/workPlane';
import { createDefaultRegistry } from '../../model/parameters';
import { allParts, isBuiltinPart, partName } from '../../model/parts';
import { ModelStore } from '../../model/store';
import type { ModelDoc } from '../../model/types';
import { AIR } from '../../model/types';
import { shown } from '../../i18n';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry, type UnderlayMaterial } from '../../underlay/types';
import { COLOR, EDGE_COLOR } from '../batchDraw';
import { ModelView } from '../modelView';
import { NO_MATERIAL_WEIGHT } from '../sectionBox';
import type { Viewport } from '../viewport';

/** 형상 계산을 기다리는 한도 */
const WAIT_MS = 120_000;

export async function obmGeometry(bytes: Uint8Array, kernel: GeometryKernel): Promise<UnderlayGeometry> {
  let docs: ModelDoc[];
  try {
    docs = await linkedModels(bytes);
  } catch (e) {
    throw new UnderlayError(e instanceof ObmError && e.code === 'tooNew' ? 'tooNew' : 'damaged', e instanceof Error ? e.message : String(e));
  }
  const b = new GeometryBuilder();
  const materials: UnderlayMaterial[] = [];
  const triMaterial: number[] = [];
  const outline: number[] = [];
  const outlineLayer: number[] = [];
  const parts = new Map<number, string>();
  const apart = new Set<number>();
  for (const doc of docs) {
    const store = new ModelStore(doc, createDefaultRegistry());
    const q = store.query();
    // ModelView가 쓰는 것은 장면과 다시 그리라는 말뿐이다
    const vp = { scene: new THREE.Scene(), requestRender() {}, setColorLight() {} } as unknown as Viewport;
    const view = new ModelView(vp, store, kernel);
    view.setColored(true);
    const until = Date.now() + WAIT_MS;
    while (view.busy && Date.now() < until) await new Promise((ok) => setTimeout(ok, 20));
    const index = new Map<string, number>();
    const materialOf = (id: string | null, finish?: string): number => {
      const key = `${id}|${finish ?? ''}`;
      let i = index.get(key);
      if (i === undefined) {
        const m = id ? q.get(id, 'material') : undefined;
        const f = finish ? q.get(finish, 'finish') : undefined;
        const p = view.paintOf(id, finish);
        i = materials.push({ name: [m?.name, f?.name].flatMap((x) => (x ? [shown(x)] : [])).join(' - '), weight: m?.cutWeight ?? NO_MATERIAL_WEIGHT, color: p.color ? parseInt(p.color.slice(1), 16) : COLOR, transparency: p.transparency ?? 0, ...(p.hatch ? { hatch: p.hatch } : {}) }) - 1;
        index.set(key, i);
      }
      return i;
    };
    const owners = new Map<string, number>();
    const used = view.usedParts();
    for (const part of allParts(q).filter((p) => used.has(p))) {
      view.setFilter([part], false);
      const items = view.shownItems();
      if (!items.length) continue;
      const layer = b.layer(shown(partName(q, part)), 0x8b95a1);
      if (isBuiltinPart(part)) parts.set(layer, part);
      for (const it of items) {
        if (!owners.has(it.id)) owners.set(it.id, b.newOwner());
        const owner = owners.get(it.id)!;
        if (q.get(it.id, 'element')?.recipe.kind === 'family') apart.add(owner);
        const at = (i: number): Vec3 => [it.pos[i * 3]!, it.pos[i * 3 + 1]!, it.pos[i * 3 + 2]! + it.z];
        const v = (i: number) => at(it.index ? it.index[i]! : i);
        for (const c of it.cuts) {
          if (c.finish === AIR) continue; // 공기로 채운 자리
          const m = materialOf(c.material, c.finish);
          for (let i = c.start; i + 2 < c.start + c.count; i += 3) {
            b.tri(v(i), v(i + 1), v(i + 2), layer, materials[m]!.color, owner);
            triMaterial.push(m);
          }
        }
        const e = it.edges;
        for (let i = 0; i + 5 < e.length; i += 6) b.line([e[i]!, e[i + 1]!, e[i + 2]! + it.z], [e[i + 3]!, e[i + 4]!, e[i + 5]! + it.z], layer, EDGE_COLOR);
        const o = it.outline;
        for (let i = 0; i + 11 < o.length; i += 12) {
          for (let k = 0; k < 12; k++) outline.push(o[i + k]! + (k === 2 || k === 5 ? it.z : 0));
          outlineLayer.push(layer);
        }
      }
    }
  }
  const g = b.build(1, true);
  if (!g.arc.length && !g.triLayer.length) throw new UnderlayError('empty', '그릴 것이 없음');
  return {
    ...g,
    layers: g.layers.map((l, i) => (parts.has(i) ? { ...l, part: parts.get(i)! } : l)),
    model: { materials, triMaterial: Uint16Array.from(triMaterial), outline: Float64Array.from(outline), outlineLayer: Uint16Array.from(outlineLayer), apart, count: docs.length },
  };
}
