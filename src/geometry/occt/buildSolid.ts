// OCCT(occt-wasm)로 SolidJob → SolidResult. Worker와 Node 테스트가 함께 쓴다(브라우저 API를 쓰지 않음).
import type { OcctKernel, ShapeHandle } from 'occt-wasm';
import { reverseRing } from '../../model/profile';
import type { ProfileRing } from '../../model/types';
import { MESH_DEFLECTION, type SolidJob, type SolidResult } from '../kernel';

const V = (x: number, y: number, z: number) => ({ x, y, z });

/** 닫힌 선 → 와이어 (호 변은 시작·중간·끝 세 점 호) */
function ringWire(k: OcctKernel, ring: ProfileRing, z: number): ShapeHandle {
  const pts = ring.outer;
  const mids = new Map((ring.arcs ?? []).map((a) => [a.edge, a.mid] as const));
  const edges: ShapeHandle[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const m = mids.get(i);
    edges.push(m ? k.makeArcEdge(V(a[0], a[1], z), V(m[0], m[1], z), V(b[0], b[1], z)) : k.makeLineEdge(V(a[0], a[1], z), V(b[0], b[1], z)));
  }
  return k.makeWire(edges);
}

export function buildSolid(k: OcctKernel, job: SolidJob): SolidResult {
  try {
    const prisms = job.forms.map((f) => {
      let face = k.makeFace(ringWire(k, f.profile, f.z0));
      // 구멍은 OCCT 관례대로 바깥과 반대 방향(시계)으로
      if (f.profile.holes?.length) face = k.addHolesInFace(face, f.profile.holes.map((h) => ringWire(k, reverseRing(h), f.z0)));
      return { void: f.void, shape: k.extrude(face, 0, 0, f.z1 - f.z0) };
    });
    const solids = prisms.filter((p) => !p.void).map((p) => p.shape);
    const voids = prisms.filter((p) => p.void).map((p) => p.shape);
    if (!solids.length) throw new Error('솔리드 형상이 없음');
    let shape = solids.length > 1 ? k.fuseAll(solids) : solids[0]!;
    if (voids.length) shape = k.cutAll(shape, voids);
    // 합치기·빼기로 쪼개진 같은 평면·같은 원통면을 하나로 (모서리가 실제 모서리만 남게)
    if (solids.length > 1 || voids.length) shape = k.unifySameDomain(shape);
    const n = k.getSubShapes(shape, 'solid').length;
    const volume = n ? k.getVolume(shape) : 0;
    const mesh = n ? k.tessellate(shape, { linearDeflection: MESH_DEFLECTION.linear, angularDeflection: MESH_DEFLECTION.angular }) : null;
    const wire = n ? k.wireframe(shape, MESH_DEFLECTION.linear) : null;
    return {
      positions: mesh ? mesh.positions.slice() : new Float32Array(),
      normals: mesh ? mesh.normals.slice() : new Float32Array(),
      indices: mesh ? mesh.indices.slice() : new Uint32Array(),
      edges: wire ? polylinesToSegments(wire.points, wire.edgeGroups) : new Float32Array(),
      volume,
      solids: n,
    };
  } finally {
    k.releaseAll(); // 이 작업에서 만든 형상을 모두 회수 (결과는 복사해 둠)
  }
}

/** 폴리라인 묶음 [시작, 개수, 해시](시작·개수는 좌표 단위, 점 하나 = 3) → 선분 쌍 */
function polylinesToSegments(points: Float32Array, groups: Int32Array): Float32Array {
  const out: number[] = [];
  for (let g = 0; g < groups.length; g += 3) {
    const start = groups[g]!;
    const n = groups[g + 1]! / 3;
    for (let i = 0; i + 1 < n; i++) {
      const a = start + i * 3;
      out.push(points[a]!, points[a + 1]!, points[a + 2]!, points[a + 3]!, points[a + 4]!, points[a + 5]!);
    }
  }
  return new Float32Array(out);
}
