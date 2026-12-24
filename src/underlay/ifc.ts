// IFC 읽기: web-ifc(MPL-2.0)가 만든 메시에서 면과 모서리를 얻는다. 도면층 = IFC 클래스.
import type { Vec3 } from '../geometry/workPlane';
import { meshEdges, type FoundEdge } from './meshEdges';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

/** 자주 쓰는 클래스의 한글 이름 (도면층 이름 = "벽 (IfcWall)") */
const NAMES: Readonly<Record<string, string>> = {
  IFCWALL: '벽', IFCWALLSTANDARDCASE: '벽', IFCSLAB: '바닥', IFCROOF: '지붕', IFCCOLUMN: '기둥', IFCBEAM: '보', IFCDOOR: '문', IFCWINDOW: '창', IFCSTAIR: '계단', IFCSTAIRFLIGHT: '계단', IFCRAILING: '난간', IFCRAMP: '경사로', IFCRAMPFLIGHT: '경사로', IFCCOVERING: '마감', IFCCURTAINWALL: '커튼월', IFCPLATE: '패널', IFCMEMBER: '부재', IFCFURNISHINGELEMENT: '가구', IFCFURNITURE: '가구', IFCBUILDINGELEMENTPROXY: '일반 모델', IFCSITE: '대지', IFCSPACE: '공간', IFCOPENINGELEMENT: '개구부', IFCFOOTING: '기초', IFCPILE: '말뚝',
};
const HIDE = new Set(['IFCSPACE', 'IFCOPENINGELEMENT', 'IFCOPENINGSTANDARDCASE']);

export async function parseIfc(bytes: Uint8Array, wasmPath?: string): Promise<UnderlayGeometry> {
  const W = await import('web-ifc');
  const api = new W.IfcAPI();
  const url = wasmPath ?? new URL('../../node_modules/web-ifc/web-ifc.wasm', import.meta.url).href;
  await api.Init(() => url, true);
  api.SetLogLevel(W.LogLevel.LOG_LEVEL_OFF);
  let model = -1;
  try {
    model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  } catch (e) {
    throw new UnderlayError('damaged', e instanceof Error ? e.message : String(e));
  }
  if (model < 0 || !api.GetModelSchema(model)) throw new UnderlayError('damaged', 'IFC를 읽을 수 없음');
  const b = new GeometryBuilder();
  // 같은 형상을 여러 번 놓는 경우(문·창·가구)가 많아 형상마다 한 번만 모서리를 찾는다
  const cache = new Map<number, { v: Float32Array; ix: Uint32Array; edges: FoundEdge[] }>();
  api.StreamAllMeshes(model, (fm) => {
    const cls = String(api.GetNameFromTypeCode(api.GetLineType(model, fm.expressID))).toUpperCase();
    const pretty = String(api.GetNameFromTypeCode(api.GetLineType(model, fm.expressID)));
    const layer = b.layer(NAMES[cls] ? `${NAMES[cls]} (${pretty})` : pretty, 0xb0b8c0, HIDE.has(cls));
    const owner = b.newOwner();
    for (let i = 0; i < fm.geometries.size(); i++) {
      const pg = fm.geometries.get(i);
      let g = cache.get(pg.geometryExpressID);
      if (!g) {
        const raw = api.GetGeometry(model, pg.geometryExpressID);
        const src = api.GetVertexArray(raw.GetVertexData(), raw.GetVertexDataSize());
        const v = new Float32Array(src.length / 2);
        for (let k = 0, o = 0; k < src.length; k += 6) (v[o++] = src[k]!), (v[o++] = src[k + 1]!), (v[o++] = src[k + 2]!);
        const ix = api.GetIndexArray(raw.GetIndexData(), raw.GetIndexDataSize()).slice();
        // 좌표는 아직 파일 단위라 크기에 견주어 같은 점을 정한다
        let size = 0;
        for (const x of v) size = Math.max(size, Math.abs(x));
        g = { v, ix, edges: meshEdges(v, ix, Math.max(size * 1e-6, 1e-9)) };
        cache.set(pg.geometryExpressID, g);
        raw.delete();
      }
      const T = pg.flatTransformation;
      // web-ifc는 m, Y가 위 → mm, Z가 위
      const at = (x: number, y: number, z: number): Vec3 => {
        const X = T[0]! * x + T[4]! * y + T[8]! * z + T[12]!;
        const Y = T[1]! * x + T[5]! * y + T[9]! * z + T[13]!;
        const Z = T[2]! * x + T[6]! * y + T[10]! * z + T[14]!;
        return [X * 1000, -Z * 1000, Y * 1000];
      };
      const c = pg.color;
      const color = c ? (Math.round(c.x * 255) << 16) | (Math.round(c.y * 255) << 8) | Math.round(c.z * 255) : 0xb0b8c0;
      const vert = (k: number) => at(g.v[k * 3]!, g.v[k * 3 + 1]!, g.v[k * 3 + 2]!);
      for (let k = 0; k + 2 < g.ix.length; k += 3) b.tri(vert(g.ix[k]!), vert(g.ix[k + 1]!), vert(g.ix[k + 2]!), layer, color, owner);
      b.found(g.edges, (p) => at(...p), layer, color);
    }
  });
  api.CloseModel(model);
  return b.build(1, true);
}
