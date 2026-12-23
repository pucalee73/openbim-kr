// DXF(글자 형식) 읽기 → CadDoc. 필요한 도형만 읽고 나머지는 건너뛴다.
import type { Vec3 } from '../geometry/workPlane';
import { aciColor, plainText, type CadColor, type CadDoc, type CadEnt } from './cad';
import { UnderlayError } from './types';

type Pair = readonly [number, string];
interface Raw {
  readonly type: string;
  readonly g: Pair[];
}

const CODEPAGE: Readonly<Record<string, string>> = { ANSI_949: 'euc-kr', ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_950: 'big5', ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251', ANSI_1252: 'windows-1252' };

/** 이진 DXF인가 (글자 형식이 아니라서 DWG 읽기 쪽으로 넘긴다) */
export const isBinaryDxf = (b: Uint8Array) => new TextDecoder('latin1').decode(b.subarray(0, 18)) === 'AutoCAD Binary DXF';

/** 글자 부호: 2007(AC1021)부터 UTF-8, 그 전은 $DWGCODEPAGE */
export function decodeDxf(b: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(b.subarray(0, 20_000));
  const ver = /\$ACADVER\s+1\s+(AC\d+)/.exec(head)?.[1] ?? 'AC1009';
  const page = CODEPAGE[(/\$DWGCODEPAGE\s+3\s+(\S+)/.exec(head)?.[1] ?? '').toUpperCase()];
  if (ver >= 'AC1021' || !page) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch {
      return new TextDecoder(page ?? 'euc-kr').decode(b); // 부호를 잘못 적은 파일: 국내 도면이면 대개 CP949
    }
  }
  return new TextDecoder(page).decode(b);
}

export function parseDxf(bytes: Uint8Array): CadDoc {
  const lines = decodeDxf(bytes).split(/\r\n|\n|\r/);
  const layers = new Map<string, { color: number; off: boolean }>();
  const blocks = new Map<string, { base: Vec3; ents: CadEnt[] }>();
  const ents: CadEnt[] = [];
  let units = 0;
  // 0번 부호마다 하나로 묶는다
  const raws: Raw[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]);
    if (!Number.isInteger(code)) throw new UnderlayError('damaged', `DXF ${i + 1}번째 줄이 부호가 아님`);
    const v = lines[i + 1]!;
    if (code === 0) raws.push({ type: v.trim(), g: [] });
    else raws.at(-1)?.g.push([code, v]);
  }
  if (!raws.some((r) => r.type === 'SECTION')) throw new UnderlayError('damaged', 'DXF가 아님');

  let section = '';
  let block: { base: Vec3; ents: CadEnt[] } | null = null;
  for (let i = 0; i < raws.length; i++) {
    const r = raws[i]!;
    if (r.type === 'SECTION') {
      section = str(r, 2);
      if (section === 'HEADER') {
        const k = r.g.findIndex(([c, v]) => c === 9 && v.trim() === '$INSUNITS');
        if (k >= 0) units = Number(r.g[k + 1]?.[1] ?? 0);
      }
      continue;
    }
    if (r.type === 'ENDSEC') section = '';
    if (section === 'TABLES' && r.type === 'LAYER' && r.g.some(([c]) => c === 2)) {
      const c = num(r, 62, 7);
      layers.set(str(r, 2), { color: has(r, 420) ? num(r, 420) & 0xffffff : aciColor(Math.abs(c)), off: c < 0 || (num(r, 70) & 1) === 1 });
      continue;
    }
    if (section === 'BLOCKS') {
      if (r.type === 'BLOCK') {
        block = { base: vec(r, 10), ents: [] };
        blocks.set(str(r, 2), block);
        continue;
      }
      if (r.type === 'ENDBLK') {
        block = null;
        continue;
      }
    }
    const into = section === 'ENTITIES' ? ents : section === 'BLOCKS' ? block?.ents : undefined;
    if (!into) continue;
    if (num(r, 67) === 1 || num(r, 60) === 1) continue; // 도면 공간, 숨긴 객체
    // POLYLINE은 뒤따르는 VERTEX들과 함께
    const subs: Raw[] = [];
    if (r.type === 'POLYLINE') while (raws[i + 1]?.type === 'VERTEX') subs.push(raws[++i]!);
    const e = entity(r, subs);
    if (e) into.push(e);
  }
  return { layers, blocks, ents, units };
}

