// STEP 읽기: 형상 커널(OCCT)로 읽어 정확한 모서리(직선·원호)와 면 메시를 얻는다
import type { OcctKernel, ShapeHandle } from 'occt-wasm';
import { classifyCurve } from '../geometry/modelEdges';
import type { Vec3 } from '../geometry/workPlane';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

const COLOR = 0xb0b8c0;

export function parseStep(k: OcctKernel, bytes: Uint8Array): UnderlayGeometry {
  let root: ShapeHandle;
  try {
    root = k.importStep(bytes.slice().buffer);
  } catch (e) {
    throw new UnderlayError('damaged', e instanceof Error ? e.message : String(e));
  }
  const b = new GeometryBuilder();
  const layer = b.layer('STEP', COLOR);
  try {
    // 부품(솔리드)마다 따로. 솔리드에 안 든 면만 있으면 전체를 하나로
    const solids = k.getSubShapes(root, 'solid');
    for (const s of solids.length ? solids : [root]) {
      const owner = b.newOwner();
      const bb = k.getBoundingBox(s);
      const size = Math.hypot(bb.xmax - bb.xmin, bb.ymax - bb.ymin, bb.zmax - bb.zmin);
      const mesh = k.meshShape(s, { linearDeflection: Math.max(0.05, size * 2e-4), angularDeflection: 0.3 });
      const P = mesh.positions;
      const v = (i: number): Vec3 => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
      for (let i = 0; i + 2 < mesh.indices.length; i += 3) b.tri(v(mesh.indices[i]!), v(mesh.indices[i + 1]!), v(mesh.indices[i + 2]!), layer, COLOR, owner);
      for (const e of k.getSubShapes(s, 'edge')) curve(k, e, b, layer);
    }
  } finally {
    k.releaseAll();
  }
  return b.build(1, true); // OCCT는 STEP의 단위를 mm로 바꿔 준다
}

function curve(k: OcctKernel, e: ShapeHandle, b: GeometryBuilder, layer: number): void {
  let r: { first: number; last: number };
  try {
    r = k.curveParameters(e);
  } catch {
    return; // 점으로 줄어든 모서리(원뿔 꼭짓점 등)
  }
  const at = (t: number): Vec3 => {
    const p = k.curvePointAtParam(e, r.first + (r.last - r.first) * t);
    return [p.x, p.y, p.z];
  };
  b.curve(at, k.curveIsClosed(e), classifyCurve, layer, COLOR);
}
