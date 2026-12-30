// OCCT(occt-wasm)로 SolidJob → SolidResult. Worker와 Node 테스트가 함께 쓴다(브라우저 API를 쓰지 않음).
import { SweepMode, TransitionMode, type OcctKernel, type ShapeHandle } from 'occt-wasm';
import { arcMid, bulgeOf, plainProfile, profileToLoop, reverseRing, tessellateLoop, xy, type LoopVertex } from '../../model/profile';
import type { Point2, Profile, ProfileRing } from '../../model/types';
import { isMeshSolid, meshResult } from '../meshSolid';
import { cutGroups, mergeResults, type MeshSolid, MESH_DEFLECTION, type RevolveSolid, type SolidForm, type SolidJob, type SolidResult, type Sweep3DSolid, type SweepSolid } from '../kernel';
import { blendRuns, type BlendRun, type SectionEdge } from '../blend';
import { classifyCurve } from '../modelEdges';
import { sweepRuns, type MiterCut } from '../path3d';
import { carryFrame, cross3, dirToWorld, pathLoop, planeFrame, rotateDir, rotatePoint, startDir, sweepPath3d, sweepProfileFrame, toWorld, type Frame, type Vec3 } from '../workPlane';

const V = (x: number, y: number, z: number) => ({ x, y, z });

const vec = (p: Vec3) => V(p[0], p[1], p[2]);

/** 닫힌 선 → 와이어 (호 변은 시작·중간·끝 세 점 호). f = 그 선이 놓인 면 */
function ringWire(k: OcctKernel, ring: ProfileRing, f: Frame): ShapeHandle {
  const pts = ring.outer;
  const mids = new Map((ring.arcs ?? []).map((a) => [a.edge, a.mid] as const));
  const at = (p: Point2) => vec(toWorld(f, p));
  const edges: ShapeHandle[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const m = mids.get(i);
    edges.push(m ? k.makeArcEdge(at(a), at(m), at(b)) : k.makeLineEdge(at(a), at(b)));
  }
  return k.makeWire(edges);
}

function profileFace(k: OcctKernel, p: Profile, f: Frame): ShapeHandle {
  const face = k.makeFace(ringWire(k, p, f));
  // 구멍은 OCCT 관례대로 바깥과 반대 방향(시계)으로
  return p.holes?.length ? k.addHolesInFace(face, p.holes.map((h) => ringWire(k, reverseRing(h), f))) : face;
}

const RAD = Math.PI / 180;

function revolve(k: OcctKernel, s: RevolveSolid): ShapeHandle {
  const f = planeFrame(s.plane);
  const a = toWorld(f, s.axis[0]);
  const b = toWorld(f, s.axis[1]);
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const d: Vec3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L];
  // 시작 각도만큼 면을 먼저 돌린 뒤 나머지를 회전
  const t0 = s.angle0 * RAD;
  const start: Frame = t0 ? { o: rotatePoint(f.o, a, d, t0), u: rotateDir(f.u, d, t0), v: rotateDir(f.v, d, t0), w: rotateDir(f.w, d, t0) } : f;
  const span = s.angle1 - s.angle0;
  return k.revolve(profileFace(k, s.profile, start), { point: vec(a), direction: vec(d) }, span > 360 - 1e-9 ? 2 * Math.PI : span * RAD);
}

