// PDF 읽기: pdf.js(Apache-2.0)로 쪽의 벡터 선을 꺼낸다. 1 단위 = 1 pt(종이에서). 스캔한 쪽은 그림으로.
import * as THREE from 'three';
import type { Vec3 } from '../geometry/workPlane';
import { classifyCurve } from '../geometry/modelEdges';
import { addFill } from './cad';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

const PT = 25.4 / 72;
type M6 = readonly [number, number, number, number, number, number];
const mul = (a: M6, b: M6): M6 => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

interface State {
  readonly m: M6;
  readonly stroke: number;
  readonly fill: number;
  /** 자르기 경로들의 범위 [x0, y0, x1, y1] */
  readonly clip: Box;
}
type Box = readonly [number, number, number, number];
const hex = (v: unknown, old: number) => (typeof v === 'string' && /^#[0-9a-f]{6}/i.test(v) ? parseInt(v.slice(1, 7), 16) : old);

export async function parsePdf(bytes: Uint8Array, pageNo = 1): Promise<UnderlayGeometry> {
  // 이미 Worker 안이므로 pdf.js의 Worker 코드를 같은 스레드에서 돌린다
  const [pdf, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string)]);
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  let doc: import('pdfjs-dist').PDFDocumentProxy;
  let task: import('pdfjs-dist').PDFDocumentLoadingTask;
  try {
    task = pdf.getDocument({ data: bytes.slice(), verbosity: 0, disableFontFace: true, BinaryDataFactory: Data, cMapUrl: 'cmaps/', useWorkerFetch: false, wasmUrl: 'wasm/', CanvasFactory: Canvases } as object);
    doc = await task.promise;
  } catch (e) {
    throw new UnderlayError((e as Error)?.name === 'PasswordException' ? 'unsupported' : 'damaged', e instanceof Error ? e.message : String(e));
  }
  const page = await doc.getPage(Math.min(pageNo, doc.numPages));
  const b = new GeometryBuilder();
  const { OPS } = pdf;
  // 쪽의 회전까지 반영하고 왼쪽 아래를 원점으로 (Y는 위로)
  const vp = page.getViewport({ scale: 1 });
  const root = mul([1, 0, 0, -1, 0, vp.height], vp.transform as unknown as M6);
  const oc = await doc.getOptionalContentConfig();
  const base = b.layer('PDF', 0x000000);
  let layer = base;
  const marks: number[] = [];
  let st: State = { m: root, stroke: 0, fill: 0, clip: [-Infinity, -Infinity, Infinity, Infinity] };
  let clipNext = false;
  const stack: State[] = [];
  const ops = await page.getOperatorList();
  const lost: Record<string, number> = {};

  const path = (op: number, data: ArrayLike<number> | null) => {
    if (!data) return;
    const doStroke = op === OPS.stroke || op === OPS.closeStroke || op === OPS.fillStroke || op === OPS.eoFillStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    const doFill = op !== OPS.stroke && op !== OPS.closeStroke && op !== OPS.endPath;
    const clipping = clipNext;
    clipNext = false;
    if (!doStroke && !doFill && !clipping) return;
    const { m } = st;
    const at = (x: number, y: number): Vec3 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], 0];
    const color = doStroke ? st.stroke : st.fill;
    const loops: THREE.Vector2[][] = [];
    // 선 = 이어진 점들, 곡선은 따로 원호인지 본다
    let run: Vec3[] = [];
    let ring: THREE.Vector2[] = [];
    let start: Vec3 = [0, 0, 0];
    let cur: Vec3 = [0, 0, 0];
    const curves: { pts: Vec3[]; arc: Vec3[] | null }[] = [];
    const lines: Vec3[][] = [];
    const cut = () => {
      if (run.length > 1) lines.push(run);
      run = [cur];
    };
    let [nl, nc] = [0, 0];
    const flush = () => {
      if (!doStroke && ring.length > 2 && (cur[0] !== start[0] || cur[1] !== start[1])) run.push(start); // 칠은 늘 닫힌다
      cut();
      if (ring.length > 2) loops.push(ring);
      // 칠하기만 한 작은 조각(글자 윤곽 따위)은 따올 선으로 두지 않는다
      if (!doStroke && spread(ring) < 8) (lines.length = nl), (curves.length = nc);
      [nl, nc] = [lines.length, curves.length];
      ring = [];
    };
    for (let i = 0; i < data.length; ) {
      const k = data[i++];
      if (k === 0) {
        flush();
        start = cur = at(data[i]!, data[i + 1]!);
        i += 2;
        run = [cur];
        ring.push(new THREE.Vector2(cur[0], cur[1]));
      } else if (k === 1) {
        cur = at(data[i]!, data[i + 1]!);
        i += 2;
        run.push(cur);
        ring.push(new THREE.Vector2(cur[0], cur[1]));
      } else if (k === 2 || k === 3) {
        const p0 = cur;
        const c = k === 2 ? [at(data[i]!, data[i + 1]!), at(data[i + 2]!, data[i + 3]!), at(data[i + 4]!, data[i + 5]!)] : [at(data[i]!, data[i + 1]!), at(data[i + 2]!, data[i + 3]!)];
        i += k === 2 ? 6 : 4;
        const end = c.at(-1)!;
        cut();
        const f = (t: number): Vec3 => {
          const s = 1 - t;
          const w = k === 2 ? [s ** 3, 3 * s * s * t, 3 * s * t * t, t ** 3] : [s * s, 2 * s * t, t * t];
          const P = [p0, ...c];
          return [P.reduce((a, p, j) => a + p[0] * w[j]!, 0), P.reduce((a, p, j) => a + p[1] * w[j]!, 0), 0];
        };
        const pts = Array.from({ length: 13 }, (_, j) => f(j / 12));
        // 베지어로 그린 원호는 반지름의 0.03%쯤 어긋난다: 현 길이를 10으로 맞춰 견준다
        const L = Math.hypot(end[0] - p0[0], end[1] - p0[1]);
        const arc = L > 1e-6 ? classifyCurve([0, 3, 6, 9, 12].map((j): Vec3 => [((pts[j]![0] - p0[0]) * 10) / L, ((pts[j]![1] - p0[1]) * 10) / L, 0])) : null;
        curves.push({ pts, arc: arc && (arc.length === 3 ? [p0, pts[6]!, end] : [p0, end]) });
        for (const p of pts.slice(1)) ring.push(new THREE.Vector2(p[0], p[1]));
        cur = end;
        run = [cur];
      } else if (k === 4) {
        if (cur[0] !== start[0] || cur[1] !== start[1]) run.push(start);
        cur = start;
      } else break;
    }
    flush();
    const seen = [...lines.flat(), ...curves.flatMap((c) => c.pts), ...loops.flat().map((p): Vec3 => [p.x, p.y, 0])];
    const lo = [0, 1].map((k) => seen.reduce((m, p) => Math.min(m, p[k]!), Infinity));
    const hi = [0, 1].map((k) => seen.reduce((m, p) => Math.max(m, p[k]!), -Infinity));
    const c = st.clip;
    if (clipping) st = { ...st, clip: [Math.max(c[0], lo[0]!), Math.max(c[1], lo[1]!), Math.min(c[2], hi[0]!), Math.min(c[3], hi[1]!)] };
    if (!doStroke && !doFill) return;
    // 뷰포트 밖으로 잘려 안 보이는 것은 뺀다 (걸친 것은 그대로 둔다)
    if (hi[0]! < c[0] || lo[0]! > c[2] || hi[1]! < c[1] || lo[1]! > c[3]) return;
    if (doFill && st.fill !== 0xffffff) addFill(b, loops, (x, y) => [x, y, 0], layer, st.fill);
    if (!doStroke && st.fill === 0xffffff) return;
    for (const l of lines) b.path(l, false, 0.02, layer, color);
    if (curves.length) {
      // 곡선이 모두 원호로 이어져 한 바퀴면(원) 한 묶음, 자유 곡선도 한 묶음
      const ringOf = curves.length > 1 && !lines.length;
      const g = ringOf || curves.some((c) => !c.arc) ? b.newGroup() : -1;
      for (const c of curves) {
        if (c.arc?.length === 3) b.arc(c.arc[0]!, c.arc[1]!, c.arc[2]!, layer, color, ringOf ? g : -1);
        else if (c.arc) b.line(c.arc[0]!, c.arc[1]!, layer, color, ringOf ? g : -1);
        else for (let j = 1; j < c.pts.length; j++) b.line(c.pts[j - 1]!, c.pts[j]!, layer, color, g);
      }
    }
  };

  let images = 0;
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i] as any[];
    switch (fn) {
      case OPS.save:
        return void stack.push(st);
      case OPS.restore:
        return void (st = stack.pop() ?? st);
      case OPS.transform:
        return void (st = { ...st, m: mul(st.m, a as unknown as M6) });
      case OPS.paintFormXObjectBegin:
        stack.push(st);
        if (a[0]) st = { ...st, m: mul(st.m, a[0]) };
        return;
      case OPS.paintFormXObjectEnd:
        return void (st = stack.pop() ?? st);
      case OPS.setStrokeRGBColor:
        return void (st = { ...st, stroke: hex(a[0], st.stroke) });
      case OPS.setFillRGBColor:
        return void (st = { ...st, fill: hex(a[0], st.fill) });
      case OPS.setFillColorN: // 무늬 채움은 그리지 않는다
        return void (st = { ...st, fill: 0xffffff });
      case OPS.clip:
      case OPS.eoClip:
        return void (clipNext = true);
      case OPS.beginMarkedContent:
        return void marks.push(layer);
      case OPS.beginMarkedContentProps: {
        marks.push(layer);
        const id = a[0] === 'OC' ? a[1]?.id : null;
        const grp = id ? oc.getGroup(id) : null;
        if (grp) layer = b.layer(String(grp.name), 0, !oc.isVisible({ type: 'OCG', id }));
        return;
      }
      case OPS.endMarkedContent:
        return void (layer = marks.pop() ?? base);
      case OPS.constructPath:
        return path(a[0], (a[1] as (ArrayLike<number> | null)[])[0] ?? null);
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
        images++;
        return;
    }
  });
  const text = await page.getTextContent();
  const tl = b.layer('글자', 0x000000);
  for (const it of text.items) {
    if (!('str' in it) || !it.str.trim()) continue;
    const m = mul(root, it.transform as unknown as M6);
    const [ul, vl] = [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])];
    if (!(ul > 0) || !(vl > 0)) continue;
    // 글꼴 크기의 0.72가 대문자 높이
    b.texts.push({ layer: tl, color: 0, p: [m[4], m[5], 0], u: [m[0] / ul, m[1] / ul, 0], v: [m[2] / vl, m[3] / vl, 0], h: vl * 0.72, w: 1, lines: [it.str], ax: 0, ay: 0, ...(it.width > 0 ? { len: it.width } : {}) });
  }
  let image: UnderlayGeometry['image'];
  const g = b.build(PT);
  // 선은 거의 없고 그림만 있는 쪽 = 스캔본 → 그림으로
  if (images && g.arc.length < 20) image = await picture(page);
  else if (images) lost['그림'] = images;
  const pages = doc.numPages;
  await task.destroy();
  return { ...g, skipped: { ...g.skipped, ...lost }, pages, ...(image ? { image, texts: [] } : {}) };
}

