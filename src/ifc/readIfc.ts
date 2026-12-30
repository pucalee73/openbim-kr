// IFC 가져오기 1단계: 파일을 web-ifc로 읽어 요소마다 메시, 레벨, 유형, 재료를 모은다 (결정사항 2026-12-30 (9)).
// 형상을 어떻게 그렸는지(밀어내기, 불리언, 면)는 보지 않고 만들어진 메시만 본다. 무엇을 우리 요소로 되살릴지는 recognize.ts가 정한다.
import { UnderlayError } from '../underlay/types';

export interface RawMaterial {
  readonly name: string;
  readonly color?: string;
  /** % */
  readonly transparency?: number;
}
export interface RawPiece {
  /** mm, Z가 위 */
  readonly pos: Float64Array;
  readonly idx: Uint32Array;
  readonly material: RawMaterial;
}
export interface RawLayers {
  /** 파일에 적힌 순서 */
  readonly layers: readonly (RawMaterial & { readonly thickness: number; readonly air: boolean })[];
  /** 레이어가 쌓이는 쪽: 요소 자리의 축(모델 좌표). 모르면 null */
  readonly dir: readonly [number, number, number] | null;
}
export interface RawProduct {
  readonly guid: string;
  /** 대문자 (IFCWALL …) */
  readonly cls: string;
  readonly name: string;
  readonly typeName: string;
  /** levels의 번호. 모르면 -1 */
  readonly level: number;
  readonly layers: RawLayers | null;
  readonly pieces: readonly RawPiece[];
}
export interface RawIfc {
  readonly levels: readonly { readonly name: string; readonly elevation: number }[];
  readonly products: readonly RawProduct[];
}

/** 몸이 없거나 우리 모델에 담지 않는 것 */
const SKIP = new Set(['IFCSPACE', 'IFCOPENINGELEMENT', 'IFCOPENINGSTANDARDCASE', 'IFCANNOTATION', 'IFCGRID', 'IFCVIRTUALELEMENT', 'IFCREFERENT', 'IFCALIGNMENT', 'IFCSPATIALZONE', 'IFCPORT', 'IFCDISTRIBUTIONPORT']);
/** 홀로 뜻이 없어 부모에 합치는 조각 */
const PART = new Set(['IFCBUILDINGELEMENTPART', 'IFCELEMENTCOMPONENT']);
const SPATIAL = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE']);

const PREFIX: Readonly<Record<string, number>> = { KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6 };
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')).join('')}`;

