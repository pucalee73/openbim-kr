// 도면 → DWG·DXF 파일. 쓰기는 공개 라이브러리 acad-ts(MIT, C# ACadSharp을 옮긴 것). 처음 쓸 때만 내려받는다.
import type { Drawing } from './drawing';

/** 파일 판: DWG는 이 버전의 오토캐드부터 열린다 */
export const DWG_FORMATS = ['dwg2010', 'dwg2018', 'dwg2000', 'dxf2010'] as const;
export type DwgFormat = (typeof DWG_FORMATS)[number];
const VERSION = { dwg2000: 'AC1015', dwg2010: 'AC1024', dwg2018: 'AC1032', dxf2010: 'AC1024' } as const satisfies Record<DwgFormat, string>;
export const dwgExt = (f: DwgFormat): '.dwg' | '.dxf' => (f.startsWith('dxf') ? '.dxf' : '.dwg');

/** 오토캐드가 아는 선 굵기 (1/100 mm) */
const WEIGHTS = [5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
export const nearestWeight = (mm: number): number => WEIGHTS.reduce((a, b) => (Math.abs(b - mm * 100) < Math.abs(a - mm * 100) ? b : a));
/** 도면층 이름에 쓸 수 없는 글자는 뺀다 */
export const layerName = (s: string): string => s.replace(/[<>/\\":;?*|=`,\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim() || '0';

export async function writeDwg(d: Drawing, format: DwgFormat): Promise<Uint8Array> {
  const A = await import('@node-projects/acad-ts');
  const doc = new A.CadDocument();
  doc.header!.version = A.ACadVersion[VERSION[format]];
  doc.header!.insUnits = A.UnitsType.Millimeters;
  doc.header!.codePage = 'ANSI_949';
  const center = new A.LineType('CENTER');
  center.description = 'Center ____ _ ____ _';
  for (const length of [31.75, -6.35, 6.35, -6.35]) {
    const s = new A.LineTypeSegment();
    s.length = length;
    center.addSegment(s);
  }
  if (d.layers.some((l) => l.dash)) doc.lineTypes!.add(center);
  const layers = new Map(
    d.layers.map((l) => {
      const y = new A.Layer(layerName(l.name));
      y.color = new A.Color(7);
      y.lineWeight = nearestWeight(l.weight);
      if (l.dash) y.lineType = center;
      doc.layers!.add(y);
      return [l.name, y] as const;
    }),
  );
  const style = new A.TextStyle('BIMBLY');
  style.filename = 'malgun.ttf';
  doc.textStyles!.add(style);
  for (const e of d.entities) {
    const put = (x: InstanceType<typeof A.Line | typeof A.LwPolyline | typeof A.Circle | typeof A.Arc | typeof A.TextEntity | typeof A.Solid | typeof A.Hatch>) => {
      x.layer = layers.get(e.layer)!;
      doc.modelSpace!.entities.add(x);
    };
    if (e.t === 'circle') {
      const c = new A.Circle();
      c.center = new A.XYZ(e.c[0], e.c[1], 0);
      c.radius = e.r;
      put(c);
    } else if (e.t === 'text') {
      const x = new A.TextEntity(e.text);
      x.style = style;
      x.height = e.size;
      x.rotation = (e.angle * Math.PI) / 180;
      x.widthFactor = e.width ?? 1;
      x.insertPoint = new A.XYZ(e.at[0], e.at[1], 0);
      if (e.align === 'center') {
        x.horizontalAlignment = A.TextHorizontalAlignment.Center;
        x.alignmentPoint = new A.XYZ(e.at[0], e.at[1], 0);
      }
      put(x);
    } else if (e.t === 'hatch') {
      const x = new A.Hatch();
      x.isSolid = !e.lines.length;
      x.pattern = new A.HatchPattern(e.name);
      // 오토캐드에 없는 무늬라 정의를 통째로 넣는다
      x.patternType = e.lines.length ? A.HatchPatternType.Custom : A.HatchPatternType.SolidFill;
      x.pattern.lines = e.lines.map((l) => {
        const y = new A.HatchPatternLine();
        y.angle = l.angle;
        y.basePoint = new A.XY(...l.base);
        y.offset = new A.XY(...l.offset);
        y.dashLengths = [...l.dashes];
        return y;
      });
      x.paths = e.loops.map((loop) => {
        const edge = new A.HatchBoundaryPathPolyline();
        edge.isClosed = true;
        edge.vertices = loop.map(([a, b]) => new A.XYZ(a, b, 0));
        return new A.HatchBoundaryPath([edge]);
      });
      const n = parseInt(e.color.slice(1), 16);
      x.color = new A.Color(n >> 16, (n >> 8) & 255, n & 255);
      put(x);
    } else if (e.t === 'fill') {
      const [a, b, c] = e.pts;
      const s = new A.Solid();
      s.firstCorner = new A.XYZ(a![0], a![1], 0);
      s.secondCorner = new A.XYZ(b![0], b![1], 0);
      s.thirdCorner = new A.XYZ(c![0], c![1], 0);
      s.fourthCorner = new A.XYZ(c![0], c![1], 0);
      put(s);
    } else if (e.pts.length === 2 && !e.pts[0]![2]) {
      const l = new A.Line();
      l.startPoint = new A.XYZ(e.pts[0]![0], e.pts[0]![1], 0);
      l.endPoint = new A.XYZ(e.pts[1]![0], e.pts[1]![1], 0);
      put(l);
    } else {
      const p = new A.LwPolyline(
        e.pts.map(([x, y, b]) => {
          const v = new A.LwPolylineVertex(new A.XY(x, y));
          v.bulge = b;
          return v;
        }),
      );
      p.isClosed = e.closed;
      put(p);
    }
  }
  doc.header!.lineTypeScale = d.lineScale ?? 1;
  // 열면 도면 전체가 보이게
  const xy = d.entities.flatMap((e): readonly (readonly [number, number])[] => (e.t === 'poly' ? e.pts.map((p) => [p[0], p[1]] as const) : e.t === 'circle' ? [e.c] : e.t === 'fill' ? e.pts : e.t === 'hatch' ? e.loops.flat() : [e.at]));
  if (xy.length) {
    const range = (k: 0 | 1) => xy.reduce(([a, b], p) => [Math.min(a, p[k]), Math.max(b, p[k])] as const, [Infinity, -Infinity] as readonly [number, number]);
    const [[x0, x1], [y0, y1]] = [range(0), range(1)];
    doc.header!.modelSpaceExtMin = new A.XYZ(x0, y0, 0);
    doc.header!.modelSpaceExtMax = new A.XYZ(x1, y1, 0);
    const vp = doc.vPorts?.tryGetValue(A.VPort.defaultName);
    if (vp) {
      vp.center = new A.XY((x0 + x1) / 2, (y0 + y1) / 2);
      vp.viewHeight = Math.max(y1 - y0, (x1 - x0) / 1.6, 1) * 1.15;
      vp.aspectRatio = 1.6;
    }
  }
  if (dwgExt(format) === '.dwg') return A.DwgWriter.writeToBuffer(doc);
  const text: string[] = [];
  A.DxfWriter.writeToStream({ write: (x: string) => void text.push(x) }, doc);
  return new TextEncoder().encode(text.join(''));
}
