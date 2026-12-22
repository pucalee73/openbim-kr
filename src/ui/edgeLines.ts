// 3D 모서리선 (레빗처럼):
// - 꺾인 모서리만 그린다. 직선과 호가 접선으로 이어지는 자리(부드러운 면 사이)에는 선을 긋지 않는다.
// - 곡면은 보는 방향에 따라 윤곽선(실루엣)을 그린다 — 원기둥 옆면의 양쪽 가장자리처럼.
import * as THREE from 'three';
import type { ModelEdge } from '../geometry/modelEdges';
import type { Vec3 } from '../geometry/workPlane';
import { arcInfo, arcMid, bulgeOf, tessellateLoop, xy, type Loop } from '../model/profile';

/** 두 변이 이 각도 안으로 이어지면 접선(부드러움) */
const SMOOTH_DEG = 1;

/** 꼭짓점 i로 들어오는 변의 끝 방향과 나가는 변의 시작 방향 (단위 벡터) */
function cornerDirs(loop: Loop, i: number): [[number, number], [number, number]] {
  const n = loop.length;
  const prev = loop[(i - 1 + n) % n]!;
  const cur = loop[i]!;
  const next = loop[(i + 1) % n]!;
  const dir = (a: Loop[number], b: Loop[number], atEnd: boolean): [number, number] => {
    const bu = bulgeOf(a);
    if (!bu) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    }
    // 호의 접선 = 중심에서 그 점으로의 방향을 돌린 것 (반시계 호면 +90°)
    const c = arcInfo(a, b, bu).center;
    const p = atEnd ? b : a;
    const rx = p[0] - c[0];
    const ry = p[1] - c[1];
    const L = Math.hypot(rx, ry) || 1;
    return bu > 0 ? [-ry / L, rx / L] : [ry / L, -rx / L];
  };
  return [dir(prev, cur, true), dir(cur, next, false)];
}

/** 꼭짓점 i가 꺾인 모서리인가 (접선으로 이어지면 false) */
export function isSharpCorner(loop: Loop, i: number): boolean {
  const [a, b] = cornerDirs(loop, i);
  return a[0] * b[0] + a[1] * b[1] < Math.cos((SMOOTH_DEG * Math.PI) / 180);
}

/** 익스트루전 모서리선 (지역 좌표, z 0 ~ height): 윗면·아랫면 윤곽 + 꺾인 꼭짓점의 수직선 */
export function extrusionEdges(loops: readonly Loop[], height: number): Float32Array {
  const out: number[] = [];
  for (const l of loops) {
    const t = tessellateLoop(l);
    for (let i = 0; i < t.length; i++) {
      const a = t[i]!;
      const b = t[(i + 1) % t.length]!;
      out.push(a[0], a[1], 0, b[0], b[1], 0, a[0], a[1], height, b[0], b[1], height);
    }
    l.forEach((v, i) => {
      if (isSharpCorner(l, i)) {
        const p = xy(v);
        out.push(p[0], p[1], 0, p[0], p[1], height);
      }
    });
  }
  return new Float32Array(out);
}

/** 익스트루전의 실제 모서리 (모서리 선택용) */
export function extrusionModelEdges(owner: string, s: { readonly loop: Loop; readonly holes: readonly Loop[]; readonly baseZ: number; readonly height: number }): ModelEdge[] {
  const out: ModelEdge[] = [];
  const [z0, z1] = [s.baseZ, s.baseZ + s.height];
  for (const l of [s.loop, ...s.holes]) {
    l.forEach((v, i) => {
      const w = l[(i + 1) % l.length]!;
      const b = bulgeOf(v);
      const m = b ? [arcMid(v, w, b)] : [];
      for (const z of [z0, z1]) out.push({ owner, pts: [xy(v), ...m, xy(w)].map((p): Vec3 => [p[0], p[1], z]) });
      if (isSharpCorner(l, i)) out.push({ owner, pts: [[v[0], v[1], z0], [v[0], v[1], z1]] });
    });
  }
  return out;
}

