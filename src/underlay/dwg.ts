// DWG(와 이진 DXF) 읽기 → CadDoc. LibreDWG(GPL-3.0)를 WebAssembly로 빌드한 @mlightcad/libredwg-web을 쓴다.
import type { DwgDatabase, DwgEntity, LibreDwgEx } from '@mlightcad/libredwg-web';
import type { Vec3 } from '../geometry/workPlane';
import { aciColor, plainText, type CadColor, type CadDoc, type CadEnt } from './cad';
import { arcPts, mlineEnt } from './dxf';
import { UnderlayError } from './types';

type XYZ = { x: number; y: number; z?: number };
const v3 = (p: XYZ | undefined): Vec3 => [p?.x ?? 0, p?.y ?? 0, p?.z ?? 0];

let lib: Promise<LibreDwgEx> | null = null;
/** wasm 파일(약 8 MB, 압축해 받음)은 DWG를 처음 열 때만 내려받는다 */
function load(wasmPath?: string): Promise<LibreDwgEx> {
  lib ??= import('@mlightcad/libredwg-web').then(async (m) => {
    const url = wasmPath ?? new URL('../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', import.meta.url).href;
    return m.LibreDwg.createByWasmInstance(await m.createModule({ locateFile: () => url }));
  });
  lib.catch(() => (lib = null));
  return lib;
}

export async function parseDwg(bytes: Uint8Array, dxf = false, wasmPath?: string): Promise<CadDoc> {
  if (!dxf && new TextDecoder('latin1').decode(bytes.subarray(0, 4)) !== 'AC10') throw new UnderlayError('damaged', 'DWG가 아님');
  const l = await load(wasmPath);
  const data = l.dwg_read_data(bytes.slice().buffer, dxf ? 1 : 0);
  if (!data) throw new UnderlayError('damaged', 'DWG를 읽을 수 없음');
  let db: DwgDatabase;
  try {
    db = l.convert(data);
  } finally {
    l.dwg_free(data);
  }
  if (!db.tables.LAYER.entries.length) throw new UnderlayError('damaged', 'DWG를 읽을 수 없음'); // 도면에는 도면층 0이 늘 있다
  return fromDatabase(db);
}

function fromDatabase(db: DwgDatabase): CadDoc {
  const ofLayer = (c: { colorIndex?: number; color?: number }) => (c.colorIndex !== undefined && c.colorIndex > 0 && c.colorIndex < 256 ? aciColor(c.colorIndex) : (c.color ?? 0xffffff));
  const layers = new Map(db.tables.LAYER.entries.map((y) => [y.name, { color: ofLayer(y), off: !!(y.off || y.frozen) }] as const));
  const byHandle = new Map(db.tables.BLOCK_RECORD.entries.map((b) => [b.handle, b.name] as const));
  const conv = (list: readonly DwgEntity[]) => list.flatMap((e) => {
    // 블록의 속성 글자는 삽입 객체 안에 들어 있다
    const attribs = e.type === 'INSERT' ? ((e as { attribs?: DwgEntity[] }).attribs ?? []) : [];
    return e.type === 'ATTRIB' ? [] : [e, ...attribs].flatMap((x) => entity(x as DwgEntity & Record<string, any>, byHandle) ?? []);
  });
  const blocks = new Map(db.tables.BLOCK_RECORD.entries.map((b) => [b.name, { base: v3(b.basePoint), ents: conv(b.entities ?? []) }] as const));
  // 모형 공간 블록이 곧 도면
  const model = [...blocks].find(([k]) => k.toUpperCase() === '*MODEL_SPACE')?.[1].ents;
  const ents = model?.length ? model : conv(db.entities.filter((e) => !e.isInPaperSpace));
  return { layers, blocks, ents, units: Number((db.header as { INSUNITS?: number }).INSUNITS ?? 0) };
}

