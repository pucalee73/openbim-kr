// DXF·DWG의 공통 중간 형식과, 그것을 선·호·글자로 펼치기 (블록 삽입, 객체 좌표계, 도면층·색 물려받기).
import * as THREE from 'three';
import type { Vec3 } from '../geometry/workPlane';
import { GeometryBuilder, UnderlayError, type UnderlayGeometry } from './types';

/** 색: 숫자 = 0xRRGGBB, 'layer' = 도면층 색, 'block' = 삽입한 블록의 색 */
export type CadColor = number | 'layer' | 'block';
interface EntBase {
  readonly layer: string;
  readonly color: CadColor;
  /** 객체 좌표계의 Z축 (없으면 그대로) */
  readonly n?: Vec3;
}
export type CadEnt = EntBase &
  (
    | { readonly t: 'poly'; readonly pts: readonly (readonly [number, number, number, number])[]; readonly closed: boolean }
    /** 여러 줄(MLINE) */
    | { readonly t: 'multi'; readonly lines: readonly (readonly (readonly [number, number, number, number])[])[]; readonly closed: boolean }
    | { readonly t: 'arc'; readonly c: Vec3; readonly r: number; readonly a0: number; readonly a1: number }
    | { readonly t: 'ellipse'; readonly c: Vec3; readonly major: Vec3; readonly ratio: number; readonly a0: number; readonly a1: number }
    | { readonly t: 'spline'; readonly degree: number; readonly knots: readonly number[]; readonly ctrl: readonly Vec3[]; readonly weights: readonly number[]; readonly fit: readonly Vec3[]; readonly tan?: readonly [Vec3 | null, Vec3 | null] }
    | { readonly t: 'insert'; readonly name: string; readonly at: Vec3; readonly s: Vec3; readonly rot: number; readonly cols: number; readonly rows: number; readonly dx: number; readonly dy: number }
    /** 치수·표: 그림이 담긴 블록을 제자리에 */
    | { readonly t: 'block'; readonly name: string; readonly at?: Vec3 }
    | { readonly t: 'text'; readonly p: Vec3; readonly h: number; readonly rot: number; readonly w: number; readonly lines: readonly string[]; readonly ax: number; readonly ay: number }
    | { readonly t: 'face'; readonly pts: readonly Vec3[]; readonly fill: boolean }
    /** 칠한 해치: 닫힌 경계들 */
    | { readonly t: 'fill'; readonly loops: readonly (readonly (readonly [number, number, number, number])[])[] }
    | { readonly t: 'skip'; readonly kind: string }
  );

export interface CadDoc {
  readonly layers: ReadonlyMap<string, { readonly color: number; readonly off: boolean }>;
  readonly blocks: ReadonlyMap<string, { readonly base: Vec3; readonly ents: readonly CadEnt[] }>;
  readonly ents: readonly CadEnt[];
  /** $INSUNITS */
  readonly units: number;
}

/** $INSUNITS → 1 단위가 몇 mm */
const UNIT_MM: Readonly<Record<number, number>> = { 1: 25.4, 2: 304.8, 3: 1_609_344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 2.54e-5, 9: 0.0254, 10: 914.4, 14: 100, 15: 1e4, 16: 1e5 };

/** AutoCAD 색 번호(1~255) → 0xRRGGBB */
export function aciColor(i: number): number {
  const basic = [0x000000, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0];
  if (i < 10) return basic[Math.max(0, i)]!;
  if (i >= 250) return [51, 91, 132, 173, 214, 255][Math.min(5, i - 250)]! * 0x010101;
  const hue = (Math.floor(i / 10) - 1) * 15;
  const top = [255, 165, 127, 76, 38][Math.floor((i % 10) / 2)]!;
  const low = i % 2 ? top / 2 : 0;
  const k = (o: number) => {
    const x = (((hue + o) % 360) + 360) % 360;
    const s = x < 60 ? x / 60 : x < 180 ? 1 : x < 240 ? (240 - x) / 60 : 0;
    return Math.floor(low + (top - low) * s);
  };
  return (k(120) << 16) | (k(0) << 8) | k(-120);
}

