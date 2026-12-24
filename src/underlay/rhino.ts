// 라이노 3DM 읽기: 공식 라이브러리 rhino3dm(MIT). 모서리는 원래 곡선에서, 면은 파일에 저장된 렌더 메시에서 얻는다.
import type * as RH from 'rhino3dm';
import * as THREE from 'three';
import { classifyCurve } from '../geometry/modelEdges';
import type { Vec3 } from '../geometry/workPlane';
import { meshEdges } from './meshEdges';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

type XYZ = { X: number; Y: number; Z: number };
const v3 = (p: XYZ): Vec3 => [p.X, p.Y, p.Z];
const rgb = (c: { r: number; g: number; b: number }) => (c.r << 16) | (c.g << 8) | c.b;
/** UnitSystem 값 → mm */
const UNIT: Readonly<Record<string, number>> = { Microns: 1e-3, Millimeters: 1, Centimeters: 10, Decimeters: 100, Meters: 1000, Kilometers: 1e6, Microinches: 2.54e-5, Mils: 0.0254, Inches: 25.4, Feet: 304.8, Yards: 914.4, Miles: 1_609_344 };

export async function parse3dm(bytes: Uint8Array, wasmBinary?: Uint8Array): Promise<UnderlayGeometry> {
  const init = (await import('rhino3dm')).default as unknown as (o: object) => Promise<any>;
  const url = wasmBinary ? '' : new URL('../../node_modules/rhino3dm/rhino3dm.wasm', import.meta.url).href;
  const R = await init(wasmBinary ? { wasmBinary } : { locateFile: () => url });
  let doc: any = null;
  try {
    doc = R.File3dm.fromByteArray(bytes);
  } catch {
    /* 아래에서 알림 */
  }
  if (!doc) throw new UnderlayError('damaged', '3DM을 읽을 수 없음');
  const unitMm = Object.entries(UNIT).find(([k]) => R.UnitSystem[k] === doc.settings.modelUnitSystem)?.[1] ?? null;
  const mm = unitMm ?? 1;
  const b = new GeometryBuilder();

  // 도면층: "부모::자식", 부모가 꺼져 있으면 꺼진 것
  const layers = new Map<number, number>();
  const all = [...doc.layers] as RH.Layer[];
  const byId = new Map(all.map((l) => [l.id, l] as const));
  const visible = (l: RH.Layer | undefined, d = 0): boolean => !l || (l.isVisible && (d > 20 || visible(byId.get(l.parentLayerId), d + 1)));
  for (const l of all) if (!l.isDeleted) layers.set(l.layerIndex, b.layer(l.fullPath, rgb(l.color), !visible(l)));

  /** classifyCurve의 오차는 mm라 파일 단위를 mm로 바꿔 묻는다 */
  const classify = (p: readonly Vec3[]) => classifyCurve(p.map((q): Vec3 => [q[0] * mm, q[1] * mm, q[2] * mm]))?.map((q): Vec3 => [q[0] / mm, q[1] / mm, q[2] / mm]) ?? null;
  let flat = true;

  interface Ctx {
    readonly m: THREE.Matrix4 | null;
    readonly layer: number;
    readonly color: number;
    readonly owner: number;
  }
  const put = (c: Ctx, p: Vec3): Vec3 => {
    const q = c.m ? (new THREE.Vector3(...p).applyMatrix4(c.m).toArray() as Vec3) : p;
    if (Math.abs(q[2]) * mm > 0.01) flat = false;
    return q;
  };
  const curve = (cv: RH.Curve, c: Ctx) => {
    const d = cv.domain as unknown as { T0: number; T1: number };
    const at = (t0: number, t1: number) => (k: number) => put(c, v3(cv.pointAt(t0 + (t1 - t0) * k) as unknown as XYZ));
    const five = (f: (k: number) => Vec3) => [0, 0.25, 0.5, 0.75, 1].map(f);
    if (cv.isClosed || cv.spanCount <= 1 || classify(five(at(d.T0, d.T1)))) {
      const f = at(d.T0, d.T1);
      const closedArc = cv.isClosed && [[0, 0.5], [0.5, 1]].every(([p, q]) => classify([0, 0.25, 0.5, 0.75, 1].map((k) => f(p! + (q! - p!) * k)))?.length === 3);
      if (cv.spanCount <= 1 || !cv.isClosed || closedArc) return b.curve(f, cv.isClosed, classify, c.layer, c.color);
    }
    // 폴리선·이어진 곡선: 마디마다 직선·원호로, 자유 곡선이 이어진 구간은 한 묶음으로
    const knots = [...new Set((cv.spanVector() as number[]).map(Number))].sort((x, y) => x - y);
    let g = -1;
    for (let i = 1; i < knots.length; i++) {
      const f = at(knots[i - 1]!, knots[i]!);
      const e = classify(five(f));
      if (e) {
        g = -1;
        if (e.length === 3) b.arc(e[0]!, e[1]!, e[2]!, c.layer, c.color);
        else b.line(e[0]!, e[1]!, c.layer, c.color);
        continue;
      }
      if (g < 0) g = b.newGroup();
      const n = Math.max(6, Math.ceil(48 / knots.length));
      for (let k = 0; k < n; k++) b.line(f(k / n), f((k + 1) / n), c.layer, c.color, g);
    }
  };
  const mesh = (m: RH.Mesh | null, c: Ctx, edges: boolean): boolean => {
    if (!m) return false;
    const buf = (m as unknown as { toThreejsBuffers(up: boolean): { position: Float32Array; index: Uint32Array } }).toThreejsBuffers(false);
    const v = (i: number) => put(c, [buf.position[i * 3]!, buf.position[i * 3 + 1]!, buf.position[i * 3 + 2]!]);
    for (let i = 0; i + 2 < buf.index.length; i += 3) b.tri(v(buf.index[i]!), v(buf.index[i + 1]!), v(buf.index[i + 2]!), c.layer, c.color, c.owner);
    if (edges) b.found(meshEdges(buf.position, buf.index, 0.01 / mm), (p) => put(c, p), c.layer, c.color);
    return true;
  };
  let bare = 0;
  const brep = (x: RH.Brep, c: Ctx, own?: RH.Mesh | null) => {
    for (const e of x.edges) {
      // 원통이 제 자신과 만나는 이음매는 뺀다
      if (e.trimCount === 2 && new Set(e.adjacentFaces()).size === 1) continue;
      curve(e, c);
    }
    let any = own ? mesh(own, c, false) : false;
    if (!own) for (const f of x.faces) any = mesh(f.getMesh(R.MeshType.Any), c, false) || any;
    if (!any) bare++;
  };
  const defs = doc.instanceDefinitions;
  const draw = (o: { attributes: RH.ObjectAttributes; geometry: RH.GeometryBase }, up: Ctx | null, depth: number): void => {
    const a = o.attributes;
    if (a.mode === R.ObjectMode.Hidden) return;
    const layer = layers.get(a.layerIndex) ?? 0;
    const color = a.colorSource === R.ObjectColorSource.ColorFromObject ? rgb(a.objectColor) : a.colorSource === R.ObjectColorSource.ColorFromParent && up ? up.color : (b.layers[layer]?.color ?? 0);
    const c: Ctx = { m: up?.m ?? null, layer, color, owner: b.newOwner() };
    const g = o.geometry as any;
    if (g instanceof R.InstanceReferenceGeometry) {
      const def = depth < 24 ? defs.findId(g.parentIdefId) : null;
      if (!def) return b.skip('Block');
      const X = g.xform as Record<string, number>;
      const M = new THREE.Matrix4().set(...(['M00', 'M01', 'M02', 'M03', 'M10', 'M11', 'M12', 'M13', 'M20', 'M21', 'M22', 'M23', 'M30', 'M31', 'M32', 'M33'].map((k) => X[k]!) as Parameters<THREE.Matrix4['set']>));
      const next = { ...c, m: c.m ? c.m.clone().multiply(M) : M };
      for (const id of def.getObjectIds()) {
        const x = doc.objects.findId(id);
        if (x) draw(x, next, depth + 1);
      }
    } else if (g instanceof R.Curve) curve(g, c);
    else if (g instanceof R.Mesh) mesh(g, c, true);
    else if (g instanceof R.Extrusion) brep(g.toBrep(), c, g.getMesh(R.MeshType.Any));
    else if (g instanceof R.Brep) brep(g, c);
    else if (g instanceof R.Surface) brep(R.Brep.createFromSurface(g), c);
    else if (g instanceof R.TextEntity) {
      const pl = g.plane as { Origin: XYZ; XAxis: XYZ; YAxis: XYZ };
      const p = put(c, v3(pl.Origin));
      const dir = (q: XYZ) => new THREE.Vector3(...put(c, [pl.Origin.X + q.X, pl.Origin.Y + q.Y, pl.Origin.Z + q.Z])).sub(new THREE.Vector3(...p));
      const [u, v] = [dir(pl.XAxis), dir(pl.YAxis)];
      const h = v.length();
      b.texts.push({ layer, color, p, u: u.normalize().toArray(), v: v.normalize().toArray(), h: g.textHeight * (g.dimensionScale || 1) * h, w: 1, lines: String(g.plainText).split(/\r?\n/), ax: 0, ay: 1 });
    } else b.skip(g.constructor.name);
  };
  for (const o of doc.objects) if (o.attributes.mode !== R.ObjectMode.InstanceDefinitionObject) draw(o, null, 0);
  // 음영 메시 없이 저장한 물체는 모서리만 보인다 (라이노의 "작게 저장")
  if (bare) b.skip('면 메시 없음', bare);
  return b.build(unitMm, !flat);
}
