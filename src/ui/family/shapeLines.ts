// 문·창 형상과 평면 기호를 화면의 선으로. 커널을 기다리지 않는 미리보기와 강조용.
import * as THREE from 'three';
import { path3dPolyline } from '../../geometry/path3d';
import { planeFrame, toWorld, type Vec3 } from '../../geometry/workPlane';
import type { SolidForm } from '../../geometry/kernel';
import { Families, isFamily, type FamilyShape } from '../../model/family';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import { bulgeThrough, profileHoleLoops, profileToLoop, tessellateChain, tessellateLoop } from '../../model/profile';
import type { ModelQuery } from '../../model/query';
import type { View, WallLine } from '../../model/types';
import type { Viewport } from '../viewport';

/** 밀어낸 솔리드의 모서리 (두 점씩, 높이는 z만큼 올려서) */
export function solidSegments(f: SolidForm, z = 0): number[] {
  if (f.kind === 'sweep3d') {
    // 경로 가운데 선 하나 (단면은 형상 커널이 만든 뒤에 보인다)
    const p = path3dPolyline(f.path);
    return p.slice(1).flatMap((b, i) => [p[i]![0], p[i]![1], p[i]![2] + z, b[0], b[1], b[2] + z]);
  }
  if (f.kind !== undefined && f.kind !== 'extrude') return [];
  const frame = f.kind === 'extrude' ? planeFrame(f.plane) : null;
  const at = (p: readonly number[], d: number): Vec3 => {
    const w: Vec3 = frame ? toWorld(frame, [p[0]!, p[1]!], d) : [p[0]!, p[1]!, d];
    return [w[0], w[1], w[2] + z];
  };
  const out: number[] = [];
  for (const loop of [profileToLoop(f.profile), ...profileHoleLoops(f.profile)]) {
    const pts = tessellateLoop(loop);
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      out.push(...at(p, f.z0), ...at(q, f.z0), ...at(p, f.z1), ...at(q, f.z1), ...at(p, f.z0), ...at(p, f.z1));
    });
  }
  return out;
}

export function symbolSegments(lines: readonly WallLine[], z: number): number[] {
  return lines.flatMap((l) => {
    const g = l.mid ? bulgeThrough(l.a, l.b, l.mid) : 0;
    const pts = tessellateChain([[l.a[0], l.a[1], g], [l.b[0], l.b[1]]]);
    return pts.slice(1).flatMap((p, i) => [pts[i]![0], pts[i]![1], z, p[0], p[1], z]);
  });
}

export const shapeSegments = (s: FamilyShape, z: number): Float32Array => new Float32Array([...s.solids.flatMap((x) => solidSegments(x.solid, z)), ...symbolSegments(s.symbol, z)]);

/** 평면도에 그리는 문·창의 평면 기호 (문 열리는 표시) */
export class OpeningSymbols {
  private readonly lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x3d4a57 }));

  constructor(private readonly vp: Viewport) {
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    vp.scene.add(this.lines);
  }

  /** 선분 수 (테스트용) */
  get count(): number {
    return this.lines.visible ? (this.lines.geometry.getAttribute('position')?.count ?? 0) / 2 : 0;
  }

  sync(view: View | undefined, q: ModelQuery, registry: ParameterRegistry, shown: (id: GlobalId) => boolean): void {
    const level = view?.viewType === 'plan' ? q.get(view.levelId, 'level') : undefined;
    const segs: number[] = [];
    if (view?.viewType === 'plan' && level) {
      const cut = level.elevation + view.cutHeight;
      const all = Families.of(q, registry);
      for (const el of q.all('element')) {
        if (!isFamily(el) || !shown(el.id)) continue;
        const s = all.shape(el);
        const z = q.baseZ(el, registry);
        // 절단면이 지나는 문·창만
        if (s?.symbol.length && z < cut && z + s.height > level.elevation + view.viewDepth) segs.push(...symbolSegments(s.symbol, cut - 1));
      }
    }
    this.lines.visible = segs.length > 0;
    this.lines.geometry.dispose();
    this.lines.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
    this.vp.requestRender();
  }
}