const has = (r: Raw, c: number) => r.g.some((p) => p[0] === c);
const str = (r: Raw, c: number) => r.g.find((p) => p[0] === c)?.[1].trim() ?? '';
const num = (r: Raw, c: number, d = 0) => {
  const v = r.g.find((p) => p[0] === c)?.[1];
  const n = v === undefined ? d : Number(v);
  return Number.isFinite(n) ? n : d;
};
const vec = (r: Raw, c: number): Vec3 => [num(r, c), num(r, c + 10), num(r, c + 20)];
const nums = (r: Raw, c: number) => r.g.filter((p) => p[0] === c).map((p) => Number(p[1]));
/** 같은 부호가 되풀이되는 점 목록 */
function vecs(r: Raw, c: number): Vec3[] {
  const out: [number, number, number][] = [];
  for (const [k, v] of r.g) {
    if (k === c) out.push([Number(v), 0, 0]);
    else if (k === c + 10 && out.length) out.at(-1)![1] = Number(v);
    else if (k === c + 20 && out.length) out.at(-1)![2] = Number(v);
  }
  return out;
}
const rad = (d: number) => (d * Math.PI) / 180;

function entity(r: Raw, subs: readonly Raw[]): CadEnt | null {
  const ci = num(r, 62, 256);
  const color: CadColor = has(r, 420) ? num(r, 420) & 0xffffff : ci === 256 ? 'layer' : ci === 0 ? 'block' : aciColor(Math.abs(ci));
  const n = has(r, 210) ? vec(r, 210) : undefined;
  const base = { layer: str(r, 8) || '0', color, ...(n ? { n } : {}) };
  const flat = { layer: base.layer, color }; // 세계 좌표로 적힌 것
  switch (r.type) {
    case 'LINE':
      return { ...flat, t: 'poly', pts: [[...vec(r, 10), 0], [...vec(r, 11), 0]], closed: false };
    case 'LWPOLYLINE': {
      const z = num(r, 38);
      const pts: [number, number, number, number][] = [];
      for (const [k, v] of r.g) {
        if (k === 10) pts.push([Number(v), 0, z, 0]);
        else if (k === 20 && pts.length) pts.at(-1)![1] = Number(v);
        else if (k === 42 && pts.length) pts.at(-1)![3] = Number(v);
      }
      return { ...base, t: 'poly', pts, closed: (num(r, 70) & 1) === 1 };
    }
    case 'POLYLINE': {
      const f = num(r, 70);
      if (f & 64) return { ...flat, t: 'skip', kind: 'POLYFACE' };
      if (f & 16) return { ...flat, t: 'skip', kind: 'POLYMESH' };
      const z = num(r, 30);
      const vs = subs.filter((s) => !(num(s, 70) & 16)); // 스플라인 틀의 조절점은 빼고
      const pts = vs.map((s) => [num(s, 10), num(s, 20), f & 8 ? num(s, 30) : z, f & 8 ? 0 : num(s, 42)] as const);
      return { ...(f & 8 ? flat : base), t: 'poly', pts, closed: (f & 1) === 1 };
    }
    case 'ARC':
      return { ...base, t: 'arc', c: vec(r, 10), r: num(r, 40), a0: rad(num(r, 50)), a1: rad(num(r, 51)) };
    case 'CIRCLE':
      return { ...base, t: 'arc', c: vec(r, 10), r: num(r, 40), a0: 0, a1: Math.PI * 2 };
    case 'ELLIPSE':
      return { ...base, t: 'ellipse', c: vec(r, 10), major: vec(r, 11), ratio: num(r, 40, 1), a0: num(r, 41), a1: num(r, 42, Math.PI * 2) };
    case 'SPLINE':
      return { ...flat, t: 'spline', degree: num(r, 71, 3), knots: nums(r, 40), ctrl: vecs(r, 10), weights: nums(r, 41), fit: vecs(r, 11), tan: [has(r, 12) ? vec(r, 12) : null, has(r, 13) ? vec(r, 13) : null] };
    case 'INSERT':
      return { ...base, t: 'insert', name: str(r, 2), at: vec(r, 10), s: [num(r, 41, 1), num(r, 42, 1), num(r, 43, 1)], rot: rad(num(r, 50)), cols: num(r, 70, 1), rows: num(r, 71, 1), dx: num(r, 44), dy: num(r, 45) };
    case 'DIMENSION':
    case 'ARC_DIMENSION':
    case 'LARGE_RADIAL_DIMENSION':
      return { ...flat, t: 'block', name: str(r, 2) };
    case 'ACAD_TABLE':
      return { ...flat, t: 'block', name: str(r, 2), at: vec(r, 10) };
    case 'TEXT':
    case 'ATTRIB': {
      if (r.type === 'ATTRIB' && num(r, 70) & 1) return null; // 숨긴 속성
      const [ha, va] = [num(r, 72), num(r, r.type === 'TEXT' ? 73 : 74)];
      const p = (ha || va) && ha !== 3 && ha !== 5 && has(r, 11) ? vec(r, 11) : vec(r, 10);
      return { ...base, t: 'text', p, h: num(r, 40, 1), rot: rad(num(r, 50)), w: num(r, 41, 1), lines: plainText(r.g.find((g) => g[0] === 1)?.[1] ?? '', false), ax: ha === 1 || ha === 4 ? 0.5 : ha === 2 ? 1 : 0, ay: ha === 4 ? 0.5 : va === 3 ? 1 : va === 2 ? 0.5 : 0 };
    }
    case 'MTEXT': {
      const text = [...r.g.filter((g) => g[0] === 3), ...r.g.filter((g) => g[0] === 1)].map((g) => g[1]).join('');
      const d = has(r, 11) ? vec(r, 11) : null;
      const at = num(r, 71, 1) - 1;
      return { ...flat, t: 'text', p: vec(r, 10), h: num(r, 40, 1), rot: d ? Math.atan2(d[1], d[0]) : rad(num(r, 50)), w: 1, lines: plainText(text, true), ax: (at % 3) / 2, ay: 1 - Math.floor(at / 3) / 2 };
    }
    case 'LEADER':
      return { ...flat, t: 'poly', pts: vecs(r, 10).map((p) => [...p, 0] as const), closed: false };
    case '3DFACE': {
      const p = [vec(r, 10), vec(r, 11), vec(r, 12), vec(r, 13)];
      return { ...flat, t: 'face', pts: p[3]!.every((v, i) => v === p[2]![i]) ? p.slice(0, 3) : p, fill: true };
    }
    case 'SOLID':
    case 'TRACE':
      return { ...base, t: 'face', pts: [vec(r, 10), vec(r, 11), vec(r, 13), vec(r, 12)], fill: true };
    case 'MLINE':
      return mline(flat, r);
    case 'HATCH':
      return num(r, 70) === 1 ? { ...base, t: 'fill', loops: hatchLoops(r) } : null; // 무늬 해치의 선은 그리지 않는다
    case 'ATTDEF':
    case 'SEQEND':
    case 'VIEWPORT':
    case 'POINT':
    case 'WIPEOUT':
    case 'ENDSEC':
    case 'ENDBLK':
      return null;
    default:
      return { ...flat, t: 'skip', kind: r.type };
  }
}

