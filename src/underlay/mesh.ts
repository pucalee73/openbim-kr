// 메시 파일(OBJ·STL·FBX·glTF) 읽기: three.js 로더로 읽고, 꺾인 모서리에서 직선·원호를 되살린다
import * as THREE from 'three';
import type { Vec3 } from '../geometry/workPlane';
import { meshEdges } from './meshEdges';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

/** 로더가 재질 그림을 불러오려 할 때 쓰는 빈 그림 (Worker에는 document가 없다. 그림은 쓰지 않는다) */
function noImages(): void {
  const g = globalThis as { document?: unknown };
  g.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, setAttribute() {}, style: {} }) };
}

export async function parseMesh(bytes: Uint8Array, name: string): Promise<UnderlayGeometry> {
  noImages();
  const ext = name.split('.').pop()!.toLowerCase();
  const buf = bytes.slice().buffer;
  let root: THREE.Object3D;
  let unit: number | null = null;
  let yUp = false;
  try {
    if (ext === 'obj') root = new (await import('three/examples/jsm/loaders/OBJLoader.js')).OBJLoader().parse(new TextDecoder().decode(bytes));
    else if (ext === 'stl') root = new THREE.Mesh(new (await import('three/examples/jsm/loaders/STLLoader.js')).STLLoader().parse(buf));
    else if (ext === 'fbx') {
      root = new (await import('three/examples/jsm/loaders/FBXLoader.js')).FBXLoader().parse(buf, '');
      // FBX의 기본 단위는 cm, UnitScaleFactor는 1 단위가 몇 cm인가
      const k = Number((root.userData as { unitScaleFactor?: number }).unitScaleFactor);
      unit = 10 * (k > 0 ? k : 1);
      yUp = fbxUpAxis(bytes) !== 2;
    } else {
      root = (await new (await import('three/examples/jsm/loaders/GLTFLoader.js')).GLTFLoader().parseAsync(ext === 'gltf' ? new TextDecoder().decode(bytes) : buf, '')).scene;
      unit = 1000; // glTF는 늘 m, Y가 위
      yUp = true;
    }
  } catch (e) {
    throw new UnderlayError('damaged', e instanceof Error ? e.message : String(e));
  }
  root.updateMatrixWorld(true);
  const b = new GeometryBuilder();
  const names = new Set<string>();
  root.traverse((o) => void ((o as THREE.Mesh).isMesh && names.add(o.name)));
  const each = names.size > 1 && names.size <= 200; // 물체가 너무 많으면 도면층을 나누지 않는다
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    const pos = m.geometry?.getAttribute?.('position');
    if (!pos) return;
    const layer = b.layer(each && o.name ? o.name : ext.toUpperCase(), 0xb0b8c0);
    const P: number[] = [];
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) P.push(...v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).toArray());
    const at = (i: number): Vec3 => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
    const idx = m.geometry.index ? Array.from(m.geometry.index.array) : Array.from({ length: pos.count }, (_, i) => i);
    if ((o as THREE.LineSegments).isLineSegments) for (let i = 0; i + 1 < idx.length; i += 2) b.line(at(idx[i]!), at(idx[i + 1]!), layer, 0x505860);
    else if ((o as THREE.Line).isLine) b.path(idx.map(at), false, sizeOf(P) * 1e-5, layer, 0x505860);
    else if (m.isMesh) {
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshLambertMaterial | undefined;
      const color = mat?.color?.getHex() ?? 0xb0b8c0;
      const owner = b.newOwner();
      for (let i = 0; i + 2 < idx.length; i += 3) b.tri(at(idx[i]!), at(idx[i + 1]!), at(idx[i + 2]!), layer, color, owner);
      b.found(meshEdges(P, idx, Math.max(sizeOf(P) * 1e-5, 1e-9)), (p) => p, layer, 0x505860);
    }
  });
  return { ...b.build(unit, true), ...(yUp ? { yUp } : {}) };
}

function sizeOf(P: readonly number[]): number {
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  P.forEach((v, i) => ((lo[i % 3] = Math.min(lo[i % 3]!, v)), (hi[i % 3] = Math.max(hi[i % 3]!, v))));
  return Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
}

/** FBX 전역 설정의 UpAxis (0=X, 1=Y, 2=Z). 못 찾으면 Y */
function fbxUpAxis(b: Uint8Array): number {
  const s = new TextDecoder('latin1').decode(b);
  const text = /"UpAxis",[^\n]*,\s*(\d)\s*$/m.exec(s);
  if (text) return Number(text[1]);
  // 이진: S"UpAxis" S"int" S"Integer" S"" I<4바이트>
  const i = s.indexOf('\u0006\0\0\0UpAxis');
  if (i < 0) return 1;
  const j = s.indexOf('I', s.indexOf('Integer', i) + 7);
  return j > 0 && j - i < 80 ? new DataView(b.buffer, b.byteOffset).getInt32(j + 1, true) : 1;
}