/** AutoCAD의 "임의 축" 규칙: 객체 좌표계 → 세계 좌표 */
function ocs(n: Vec3 | undefined): THREE.Matrix4 | null {
  if (!n || !(Math.hypot(...n) > 1e-9) || (n[0] === 0 && n[1] === 0 && n[2] > 0)) return null;
  const w = new THREE.Vector3(...n).normalize();
  if (w.z > 1 - 1e-12) return null;
  const u = Math.abs(w.x) < 1 / 64 && Math.abs(w.y) < 1 / 64 ? new THREE.Vector3(0, 1, 0).cross(w) : new THREE.Vector3(0, 0, 1).cross(w);
  u.normalize();
  return new THREE.Matrix4().makeBasis(u, w.clone().cross(u), w);
}

const TAU = Math.PI * 2;
const MAX_DEPTH = 24;
/** 블록을 펼친 모서리가 이보다 많으면 그만둔다 (브라우저가 멈추지 않게) */
const MAX_EDGES = 3_000_000;

interface Ctx {
  readonly m: THREE.Matrix4;
  /** 블록 안의 도면층 "0"·BYBLOCK이 물려받는 값 */
  readonly layer: string | null;
  readonly color: number | null;
  readonly depth: number;
}

export function flattenCad(doc: CadDoc): UnderlayGeometry {
  const b = new GeometryBuilder();
  const layerOf = (name: string) => {
    const l = doc.layers.get(name);
    return b.layer(name, l?.color ?? 0xffffff, l?.off ?? false);
  };
  for (const [name] of doc.layers) layerOf(name);
  let count = 0;

  const draw = (e: CadEnt, ctx: Ctx): void => {
    if (e.t === 'skip') return b.skip(e.kind);
    if (++count > MAX_EDGES) throw new UnderlayError('unsupported', '도면이 너무 큼');
    const lname = e.layer === '0' && ctx.layer !== null ? ctx.layer : e.layer;
    const li = layerOf(lname);
    const color = e.color === 'layer' ? b.layers[li]!.color : e.color === 'block' ? (ctx.color ?? 0xffffff) : e.color;
    const o = ocs(e.n);
    const m = o ? ctx.m.clone().multiply(o) : ctx.m;
    const at = (x: number, y: number, z = 0): Vec3 => {
      const p = new THREE.Vector3(x, y, z).applyMatrix4(m);
      return [p.x, p.y, p.z];
    };
    /** 원호가 원호로 남는 변환인가 (가로·세로 같은 배율) */
    const el = m.elements;
    const [cx, cy] = [Math.hypot(el[0]!, el[1]!, el[2]!), Math.hypot(el[4]!, el[5]!, el[6]!)];
    const round = Math.abs(cx - cy) < 1e-6 * cx && Math.abs(el[0]! * el[4]! + el[1]! * el[5]! + el[2]! * el[6]!) < 1e-6 * cx * cy;
    const smooth = (f: (k: number) => Vec3, n: number, closed: boolean) => {
      const g = b.newGroup();
      const first = f(0);
      let p = first;
      for (let i = 1; i <= n; i++) {
        const q = closed && i === n ? first : f(i / n);
        b.line(p, q, li, color, g);
        p = q;
      }
    };
    const arc = (c: Vec3, r: number, a0: number, sweep: number) => {
      const p = (a: number): Vec3 => at(c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]);
      if (!(r > 0) || Math.abs(sweep) < 1e-9) return;
      const full = Math.abs(sweep) > TAU - 1e-6;
      if (!round) return smooth((k) => p(a0 + sweep * k), Math.max(6, Math.ceil(Math.abs(sweep) / (Math.PI / 24))), full);
      if (!full && Math.abs(sweep) < Math.PI * 1.5) return b.arc(p(a0), p(a0 + sweep / 2), p(a0 + sweep), li, color);
      const g = b.newGroup();
      const mid = p(a0 + sweep / 2);
      const s = p(a0);
      b.arc(s, p(a0 + sweep / 4), mid, li, color, g);
      b.arc(mid, p(a0 + (sweep * 3) / 4), full ? s : p(a0 + sweep), li, color, g);
    };

    switch (e.t) {
      case 'poly': {
        const n = e.pts.length;
        for (let i = 0; i < (e.closed ? n : n - 1); i++) {
          const [p, q] = [e.pts[i]!, e.pts[(i + 1) % n]!];
          const bu = p[3];
          if (Math.abs(bu) < 1e-9) b.line(at(p[0], p[1], p[2]), at(q[0], q[1], q[2]), li, color);
          else {
            const a = bulgeArc(p, q, bu);
            if (a) arc([a.x, a.y, p[2]], a.r, a.a0, a.sweep);
          }
        }
        return;
      }
      case 'multi':
        for (const pts of e.lines) draw({ t: 'poly', layer: e.layer, color: e.color, pts, closed: e.closed }, ctx);
        return;
      case 'arc': {
        let s = e.a1 - e.a0;
        while (s <= 1e-9) s += TAU;
        return arc(e.c, e.r, e.a0, Math.min(s, TAU));
      }
      case 'ellipse': {
        // 중심·장축은 세계 좌표라 n으로는 단축의 방향만 정한다
        const w = new THREE.Vector3(...(e.n && Math.hypot(...e.n) > 1e-9 ? e.n : ([0, 0, 1] as const))).normalize();
        const maj = new THREE.Vector3(...e.major);
        const min = w.cross(maj).multiplyScalar(e.ratio);
        let s = e.a1 - e.a0;
        while (s <= 1e-9) s += TAU;
        const f = (k: number): Vec3 => {
          const a = e.a0 + s * k;
          const p = new THREE.Vector3(...e.c).addScaledVector(maj, Math.cos(a)).addScaledVector(min, Math.sin(a)).applyMatrix4(ctx.m);
          return [p.x, p.y, p.z];
        };
        return smooth(f, Math.max(8, Math.ceil(s / (Math.PI / 32))), s > TAU - 1e-6);
      }
      case 'spline': {
        const pts = splinePoints(e.degree, e.knots, e.ctrl, e.weights, e.fit, e.tan);
        const g = b.newGroup();
        for (let i = 1; i < pts.length; i++) b.line(at(...pts[i - 1]!), at(...pts[i]!), li, color, g);
        return;
      }
      case 'insert':
      case 'block': {
        const blk = doc.blocks.get(e.name);
        if (!blk) return b.skip(e.t === 'insert' ? 'INSERT' : 'DIMENSION');
        if (ctx.depth >= MAX_DEPTH) return;
        const base = new THREE.Matrix4().makeTranslation(-blk.base[0], -blk.base[1], -blk.base[2]);
        const each = (local: THREE.Matrix4) => {
          const next: Ctx = { m: m.clone().multiply(local).multiply(base), layer: lname, color, depth: ctx.depth + 1 };
          for (const x of blk.ents) draw(x, next);
        };
        if (e.t === 'block') return each(new THREE.Matrix4().makeTranslation(...(e.at ?? ([0, 0, 0] as const))));
        const rot = new THREE.Matrix4().makeRotationZ(e.rot);
        const place = new THREE.Matrix4().makeTranslation(...e.at).multiply(rot);
        for (let r = 0; r < Math.max(1, e.rows); r++)
          for (let c = 0; c < Math.max(1, e.cols); c++)
            each(place.clone().multiply(new THREE.Matrix4().makeTranslation(c * e.dx, r * e.dy, 0)).multiply(new THREE.Matrix4().makeScale(e.s[0] || 1, e.s[1] || 1, e.s[2] || 1)));
        return;
      }
      case 'text': {
        if (!e.lines.some((l) => l.trim())) return;
        const o0 = new THREE.Vector3(...at(...e.p));
        const dir = (x: number, y: number) => new THREE.Vector3(...at(e.p[0] + x, e.p[1] + y, e.p[2])).sub(o0);
        const [c, s] = [Math.cos(e.rot), Math.sin(e.rot)];
        const [u, v] = [dir(c, s), dir(-s, c)];
        const h = v.length();
        if (!(h > 0) || !(u.length() > 0)) return;
        b.texts.push({ layer: li, color, p: [o0.x, o0.y, o0.z], h: e.h * h, w: (e.w || 1) * (u.length() / h), u: u.normalize().toArray(), v: v.normalize().toArray(), lines: e.lines, ax: e.ax, ay: e.ay });
        return;
      }
      case 'face': {
        const p = e.pts.map((q) => at(...q));
        for (let i = 0; i < p.length; i++) b.line(p[i]!, p[(i + 1) % p.length]!, li, color);
        if (e.fill) for (let i = 2; i < p.length; i++) b.tri(p[0]!, p[i - 1]!, p[i]!, li, color);
        return;
      }
      case 'fill': {
        addFill(b, e.loops.map((l) => flattenBulges(l)), at, li, color);
        return;
      }
    }
  };
  const root: Ctx = { m: new THREE.Matrix4(), layer: null, color: null, depth: 0 };
  for (const e of doc.ents) draw(e, root);
  return b.build(UNIT_MM[doc.units] ?? null);
}