function mline(flat: { layer: string; color: CadColor }, r: Raw): CadEnt | null {
  // 꼭짓점마다: 11 점, 13 마이터 방향, 선마다 74(개수) 41(첫 값 = 띄움)
  const vs: { p: number[]; m: number[]; off: number[] }[] = [];
  let first = false;
  for (const [k, s] of r.g) {
    const v = Number(s);
    const cur = vs.at(-1);
    if (k === 11) vs.push({ p: [v, 0, 0], m: [0, 0, 0], off: [] });
    else if (!cur) continue;
    else if (k === 21) cur.p[1] = v;
    else if (k === 31) cur.p[2] = v;
    else if (k === 13) cur.m[0] = v;
    else if (k === 23) cur.m[1] = v;
    else if (k === 33) cur.m[2] = v;
    else if (k === 74) first = v > 0;
    else if (k === 41 && first) cur.off.push(v), (first = false);
  }
  return mlineEnt(flat, vs, (num(r, 71) & 2) === 2);
}

/** 여러 줄(MLINE): 꼭짓점에서 마이터 방향으로 띄운 줄마다 하나씩 */
export function mlineEnt(flat: { layer: string; color: CadColor }, vs: readonly { p: readonly number[]; m: readonly number[]; off: readonly number[] }[], closed: boolean): CadEnt | null {
  const n = Math.min(...vs.map((v) => v.off.length));
  if (vs.length < 2 || !Number.isFinite(n) || n < 1) return null;
  return { ...flat, t: 'multi', lines: Array.from({ length: n }, (_, j) => vs.map((v) => [v.p[0]! + v.m[0]! * v.off[j]!, v.p[1]! + v.m[1]! * v.off[j]!, v.p[2]! + v.m[2]! * v.off[j]!, 0] as const)), closed };
}