/** 범위의 대각선 길이 */
function spread(p: readonly THREE.Vector2[]): number {
  const b = new THREE.Box2().setFromPoints(p as THREE.Vector2[]);
  return p.length ? b.min.distanceTo(b.max) : 0;
}

/** 쪽 전체를 그림으로 (150 dpi, 가장 긴 변 6000 px까지) */
async function picture(page: import('pdfjs-dist').PDFPageProxy): Promise<UnderlayGeometry['image']> {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  const one = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(150 / 72, 6000 / Math.max(one.width, one.height)) });
  const c = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas: null, canvasContext: c.getContext('2d') as unknown as CanvasRenderingContext2D, viewport } as never).promise;
  return { bitmap: c.transferToImageBitmap(), w: one.width, h: one.height };
}

/** Worker에는 document가 없어 화면 밖 캔버스로 */
class Canvases {
  create(w: number, h: number) {
    const canvas = new OffscreenCanvas(w, h);
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(c: { canvas: OffscreenCanvas }, w: number, h: number) {
    c.canvas.width = w;
    c.canvas.height = h;
  }
  destroy(c: { canvas: OffscreenCanvas | null; context: unknown }) {
    c.canvas = c.context = null;
  }
}

/** 글꼴을 넣지 않은 PDF의 글자 표(한글 것만)와, 스캔 그림(JPEG2000·JBIG2)을 푸는 코드 */
const ASSETS = import.meta.glob(['../../node_modules/pdfjs-dist/cmaps/KSC*.bcmap', '../../node_modules/pdfjs-dist/cmaps/UniKS*.bcmap', '../../node_modules/pdfjs-dist/cmaps/Adobe-Korea1-*.bcmap', '../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm'], { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>;
class Data {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const load = Object.entries(ASSETS).find(([k]) => k.endsWith(`/${filename}`))?.[1];
    if (!load) throw new Error(`없는 자료: ${filename}`);
    return new Uint8Array(await (await fetch(await load())).arrayBuffer());
  }
}