/** 볼록한 변(벌지) → 중심·반지름·각도 */
function bulgeArc(p: readonly number[], q: readonly number[], bu: number): { x: number; y: number; r: number; a0: number; sweep: number } | null {
  const [dx, dy] = [q[0]! - p[0]!, q[1]! - p[1]!];
  const L = Math.hypot(dx, dy);
  if (!(L > 1e-12)) return null;
  const sweep = 4 * Math.atan(bu);
  const off = (L / 2) * ((1 - bu * bu) / (2 * bu)); // 현의 중점에서 중심까지 (왼쪽이 +)
  const x = (p[0]! + q[0]!) / 2 - (dy / L) * off;
  const y = (p[1]! + q[1]!) / 2 + (dx / L) * off;
  return { x, y, r: Math.hypot(p[0]! - x, p[1]! - y), a0: Math.atan2(p[1]! - y, p[0]! - x), sweep };
}

function flattenBulges(l: readonly (readonly [number, number, number, number])[]): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  l.forEach((p, i) => {
    out.push(new THREE.Vector2(p[0], p[1]));
    const a = Math.abs(p[3]) > 1e-9 ? bulgeArc(p, l[(i + 1) % l.length]!, p[3]) : null;
    const n = a ? Math.ceil(Math.abs(a.sweep) / (Math.PI / 12)) : 0;
    for (let k = 1; k < n; k++) out.push(new THREE.Vector2(a!.x + a!.r * Math.cos(a!.a0 + (a!.sweep * k) / n), a!.y + a!.r * Math.sin(a!.a0 + (a!.sweep * k) / n)));
  });
  const [f, z] = [out[0], out.at(-1)];
  if (out.length > 1 && f!.distanceTo(z!) < 1e-9) out.pop();
  return out;
}

