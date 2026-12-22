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
    const mesh = n ? k.meshShape(shape, { linearDeflection: MESH_DEFLECTION.linear, angularDeflection: MESH_DEFLECTION.angular }) : null;
    // 모서리선은 메시의 점을 그대로 따라가게(삼각분할에서) — 접선으로 이어지는 면 사이 모서리는 뺀다
    const wire = n && mesh ? k.wireframe(shape, { deflection: MESH_DEFLECTION.linear, source: 'triangulation' }) : null;
    const keep = wire && mesh ? sharpEdgeGroups(k, shape, mesh, wire) : null;
    return {
      positions: mesh ? mesh.positions.slice() : new Float32Array(),
      normals: mesh ? mesh.normals.slice() : new Float32Array(),
      indices: mesh ? mesh.indices.slice() : new Uint32Array(),
      edges: wire ? polylinesToSegments(wire.points, wire.edgeGroups, keep) : new Float32Array(),
      volume,
      solids: n,
    };
  } finally {
    k.releaseAll(); // 이 작업에서 만든 형상을 모두 회수 (결과는 복사해 둠)
  }
}

/** 두 면의 법선이 이 각도 안이면 접선으로 이어진 것(모서리선 안 그림) */
const SMOOTH_COS = Math.cos((2 * Math.PI) / 180);

/**
 * 그릴 모서리(묶음 번호): 이웃한 두 면이 그 모서리에서 접선으로 이어지면(법선이 같으면) 빼고, 한 면이 제 자신과 만나는 이음매도 뺀다.
 * 법선은 모서리 가운데 점에서 각 면 메시의 같은 자리 정점 법선으로 잰다(삼각분할에서 뽑은 모서리라 정점이 겹친다).
 */
function sharpEdgeGroups(
  k: OcctKernel,
  shape: ShapeHandle,
  mesh: { positions: Float32Array; normals: Float32Array; indices: Uint32Array; faceGroups?: Int32Array; faceGroupsIndexed?: Int32Array },
  wire: { points: Float32Array; edgeGroups: Int32Array; edgeGroupsIndexed: Int32Array },
): Set<number> | null {
  const fg = mesh.faceGroups;
  const fgi = mesh.faceGroupsIndexed;
  if (!fg || !fgi) return null;
  const anc = k.ancestorsIndexed(shape, 'edge', 'face');
  // 면 번호 → 삼각형 범위들 (faceGroups의 시작·개수는 인덱스 배열 단위)
  const ranges = new Map<number, [number, number][]>();
  for (let g = 0; g < fgi.length; g++) {
    const f = fgi[g]!;
    if (!ranges.has(f)) ranges.set(f, []);
    ranges.get(f)!.push([fg[g * 3]!, fg[g * 3 + 1]!]);
  }
  const P = mesh.positions;
  const N = mesh.normals;
  /** 면 f의 메시에서 점 (x,y,z)에 놓인 정점의 법선 */
  const normalAt = (f: number, x: number, y: number, z: number): [number, number, number] | null => {
    let best = 0.05;
    let res: [number, number, number] | null = null;
    for (const [t0, tn] of ranges.get(f) ?? []) {
      for (let t = t0; t < t0 + tn; t++) {
        const v = mesh.indices[t]! * 3;
        const d = Math.abs(P[v]! - x) + Math.abs(P[v + 1]! - y) + Math.abs(P[v + 2]! - z);
        if (d < best) {
          best = d;
          res = [N[v]!, N[v + 1]!, N[v + 2]!];
        }
      }
    }
    return res;
  };
  const keep = new Set<number>();
  const groups = wire.edgeGroups;
  for (let g = 0; g < wire.edgeGroupsIndexed.length; g++) {
    const e = wire.edgeGroupsIndexed[g]!;
    const faces = [...new Set(Array.from(anc.values.subarray(anc.offsets[e]!, anc.offsets[e + 1]!)))];
    // 면이 하나 = 원통면 같은 닫힌 면이 제 자신과 만나는 이음매 (닫힌 솔리드에 자유 모서리는 없다) → 안 그림
    if (faces.length < 2) continue;
    if (faces.length > 2) {
      keep.add(g);
      continue;
    }
    const start = groups[g * 3]!;
    const cnt = groups[g * 3 + 1]! / 3;
    const m = start + Math.floor(cnt / 2) * 3;
    const [x, y, z] = [wire.points[m]!, wire.points[m + 1]!, wire.points[m + 2]!];
    const a = normalAt(faces[0]!, x, y, z);
    const b = normalAt(faces[1]!, x, y, z);
    if (!a || !b) {
      keep.add(g);
      continue;
    }
    const la = Math.hypot(...a) || 1;
    const lb = Math.hypot(...b) || 1;
    if ((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb) < SMOOTH_COS) keep.add(g);
  }
  return keep;
}

/** 폴리라인 묶음 [시작, 개수, 해시](시작·개수는 좌표 단위, 점 하나 = 3) → 선분 쌍. keep이 있으면 그 묶음만 */
function polylinesToSegments(points: Float32Array, groups: Int32Array, keep: Set<number> | null = null): Float32Array {
  const out: number[] = [];
  for (let g = 0; g < groups.length; g += 3) {
    if (keep && !keep.has(g / 3)) continue;
    const start = groups[g]!;
    const n = groups[g + 1]! / 3;
    for (let i = 0; i + 1 < n; i++) {
      const a = start + i * 3;
      out.push(points[a]!, points[a + 1]!, points[a + 2]!, points[a + 3]!, points[a + 4]!, points[a + 5]!);
    }
  }
  return new Float32Array(out);
}