type P4 = readonly [number, number, number, number];
/** 해치 경계: 폴리선 경계 또는 선·호·타원·스플라인 변 */
function hatchLoops(r: Raw): P4[][] {
  const out: P4[][] = [];
  const g = r.g;
  let i = g.findIndex(([c]) => c === 91);
  if (i < 0) return out;
  let paths = Number(g[i]![1]);
  i++;
  const next = (c: number) => {
    while (i < g.length && g[i]![0] !== c) i++;
    return Number(g[i++]?.[1] ?? 0);
  };
  while (paths-- > 0 && i < g.length) {
    const flag = next(92);
    const loop: P4[] = [];
    if (flag & 2) {
      const bulge = next(72) === 1;
      next(73);
      const n = next(93);
      for (let k = 0; k < n; k++) loop.push([next(10), next(20), 0, bulge && g[i]?.[0] === 42 ? next(42) : 0]);
    } else {
      const n = next(93);
      for (let k = 0; k < n; k++) {
        const type = next(72);
        if (type === 1) {
          loop.push([next(10), next(20), 0, 0]);
          loop.push([next(11), next(21), 0, 0]);
        } else if (type === 2) {
          const [x, y, rr, a, b, ccw] = [next(10), next(20), next(40), next(50), next(51), next(73)];
          loop.push(...arcPts(x, y, rr, rr, 0, rad(a), rad(b), ccw === 1));
        } else if (type === 3) {
          const [x, y, mx, my, ratio, a, b, ccw] = [next(10), next(20), next(11), next(21), next(40), next(50), next(51), next(73)];
          const R = Math.hypot(mx, my);
          loop.push(...arcPts(x, y, R, R * ratio, Math.atan2(my, mx), rad(a), rad(b), ccw === 1));
        } else return out; // 스플라인 변이 있는 해치는 칠하지 않는다
      }
    }
    out.push(loop);
  }
  return out;
}

/** 해치 경계의 호·타원 변 위의 점. 시계 방향이면 각도의 부호가 반대로 적혀 있다 */
export function arcPts(x: number, y: number, rx: number, ry: number, rot: number, a: number, b: number, ccw: boolean): P4[] {
  let s = b - a;
  while (s <= 1e-9) s += Math.PI * 2;
  const k = ccw ? 1 : -1;
  const n = Math.max(2, Math.ceil(s / (Math.PI / 12)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const q = k * (a + (s * i) / n);
    const [u, v] = [rx * Math.cos(q), ry * Math.sin(q)];
    return [x + u * Math.cos(rot) - v * Math.sin(rot), y + u * Math.sin(rot) + v * Math.cos(rot), 0, 0] as const;
  });
}
