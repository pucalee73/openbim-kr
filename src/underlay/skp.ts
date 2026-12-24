// 스케치업 SKP 읽기: 공개 라이브러리 openskp(MIT, 형식을 분석해 만든 것). m, Y가 위 → mm, Z가 위. 도면층 = 태그
import type { Vec3 } from '../geometry/workPlane';
import { meshEdges } from './meshEdges';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

export async function parseSkpFile(bytes: Uint8Array): Promise<UnderlayGeometry> {
  const { SkpFile, worldPositions } = await import('openskp');
  let scene: ReturnType<InstanceType<typeof SkpFile>['buildScene']>;
  try {
    scene = new SkpFile(bytes).buildScene({ frontSideOnly: true });
  } catch (e) {
    throw new UnderlayError('damaged', e instanceof Error ? e.message : String(e));
  }
  const b = new GeometryBuilder();
  const mats = scene.gltfMaterials as { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  const layerOf = (name: string) => b.layer(name || 'Layer0', 0xb0b8c0, scene.layerHidden?.[name] ?? false);
  const up = (p: ArrayLike<number>, o = 0): Vec3 => [p[o]! * 1000, -p[o + 2]! * 1000, p[o + 1]! * 1000];
  // 같은 물체가 색마다 나뉘어 있으면 모서리는 합쳐서 찾아야 색 경계가 모서리로 잡히지 않는다
  const parts = new Map<string, { layer: number; pos: number[]; idx: number[] }>();
  for (const g of scene.surfacePrimitives ?? scene.glbPrimitives) {
    const meta = scene.meshIndex[g.geomName];
    const layer = layerOf(meta?.layer ?? '');
    const P = worldPositions(g);
    const c = mats[g.materialIndex]?.pbrMetallicRoughness?.baseColorFactor ?? [0.8, 0.8, 0.8];
    const color = (Math.round(c[0]! * 255) << 16) | (Math.round(c[1]! * 255) << 8) | Math.round(c[2]! * 255);
    const key = `${meta?.path ?? g.geomName}|${layer}`;
    let part = parts.get(key);
    if (!part) parts.set(key, (part = { layer, pos: [], idx: [] }));
    const base = part.pos.length / 3;
    for (let i = 0; i < P.length; i += 3) part.pos.push(...up(P, i));
    const owner = b.newOwner();
    const v = (i: number): Vec3 => [part!.pos[(base + i) * 3]!, part!.pos[(base + i) * 3 + 1]!, part!.pos[(base + i) * 3 + 2]!];
    for (let i = 0; i + 2 < g.indices.length; i += 3) {
      const [p, q, r] = [g.indices[i]!, g.indices[i + 1]!, g.indices[i + 2]!];
      b.tri(v(p), v(q), v(r), layer, color, owner);
      part.idx.push(base + p, base + q, base + r);
    }
  }
  for (const p of parts.values()) b.found(meshEdges(p.pos, p.idx, 0.02), (q) => q, p.layer, 0x505860);
  // 면에 붙지 않은 선
  for (const s of scene.curveSets ?? []) b.path(s.pointsM.map((p) => up(p)), s.closed, 0.02, layerOf(s.layer), 0x505860);
  return b.build(1, true);
}