/** 스윕: 단면은 경로면에 대해 돌지 않고, 꺾인 곳은 마이터(RightCorner). 구멍은 따로 밀어서 뺀다 */
function sweep(k: OcctKernel, s: SweepSolid): ShapeHandle {
  const pf = planeFrame(s.plane);
  const l = pathLoop(s.path);
  const at = (p: LoopVertex) => vec(toWorld(pf, [p[0], p[1]]));
  const edge = (a: LoopVertex, b: LoopVertex, bu: number) => (bu ? k.makeArcEdge(at(a), at(arcMid(a, b, bu)), at(b)) : k.makeLineEdge(at(a), at(b)));
  let section = sweepProfileFrame(s.plane, s.path);
  const spine: ShapeHandle[] = [];
  const n = l.length;
  if (s.path.closed) {
    // 닫힌 경로는 첫 변의 가운데에서 시작한다 — 첫 꼭짓점이 꺾여 있어도 마이터가 되게
    const a = l[0]!;
    const b = l[1]!;
    const bu = bulgeOf(a);
    const half = Math.tan(Math.atan(bu) / 2);
    const m = bu ? arcMid(a, b, bu) : ([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const);
    section = carryFrame(section, pf.w, toWorld(pf, m), dirToWorld(pf, startDir(m, xy(b), half)));
    spine.push(edge([m[0], m[1]], b, half));
    for (let i = 1; i < n; i++) spine.push(edge(l[i]!, l[(i + 1) % n]!, bulgeOf(l[i]!)));
    spine.push(edge(a, [m[0], m[1]], half));
  } else for (let i = 0; i < n - 1; i++) spine.push(edge(l[i]!, l[i + 1]!, bulgeOf(l[i]!)));
  const wire = k.makeWire(spine);
  const run = (ring: ProfileRing) => k.sweepFull(ringWire(k, ring, section), wire, { mode: SweepMode.FixedUp, up: vec(pf.w), transitionMode: TransitionMode.RightCorner });
  const outer = run(s.profile);
  return s.profile.holes?.length ? k.cutAll(outer, s.profile.holes.map(run)) : outer;
}

/** 3D 경로: 한 번에 밀 수 있는 구간마다 밀고, 끊은 자리는 마이터 면에서 잘라 맞댄다 */
function sweep3d(k: OcctKernel, s: Sweep3DSolid): ShapeHandle {
  const loops = [s.profile, ...(s.profile.holes ?? [])].map(profileToLoop);
  /** 원점(경로)에서 단면의 가장 먼 점까지 */
  const R = Math.max(...loops.flatMap((l) => tessellateLoop(l)).map((p) => Math.hypot(p[0], p[1])));
  const parts = sweepRuns(s.path).map((run) => {
    const spine = run.edges.map((e) => (e.m ? k.makeArcEdge(vec(e.a), vec(e.m), vec(e.b)) : k.makeLineEdge(vec(e.a), vec(e.b))));
    let section = run.section;
    // 자를 쪽은 곧게 더 밀어 두었다가 마이터 면에서 자른다
    const reach = (c: MiterCut) => R * c.tan + 10;
    const far = (c: MiterCut): Vec3 => [c.p[0] + c.out[0] * reach(c), c.p[1] + c.out[1] * reach(c), c.p[2] + c.out[2] * reach(c)];
    if (run.startCut) {
      const o = far(run.startCut);
      spine.unshift(k.makeLineEdge(vec(o), vec(run.startCut.p)));
      section = { ...section, o };
    }
    if (run.endCut) spine.push(k.makeLineEdge(vec(run.endCut.p), vec(far(run.endCut))));
    const wire = k.makeWire(spine);
    const push = (ring: ProfileRing) => k.sweepFull(ringWire(k, ring, section), wire, { mode: SweepMode.Fixed, transitionMode: TransitionMode.RightCorner });
    let shape = push(s.profile);
    if (s.profile.holes?.length) shape = k.cutAll(shape, s.profile.holes.map(push));
    const tools = [run.startCut && ([run.startCut, -1] as const), run.endCut && ([run.endCut, 1] as const)].filter((x) => !!x).map(([c, side]) => {
      // 마이터 면 바깥쪽을 덮는 상자 (다른 구간까지 자르지 않게 필요한 만큼만)
      const h = 2 * (R + reach(c));
      const u0 = cross3(c.n, Math.abs(c.n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
      const l = Math.hypot(...u0);
      const u: Vec3 = [u0[0] / l, u0[1] / l, u0[2] / l];
      const f: Frame = { o: c.p, u, v: cross3(c.n, u), w: c.n };
      const face = k.makeFace(ringWire(k, { outer: [[-h, -h], [h, -h], [h, h], [-h, h]] }, f));
      return k.extrude(face, c.n[0] * h * side, c.n[1] * h * side, c.n[2] * h * side);
    });
    if (tools.length) shape = k.cutAll(shape, tools);
    return shape;
  });
  return parts.length > 1 ? k.fuseAll(parts) : parts[0]!;
}

/** 시작과 끝의 단면이 다른 스윕: 경로의 변마다 단면들을 이어 만들고 합친다 */
function blend(k: OcctKernel, runs: readonly BlendRun[] | null): ShapeHandle {
  if (!runs) throw new Error('시작과 끝의 단면을 이을 수 없음');
  const wire = (edges: readonly SectionEdge[]) => k.makeWire(edges.map((e) => (e.straight ? k.makeLineEdge(vec(e.p), vec(e.q)) : k.makeArcEdge(vec(e.p), vec(e.m), vec(e.q)))));
  const parts = runs.map((r) => {
    const [outer, ...holes] = r.stations[0]!.map((_, i) => k.loft(r.stations.map((s) => wire(s[i]!)), true, !r.smooth));
    return holes.length ? k.cutAll(outer!, holes) : outer!;
  });
  return parts.length > 1 ? k.fuseAll(parts) : parts[0]!;
}

function formShape(k: OcctKernel, f: SolidForm): ShapeHandle {
  if ((f.kind === 'sweep' || f.kind === 'sweep3d') && f.endProfile) {
    const { path, dirs } = f.kind === 'sweep' ? sweepPath3d(f.plane, f.path) : { path: f.path, dirs: null };
    return blend(k, blendRuns(path, f.profile, f.endProfile, dirs));
  }
  if (f.kind === 'revolve') return revolve(k, f);
  if (f.kind === 'sweep') return sweep(k, f);
  if (f.kind === 'sweep3d') return sweep3d(k, f);
  if (f.kind === 'extrude') {
    const pf = planeFrame(f.plane);
    const h = f.z1 - f.z0;
    return k.extrude(profileFace(k, f.profile, { ...pf, o: toWorld(pf, [0, 0], f.z0) }), pf.w[0] * h, pf.w[1] * h, pf.w[2] * h);
  }
  if (f.kind === 'mesh') throw new Error('면 덩어리는 meshSolid.ts가 만든다');
  if (f.kind === 'prism') throw new Error('기운 기둥 조각은 prism.ts가 만든다');
  return k.extrude(profileFace(k, f.profile, planeFrame({ z: f.z0 })), 0, 0, f.z1 - f.z0);
}

/** 면 덩어리만이면 바로 만든 결과, 아니면 null (엔진을 내려받지 않아도 된다) */
export const meshOnly = (job: SolidJob): SolidResult | null => (job.forms.some(isMeshSolid) && job.forms.every((f) => f.void || isMeshSolid(f)) ? mergeResults(job.forms.filter(isMeshSolid).map(meshResult)) : null);

export function buildSolid(k: OcctKernel, all: SolidJob): SolidResult {
  const meshes = meshOnly(all);
  if (meshes) return meshes;
  if (all.forms.some(isMeshSolid)) {
    // 면 덩어리는 자르거나 합치지 않고 나란히 둔다. skip은 번호라서 뺀 만큼 당긴다
    const at = new Map(all.forms.flatMap((f, i) => (isMeshSolid(f) ? [] : [i])).map((i, n) => [i, n]));
    const rest = all.forms.filter((f) => !isMeshSolid(f)).map((f) => (f.skip ? { ...f, skip: f.skip.flatMap((i) => at.get(i) ?? []) } : f));
    return mergeResults([buildSolid(k, { forms: rest }), ...all.forms.filter(isMeshSolid).map(meshResult)]);
  }
  const input = all as { readonly forms: readonly Exclude<SolidForm, MeshSolid>[] };
  const plain = (f: Exclude<SolidForm, MeshSolid>): SolidForm => ({ ...f, profile: plainProfile(f.profile), ...('endProfile' in f && f.endProfile ? { endProfile: plainProfile(f.endProfile) } : {}), ...(f.carve ? { carve: f.carve.filter((c): c is Exclude<SolidForm, MeshSolid> => !isMeshSolid(c)).map(plain) } : {}) });
  const job: SolidJob = { forms: input.forms.map(plain) };
  try {
    const prisms = job.forms.map((f) => ({ void: f.void, shape: formShape(k, f) }));
    // 자기 교차한 스윕은 불리언 뒤엔 드러나지 않을 수 있어 형상마다 먼저 본다
    const formsValid = job.forms.every((f, i) => f.kind === undefined || k.isValid(prisms[i]!.shape));
    const solids = prisms.filter((p) => !p.void);
    const voids = prisms.filter((p) => p.void);
    if (!solids.length) throw new Error('솔리드 형상이 없음');
    const tool = (i: number): ShapeHandle => {
      const carve = job.forms[i]!.carve;
      return carve?.length ? k.cutAll(prisms[i]!.shape, carve.map((c) => formShape(k, c))) : prisms[i]!.shape;
    };
    const tools = new Map(job.forms.flatMap((f, i) => (f.void ? [[i, tool(i)] as const] : [])));
    // 같은 보이드들이 자르는 솔리드끼리 합쳐 자르고, 그 결과들을 합친다
    const done = cutGroups(job.forms).map((g) => {
      const own = g.solids.map((i) => prisms[i]!.shape);
      const body = own.length > 1 ? k.fuseAll(own) : own[0]!;
      return g.voids.length ? k.cutAll(body, g.voids.map((i) => tools.get(i)!)) : body;
    });
    let shape = done.length > 1 ? k.fuseAll(done) : done[0]!;
    // 합치기·빼기로 쪼개진 같은 평면·같은 원통면을 하나로 (모서리가 실제 모서리만 남게)
    if (solids.length > 1 || voids.length || job.forms[0]!.kind) shape = k.unifySameDomain(shape);
    const n = k.getSubShapes(shape, 'solid').length;
    const volume = n ? k.getVolume(shape) : 0;
    const bb = n ? k.getBoundingBox(shape) : null;
    const mesh = n ? k.meshShape(shape, { linearDeflection: MESH_DEFLECTION.linear, angularDeflection: MESH_DEFLECTION.angular }) : null;
    // 모서리선은 메시의 점을 그대로 따라가게(삼각분할에서) — 접선으로 이어지는 면 사이 모서리는 뺀다
    const wire = n && mesh ? k.wireframe(shape, { deflection: MESH_DEFLECTION.linear, source: 'triangulation' }) : null;
    const keep = wire && mesh ? sharpEdgeGroups(k, shape, mesh, wire) : null;
    return {
      positions: mesh ? mesh.positions.slice() : new Float32Array(),
      normals: mesh ? mesh.normals.slice() : new Float32Array(),
      indices: mesh ? mesh.indices.slice() : new Uint32Array(),
      edges: wire ? polylinesToSegments(wire.points, wire.edgeGroups, keep) : new Float32Array(),
      curves: wire && keep ? edgeCurves(k, shape, wire.edgeGroupsIndexed, keep) : [],
      volume,
      solids: n,
      zRange: bb ? [bb.zmin, bb.zmax] : null,
      valid: formsValid,
    };
  } finally {
    k.releaseAll(); // 이 작업에서 만든 형상을 모두 회수 (결과는 복사해 둠)
  }
}

/** 그리는 모서리의 곡선. 커브 종류를 묻지 않고 점을 찍어 가린다 — 스윕이 만든 곧은 B스플라인도 직선으로 */
function edgeCurves(k: OcctKernel, shape: ShapeHandle, indexed: Int32Array, keep: Set<number>): Vec3[][] {
  const edges = k.getSubShapes(shape, 'edge');
  const out: Vec3[][] = [];
  for (const g of keep) {
    const e = edges[indexed[g]!]!;
    const { first, last } = k.curveParameters(e);
    const at = (t: number): Vec3 => {
      const p = k.curvePointAtParam(e, first + (last - first) * t);
      return [p.x, p.y, p.z];
    };
    const spans = k.curveIsClosed(e) ? ([[0, 0.5], [0.5, 1]] as const) : ([[0, 1]] as const);
    for (const [a, b] of spans) {
      const c = classifyCurve([0, 0.25, 0.5, 0.75, 1].map((t) => at(a + (b - a) * t)));
      if (c) out.push(c);
    }
  }
  return out;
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