/**
 * 실루엣 후보: 메시에서 이웃한 두 삼각형이 살짝 꺾여 만나는 변(곡면 안쪽, 0.3° ~ 50°).
 * 위치가 같은 정점은 하나로 본다(면마다 정점을 따로 가진 메시도). 한 항목 = 두 끝 + 두 삼각형 법선 (12개 수).
 */
export function silhouetteCandidates(geo: THREE.BufferGeometry): Float32Array {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return new Float32Array();
  const idx = geo.getIndex();
  const triCount = (idx ? idx.count : pos.count) / 3;
  // 위치로 정점 합치기 (0.01 mm)
  const key = new Map<string, number>();
  const weld: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 100)},${Math.round(pos.getY(i) * 100)},${Math.round(pos.getZ(i) * 100)}`;
    let w = key.get(k);
    if (w === undefined) key.set(k, (w = key.size));
    weld.push(w);
  }
  const v = (t: number, j: number) => (idx ? idx.getX(t * 3 + j) : t * 3 + j);
  const normals: THREE.Vector3[] = [];
  const edgeTris = new Map<string, { tris: number[]; a: number; b: number }>();
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const i0 = v(t, 0);
    const i1 = v(t, 1);
    const i2 = v(t, 2);
    A.fromBufferAttribute(pos, i0);
    B.fromBufferAttribute(pos, i1);
    C.fromBufferAttribute(pos, i2);
    const n = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A));
    if (n.lengthSq() < 1e-12) {
      normals.push(n);
      continue;
    }
    normals.push(n.normalize());
    for (const [p, q] of [
      [i0, i1],
      [i1, i2],
      [i2, i0],
    ] as const) {
      const wp = weld[p]!;
      const wq = weld[q]!;
      if (wp === wq) continue;
      const k = wp < wq ? `${wp}_${wq}` : `${wq}_${wp}`;
      const e = edgeTris.get(k);
      if (e) e.tris.push(t);
      else edgeTris.set(k, { tris: [t], a: p, b: q });
    }
  }
  const lo = Math.cos((50 * Math.PI) / 180);
  const hi = Math.cos((0.3 * Math.PI) / 180);
  const out: number[] = [];
  for (const e of edgeTris.values()) {
    if (e.tris.length !== 2) continue;
    const n1 = normals[e.tris[0]!]!;
    const n2 = normals[e.tris[1]!]!;
    if (!n1.lengthSq() || !n2.lengthSq()) continue;
    const d = n1.dot(n2);
    if (d < lo || d > hi) continue;
    out.push(pos.getX(e.a), pos.getY(e.a), pos.getZ(e.a), pos.getX(e.b), pos.getY(e.b), pos.getZ(e.b), n1.x, n1.y, n1.z, n2.x, n2.y, n2.z);
  }
  return new Float32Array(out);
}

/** 보는 방향 dir(화면 안쪽)에서 한 삼각형은 앞면, 다른 하나는 뒷면인 변 = 실루엣 */
export function silhouetteSegments(cands: Float32Array, dir: THREE.Vector3): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < cands.length; i += 12) {
    const s1 = cands[i + 6]! * dir.x + cands[i + 7]! * dir.y + cands[i + 8]! * dir.z;
    const s2 = cands[i + 9]! * dir.x + cands[i + 10]! * dir.y + cands[i + 11]! * dir.z;
    // 거의 옆에서 보는 면(둘 다 0에 가까움)은 빼기 — 위에서 본 원기둥 옆면처럼 점으로만 보이고 깜빡임
    if (s1 < 0 !== s2 < 0 && Math.max(Math.abs(s1), Math.abs(s2)) > 1e-3) out.push(cands[i]!, cands[i + 1]!, cands[i + 2]!, cands[i + 3]!, cands[i + 4]!, cands[i + 5]!);
  }
  return new Float32Array(out);
}