function entity(e: DwgEntity & Record<string, any>, byHandle: ReadonlyMap<string, string>): CadEnt | null {
  if (e.isVisible === false || e.isInPaperSpace) return null;
  const color: CadColor = e.color !== undefined ? e.color : e.colorIndex === 0 ? 'block' : e.colorIndex === undefined || e.colorIndex >= 256 ? 'layer' : aciColor(e.colorIndex);
  const flat = { layer: e.layer || '0', color };
  const n = e.extrusionDirection ? v3(e.extrusionDirection) : undefined;
  const base = { ...flat, ...(n && Math.hypot(...n) > 0 ? { n } : {}) };
  switch (e.type) {
    case 'LINE':
      return { ...flat, t: 'poly', pts: [[...v3(e.startPoint), 0], [...v3(e.endPoint), 0]], closed: false };
    case 'LWPOLYLINE':
      // DWG에는 닫힘이 512로 적힌다 (DXF의 1)
      return { ...base, t: 'poly', pts: e.vertices.map((p: XYZ & { bulge?: number }) => [p.x, p.y, e.elevation ?? 0, p.bulge ?? 0]), closed: !!(e.flag & 513) };
    case 'POLYLINE2D':
      if (e.flag & 80) return { ...flat, t: 'skip', kind: e.flag & 64 ? 'POLYFACE' : 'POLYMESH' };
      return { ...base, t: 'poly', pts: e.vertices.filter((p: { flag: number }) => !(p.flag & 16)).map((p: XYZ & { bulge?: number }) => [p.x, p.y, e.elevation ?? 0, p.bulge ?? 0]), closed: !!(e.flag & 1) };
    case 'POLYLINE3D':
      return { ...flat, t: 'poly', pts: e.vertices.filter((p: { flag: number }) => !(p.flag & 16)).map((p: XYZ) => [...v3(p), 0]), closed: !!(e.flag & 1) };
    case 'ARC':
      return { ...base, t: 'arc', c: v3(e.center), r: e.radius, a0: e.startAngle, a1: e.endAngle };
    case 'CIRCLE':
      return { ...base, t: 'arc', c: v3(e.center), r: e.radius, a0: 0, a1: Math.PI * 2 };
    case 'ELLIPSE':
      return { ...base, t: 'ellipse', c: v3(e.center), major: v3(e.majorAxisEndPoint), ratio: e.axisRatio, a0: e.startAngle, a1: e.endAngle };
    case 'SPLINE':
      return { ...flat, t: 'spline', degree: e.degree, knots: e.knots ?? [], ctrl: (e.controlPoints ?? []).map(v3), weights: e.weights ?? [], fit: (e.fitPoints ?? []).map(v3), tan: [e.startTangent ? v3(e.startTangent) : null, e.endTangent ? v3(e.endTangent) : null] };
    case 'INSERT':
      return { ...base, t: 'insert', name: e.name, at: v3(e.insertionPoint), s: [e.xScale ?? 1, e.yScale ?? 1, e.zScale ?? 1], rot: e.rotation ?? 0, cols: e.columnCount ?? 1, rows: e.rowCount ?? 1, dx: e.columnSpacing ?? 0, dy: e.rowSpacing ?? 0 };
    case 'DIMENSION':
      return { ...flat, t: 'block', name: e.name ?? '' };
    case 'ACAD_TABLE':
      return { ...flat, t: 'block', name: byHandle.get(e.blockRecordHandle) ?? '', at: v3(e.startPoint) };
    case 'TEXT':
    case 'ATTRIB': {
      const x = e.type === 'TEXT' ? e : e.text;
      if (!x || (e.type === 'ATTRIB' && e.flags & 1)) return null;
      const [ha, va] = [x.halign ?? 0, x.valign ?? 0];
      const p = (ha || va) && ha !== 3 && ha !== 5 ? x.endPoint : x.startPoint;
      const m = x.extrusionDirection ? v3(x.extrusionDirection) : undefined;
      return { ...flat, ...(m && Math.hypot(...m) > 0 ? { n: m } : {}), t: 'text', p: [p.x, p.y, x.elevation ?? 0], h: x.textHeight, rot: x.rotation ?? 0, w: x.xScale || 1, lines: plainText(x.text ?? '', false), ax: ha === 1 || ha === 4 ? 0.5 : ha === 2 ? 1 : 0, ay: ha === 4 ? 0.5 : va === 3 ? 1 : va === 2 ? 0.5 : 0 };
    }
    case 'MTEXT': {
      const d = v3(e.direction);
      const at = (e.attachmentPoint || 1) - 1;
      return { ...flat, t: 'text', p: v3(e.insertionPoint), h: e.textHeight, rot: Math.hypot(d[0], d[1]) > 1e-9 ? Math.atan2(d[1], d[0]) : (e.rotation ?? 0), w: 1, lines: plainText(e.text ?? '', true), ax: (at % 3) / 2, ay: 1 - Math.floor(at / 3) / 2 };
    }
    case 'LEADER':
      return { ...flat, t: 'poly', pts: e.vertices.map((p: XYZ) => [...v3(p), 0]), closed: false };
    case '3DFACE': {
      const p = [e.corner1, e.corner2, e.corner3, e.corner4 ?? e.corner3].map(v3);
      return { ...flat, t: 'face', pts: p[3]!.every((v, i) => v === p[2]![i]) ? p.slice(0, 3) : p, fill: true };
    }
    case 'SOLID':
    case 'TRACE':
      return { ...base, t: 'face', pts: [e.corner1, e.corner2, e.corner4 ?? e.corner3, e.corner3].map(v3), fill: true };
    case 'MLINE':
      return mlineEnt(flat, e.vertices.map((v: any) => ({ p: v3(v.vertex), m: v3(v.miterDirection), off: v.lines.map((s: { segmentParams?: number[] }) => s.segmentParams?.[0]).filter((x: unknown) => typeof x === 'number') })), !!(e.flags & 2));
    case 'HATCH': {
      if (e.solidFill !== 1) return null;
      const loops = (e.boundaryPaths as any[]).map((b) =>
        b.vertices
          ? b.vertices.map((p: XYZ & { bulge?: number }) => [p.x, p.y, 0, p.bulge ?? 0] as const)
          : (b.edges as any[]).flatMap((g) =>
              g.type === 1
                ? [[g.start.x, g.start.y, 0, 0] as const, [g.end.x, g.end.y, 0, 0] as const]
                : g.type === 2
                  ? arcPts(g.center.x, g.center.y, g.radius, g.radius, 0, g.startAngle, g.endAngle, g.isCCW !== false)
                  : g.type === 3
                    ? arcPts(g.center.x, g.center.y, Math.hypot(g.end.x, g.end.y), Math.hypot(g.end.x, g.end.y) * g.lengthOfMinorAxis, Math.atan2(g.end.y, g.end.x), g.startAngle, g.endAngle, g.isCCW !== false)
                    : [],
            ),
      );
      return { ...base, t: 'fill', loops };
    }
    case 'ATTDEF':
    case 'VIEWPORT':
    case 'POINT':
    case 'WIPEOUT':
      return null;
    default:
      return { ...flat, t: 'skip', kind: e.type };
  }
}