/* eslint-disable @typescript-eslint/no-explicit-any -- web-ifc의 줄 객체는 형이 없다 */
export async function readIfc(bytes: Uint8Array, wasmPath?: string): Promise<RawIfc> {
  const W = await import('web-ifc');
  const api = new W.IfcAPI();
  const url = wasmPath ?? new URL('../../node_modules/web-ifc/web-ifc.wasm', import.meta.url).href;
  await api.Init(() => url, true);
  api.SetLogLevel(W.LogLevel.LOG_LEVEL_OFF);
  let m = -1;
  try {
    m = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  } catch (e) {
    throw new UnderlayError('damaged', e instanceof Error ? e.message : String(e));
  }
  if (m < 0 || !api.GetModelSchema(m)) throw new UnderlayError('damaged', 'IFC를 읽을 수 없음');

  // ── 줄 읽기 ──
  const lines = new Map<number, any>();
  const line = (id: number | undefined): any => {
    if (!id) return null;
    let l = lines.get(id);
    if (l === undefined) {
      try {
        l = api.GetLine(m, id) ?? null;
      } catch {
        l = null; // 깨진 줄은 없는 것으로
      }
      lines.set(id, l);
    }
    return l;
  };
  const ref = (v: any): any => line(v?.value);
  const refs = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []).map(ref).filter(Boolean);
  const text = (v: any): string => (typeof v?.value === 'string' ? v.value.trim() : '');
  const num = (v: any): number => Number(v?.value ?? NaN);
  const all = (type: number, sub = false): any[] => {
    const ids = api.GetLineIDsWithType(m, type, sub);
    return Array.from({ length: ids.size() }, (_, i) => line(ids.get(i))).filter(Boolean);
  };
  const cls = (id: number): string => String(api.GetNameFromTypeCode(api.GetLineType(m, id)) ?? '').toUpperCase();

  // ── 길이 단위 (줄에 적힌 치수에만. 메시는 늘 m) ──
  let mm = 1000;
  for (const u of refs(all(W.IFCUNITASSIGNMENT)[0]?.Units)) {
    if (u.UnitType?.value !== 'LENGTHUNIT') continue;
    if (u.ConversionFactor) {
      const f = ref(u.ConversionFactor);
      const base = ref(f?.UnitComponent);
      mm = num(f?.ValueComponent) * 1000 * (PREFIX[base?.Prefix?.value] ?? 1);
    } else mm = 1000 * (PREFIX[u.Prefix?.value] ?? 1);
  }
  if (!(mm > 0)) mm = 1000;
  const matrix = (p: any): number[] | null => {
    try {
      return p?.value ? Array.from(api.GetWorldTransformMatrix(m, p.value)) : null;
    } catch {
      return null;
    }
  };

  // ── 레벨과 소속 ──
  const levelOf = new Map<number, number>();
  const levels = all(W.IFCBUILDINGSTOREY).map((s, i) => {
    levelOf.set(s.expressID, i);
    const z = matrix(s.ObjectPlacement)?.[14];
    return { name: text(s.Name) || text(s.LongName), elevation: (Number.isFinite(z) ? z! : num(s.Elevation) || 0) * mm };
  });
  const parent = new Map<number, number>();
  for (const r of all(W.IFCRELAGGREGATES)) for (const o of r.RelatedObjects ?? []) parent.set(o.value, r.RelatingObject?.value);
  for (const r of all(W.IFCRELNESTS)) for (const o of r.RelatedObjects ?? []) if (!parent.has(o.value)) parent.set(o.value, r.RelatingObject?.value);
  for (const r of all(W.IFCRELCONTAINEDINSPATIALSTRUCTURE)) for (const o of r.RelatedElements ?? []) parent.set(o.value, r.RelatingStructure?.value);
  // 문·창이 어느 층에도 적혀 있지 않으면 뚫은 벽의 층으로
  const voided = new Map<number, number>();
  for (const r of all(W.IFCRELVOIDSELEMENT)) voided.set(r.RelatedOpeningElement?.value, r.RelatingBuildingElement?.value);
  for (const r of all(W.IFCRELFILLSELEMENT)) {
    const id = r.RelatedBuildingElement?.value;
    const wall = voided.get(r.RelatingOpeningElement?.value);
    if (!parent.has(id) && wall) parent.set(id, wall);
  }
  const findLevel = (id: number): number => {
    for (let k: number | undefined = id, n = 0; k && n < 30; k = parent.get(k), n++) if (levelOf.has(k)) return levelOf.get(k)!;
    return -1;
  };
  /** 조각이면 그것을 거느린 요소 */
  const ownerOf = (id: number): number => {
    let k = id;
    for (let n = 0; n < 10 && PART.has(cls(k)); n++) {
      const p = parent.get(k);
      if (!p || SPATIAL.has(cls(p))) break;
      k = p;
    }
    return k;
  };

  // ── 유형과 재료 ──
  const typeOf = new Map<number, any>();
  for (const r of all(W.IFCRELDEFINESBYTYPE)) for (const o of r.RelatedObjects ?? []) typeOf.set(o.value, ref(r.RelatingType));
  const materialOf = new Map<number, any>();
  for (const r of all(W.IFCRELASSOCIATESMATERIAL)) for (const o of r.RelatedObjects ?? []) materialOf.set(o.value, ref(r.RelatingMaterial));

  /** 스타일 → 이름, 색, 투명도 */
  const styles = new Map<number, RawMaterial | null>();
  const styleOf = (s: any): RawMaterial | null => {
    if (!s) return null;
    const had = styles.get(s.expressID);
    if (had !== undefined) return had;
    let out: RawMaterial | null = null;
    const kind = cls(s.expressID);
    if (kind === 'IFCSURFACESTYLE') {
      const r = refs(s.Styles).find((x) => x.SurfaceColour);
      const c = ref(r?.SurfaceColour);
      const see = num(r?.Transparency) * 100;
      out = { name: text(s.Name), ...(c ? { color: hex(num(c.Red), num(c.Green), num(c.Blue)) } : {}), ...(see > 0.5 ? { transparency: Math.min(100, Math.round(see)) } : {}) };
    } else if (s.Styles) for (const x of refs(s.Styles)) out ??= styleOf(x);
    styles.set(s.expressID, out);
    return out;
  };
  const itemStyle = new Map<number, RawMaterial>();
  for (const s of all(W.IFCSTYLEDITEM)) {
    const st = s.Item?.value ? styleOf(s) : null;
    if (st) itemStyle.set(s.Item.value, st);
  }
  const ownStyle = new Map<number, RawMaterial>();
  for (const d of all(W.IFCMATERIALDEFINITIONREPRESENTATION)) {
    const st = refs(d.Representations).flatMap((r) => refs(r.Items)).map(styleOf).find(Boolean);
    if (st && d.RepresentedMaterial?.value) ownStyle.set(d.RepresentedMaterial.value, st);
  }
  // 재료에 색이 이어져 있지 않은 파일(레빗의 IFC4)은 이름이 같은 스타일의 색으로
  const named = new Map<string, RawMaterial>();
  for (const s of all(W.IFCSURFACESTYLE)) {
    const st = styleOf(s);
    if (st?.name && st.color && !named.has(st.name)) named.set(st.name, st);
  }
  const rawMaterial = (x: any): RawMaterial => {
    const st = ownStyle.get(x?.expressID) ?? named.get(text(x?.Name));
    return { name: text(x?.Name), ...(st?.color ? { color: st.color } : {}), ...(st?.transparency ? { transparency: st.transparency } : {}) };
  };
  const layerSet = (x: any): any => (!x ? null : x.MaterialLayers ? x : x.ForLayerSet ? ref(x.ForLayerSet) : null);
  /** 요소 전체의 재료가 하나뿐이면 그것 */
  const single = (x: any): RawMaterial | null => {
    if (!x) return null;
    if (layerSet(x)) {
      const l = refs(layerSet(x).MaterialLayers);
      return l.length === 1 && l[0].Material ? rawMaterial(ref(l[0].Material)) : null;
    }
    const list = x.Materials ?? x.MaterialConstituents ?? x.MaterialProfiles;
    if (x.ForProfileSet) return single(ref(x.ForProfileSet));
    if (!list) return text(x.Name) ? rawMaterial(x) : null;
    const l = refs(list).map((y) => (y.Material ? ref(y.Material) : y)).filter((y) => text(y?.Name));
    return new Set(l.map((y) => text(y.Name))).size === 1 ? rawMaterial(l[0]) : null;
  };

  // ── 메시 ──
  const geometry = new Map<number, { v: Float32Array; ix: Uint32Array }>();
  const pieces = new Map<number, RawPiece[]>();
  const order: number[] = [];
  api.StreamAllMeshes(m, (fm) => {
    const c = cls(fm.expressID);
    if (SKIP.has(c)) return;
    const owner = ownerOf(fm.expressID);
    const whole = single(materialOf.get(fm.expressID) ?? materialOf.get(owner) ?? materialOf.get(typeOf.get(owner)?.expressID));
    let list = pieces.get(owner);
    if (!list) {
      pieces.set(owner, (list = []));
      order.push(owner);
    }
    for (let i = 0; i < fm.geometries.size(); i++) {
      const pg = fm.geometries.get(i);
      let g = geometry.get(pg.geometryExpressID);
      if (!g) {
        const raw = api.GetGeometry(m, pg.geometryExpressID);
        const src = api.GetVertexArray(raw.GetVertexData(), raw.GetVertexDataSize());
        const v = new Float32Array(src.length / 2);
        for (let k = 0, o = 0; k < src.length; k += 6) (v[o++] = src[k]!), (v[o++] = src[k + 1]!), (v[o++] = src[k + 2]!);
        geometry.set(pg.geometryExpressID, (g = { v, ix: api.GetIndexArray(raw.GetIndexData(), raw.GetIndexDataSize()).slice() }));
        raw.delete();
      }
      if (g.ix.length < 3) continue;
      const T = pg.flatTransformation;
      const pos = new Float64Array(g.v.length);
      for (let k = 0; k < g.v.length; k += 3) {
        const [x, y, z] = [g.v[k]!, g.v[k + 1]!, g.v[k + 2]!];
        // web-ifc는 m, Y가 위 → mm, Z가 위
        pos[k] = (T[0]! * x + T[4]! * y + T[8]! * z + T[12]!) * 1000;
        pos[k + 1] = -(T[2]! * x + T[6]! * y + T[10]! * z + T[14]!) * 1000;
        pos[k + 2] = (T[1]! * x + T[5]! * y + T[9]! * z + T[13]!) * 1000;
      }
      // 거울로 놓은 것은 면의 앞뒤가 바뀐다
      const det = T[0]! * (T[5]! * T[10]! - T[6]! * T[9]!) - T[4]! * (T[1]! * T[10]! - T[2]! * T[9]!) + T[8]! * (T[1]! * T[6]! - T[2]! * T[5]!);
      const idx = det < 0 ? g.ix.map((_, k) => g!.ix[k % 3 === 1 ? k + 1 : k % 3 === 2 ? k - 1 : k]!) : g.ix;
      const st = itemStyle.get(pg.geometryExpressID);
      const drawn = pg.hasColor !== false && pg.color ? { color: hex(pg.color.x, pg.color.y, pg.color.z), ...(pg.color.w < 0.995 ? { transparency: Math.round((1 - pg.color.w) * 100) } : {}) } : {};
      const by = st?.name ? st : whole;
      const material: RawMaterial = { ...drawn, ...(by?.color ? { color: by.color } : {}), ...(by?.transparency ? { transparency: by.transparency } : {}), name: by?.name ?? '' };
      list.push({ pos, idx, material });
    }
  });

  const products = order.flatMap((id): RawProduct[] => {
    const own = pieces.get(id)!;
    if (!own.length) return [];
    const l = line(id);
    const type = typeOf.get(id);
    const mat = materialOf.get(id) ?? materialOf.get(type?.expressID);
    const set = layerSet(mat);
    let layers: RawLayers | null = null;
    if (set) {
      const usage = mat.ForLayerSet ? mat : null;
      const axis = usage?.LayerSetDirection?.value === 'AXIS3' ? 8 : usage?.LayerSetDirection?.value === 'AXIS1' ? 0 : usage ? 4 : -1;
      const T = matrix(l?.ObjectPlacement);
      const s = usage?.DirectionSense?.value === 'NEGATIVE' ? -1 : 1;
      layers = {
        layers: refs(set.MaterialLayers).map((x) => {
          const material = rawMaterial(ref(x.Material));
          return { ...material, thickness: num(x.LayerThickness) * mm, air: x.IsVentilated?.value === true || x.IsVentilated?.value === 'T' || !material.name };
        }),
        dir: T && axis >= 0 ? [T[axis]! * s, T[axis + 1]! * s, T[axis + 2]! * s] : null,
      };
      if (layers.layers.some((x) => !(x.thickness >= 0))) layers = null;
    }
    return [{ guid: text(l?.GlobalId), cls: cls(id), name: text(l?.Name), typeName: text(type?.Name) || text(l?.ObjectType), level: findLevel(id), layers, pieces: own }];
  });
  api.CloseModel(m);
  return { levels, products };
}