/** 닫힌 경계들 안을 칠한다. 안에 든 경계는 구멍 (짝수 번째 깊이만) */
export function addFill(b: GeometryBuilder, list: readonly THREE.Vector2[][], at: (x: number, y: number) => Vec3, layer: number, color: number): void {
  const loops = list.filter((l) => l.length > 2);
  const area = loops.map((l) => Math.abs(THREE.ShapeUtils.area(l)));
  const depth = loops.map((l, i) => loops.filter((k, j) => j !== i && area[j]! > area[i]! && inside(l[0]!, k)).length);
  loops.forEach((l, i) => {
    if (depth[i]! % 2) return;
    const holes = loops.filter((k, j) => depth[j] === depth[i]! + 1 && inside(k[0]!, l));
    const all = [l, ...holes].flat();
    for (const [p, q, r] of THREE.ShapeUtils.triangulateShape(l, holes) as [number, number, number][]) {
      const v = (j: number) => at(all[j]!.x, all[j]!.y);
      b.tri(v(p), v(q), v(r), layer, color);
    }
  });
}

function inside(p: THREE.Vector2, l: readonly THREE.Vector2[]): boolean {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [a, b] = [l[i]!, l[j]!];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** 스플라인 위의 점들. 조절점이 없으면 맞춤점을 지나는 3차 곡선으로 */
export function splinePoints(degree: number, knots: readonly number[], ctrl: readonly Vec3[], weights: readonly number[], fit: readonly Vec3[], tan?: readonly [Vec3 | null, Vec3 | null]): Vec3[] {
  const n = ctrl.length;
  if (n > degree && knots.length === n + degree + 1) {
    const [lo, hi] = [knots[degree]!, knots[n]!];
    const spans = new Set(knots.slice(degree, n + 1)).size - 1;
    const steps = Math.min(2000, Math.max(16, spans * 16));
    const out: Vec3[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i === steps ? hi : lo + ((hi - lo) * i) / steps;
      let k = degree;
      while (k < n - 1 && t >= knots[k + 1]!) k++;
      const d = Array.from({ length: degree + 1 }, (_, j) => {
        const c = ctrl[j + k - degree]!;
        const w = weights[j + k - degree] ?? 1;
        return [c[0] * w, c[1] * w, c[2] * w, w];
      });
      for (let r = 1; r <= degree; r++)
        for (let j = degree; j >= r; j--) {
          const a0 = knots[j + k - degree]!;
          const den = knots[j + 1 + k - r]! - a0;
          const a = den ? (t - a0) / den : 0;
          for (let q = 0; q < 4; q++) d[j]![q] = (1 - a) * d[j - 1]![q]! + a * d[j]![q]!;
        }
      const [x, y, z, w] = d[degree]!;
      out.push([x! / w!, y! / w!, z! / w!]);
    }
    return out;
  }
  if (fit.length < 3) return [...(fit.length ? fit : ctrl)];
  // 현 길이로 매개변수를 잡은 3차 스플라인 (양 끝 접선이 있으면 맞춤)
  const h = fit.slice(1).map((p, i) => Math.hypot(p[0] - fit[i]![0], p[1] - fit[i]![1], p[2] - fit[i]![2]) || 1e-9);
  const N = fit.length;
  const solve = (ax: 0 | 1 | 2): number[] => {
    const y = fit.map((p) => p[ax]);
    const unit = (v: Vec3 | null | undefined) => (v && Math.hypot(...v) > 1e-9 ? v[ax] / Math.hypot(...v) : null);
    const [t0, t1] = [unit(tan?.[0]), unit(tan?.[1])];
    const [a, b, c, d] = [Array<number>(N).fill(0), Array<number>(N).fill(0), Array<number>(N).fill(0), Array<number>(N).fill(0)];
    if (t0 === null) (b[0] = 1);
    else (b[0] = 2 * h[0]!), (c[0] = h[0]!), (d[0] = 6 * ((y[1]! - y[0]!) / h[0]! - t0));
    for (let i = 1; i < N - 1; i++) (a[i] = h[i - 1]!), (b[i] = 2 * (h[i - 1]! + h[i]!)), (c[i] = h[i]!), (d[i] = 6 * ((y[i + 1]! - y[i]!) / h[i]! - (y[i]! - y[i - 1]!) / h[i - 1]!));
    if (t1 === null) (b[N - 1] = 1);
    else (a[N - 1] = h[N - 2]!), (b[N - 1] = 2 * h[N - 2]!), (d[N - 1] = 6 * (t1 - (y[N - 1]! - y[N - 2]!) / h[N - 2]!));
    for (let i = 1; i < N; i++) {
      const w = a[i]! / b[i - 1]!;
      b[i]! -= w * c[i - 1]!;
      d[i]! -= w * d[i - 1]!;
    }
    const m = Array<number>(N).fill(0);
    m[N - 1] = d[N - 1]! / b[N - 1]!;
    for (let i = N - 2; i >= 0; i--) m[i] = (d[i]! - c[i]! * m[i + 1]!) / b[i]!;
    return m;
  };
  const M = ([0, 1, 2] as const).map(solve);
  const out: Vec3[] = [fit[0]!];
  for (let i = 0; i < N - 1; i++)
    for (let k = 1; k <= 16; k++) {
      const [B, A] = [k / 16, 1 - k / 16];
      const f = (ax: 0 | 1 | 2) => A * fit[i]![ax] + B * fit[i + 1]![ax] + (((A ** 3 - A) * M[ax]![i]! + (B ** 3 - B) * M[ax]![i + 1]!) * h[i]! ** 2) / 6;
      out.push([f(0), f(1), f(2)]);
    }
  return out;
}

/** 글자의 서식 기호를 걷어낸다: %%c, \P, \f…; {} \U+XXXX */
export function plainText(s: string, mtext: boolean): string[] {
  let r = s
    .replace(/\\[Uu]\+([0-9A-Fa-f]{4})/g, (_, x: string) => String.fromCharCode(parseInt(x, 16)))
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/%%[uUoOkK]/g, '')
    .replace(/%%(\d{3})/g, (_, x: string) => String.fromCharCode(Number(x)))
    .replace(/%%%/g, '%');
  if (!mtext) return [r];
  r = r
    .replace(/\\\\/g, '\u0001')
    .replace(/\\\{/g, '\u0002')
    .replace(/\\\}/g, '\u0003')
    .replace(/\\S([^;]*?)[\^#/]([^;]*);/g, (_, a: string, b: string) => (a && b.trim() ? `${a}/${b}` : a + b))
    .replace(/\\[ACcfFHhQTWp][^;\\{}]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\^I/g, '  ')
    .replace(/\\[PNX]/g, '\n')
    .replace(/\u0001/g, '\\')
    .replace(/\u0002/g, '{')
    .replace(/\u0003/g, '}');
  return r.split(/\r?\n/);
}
