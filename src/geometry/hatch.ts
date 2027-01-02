// 잘린 면의 재료 해치 (결정사항 2027-01-02 (5)). 크기는 종이 mm라서 축척이 달라도 출력하면 같은 간격이다.
// 무늬는 되풀이하는 한 칸(가로·세로 1로 줄인 자리의 선과 점)으로 적는다. 화면은 이 칸을 그대로 칠하고, DWG에는 같은 칸을 해치 선의 모임으로 바꿔 넣는다.
import type { CutHatch, HatchPattern } from '../model/types';
import type { Uv } from './surface';

/** 선 [x1, y1, x2, y2]. 시작과 끝이 같으면 점. 좌표는 칸의 1/240 단위로 떨어진다 */
type Seg = readonly [number, number, number, number];
interface Motif {
  /** 한 칸의 가로·세로 (size의 몇 배) */
  readonly w: number;
  readonly h: number;
  readonly segs: readonly Seg[];
  /** 선 사이의 간격 (size의 몇 배). 멀리서 볼 때 옅게 섞기 시작하는 크기 */
  readonly gap: number;
}
const R2 = Math.SQRT2;
const N = 240;
const dotAt = (x: number, y: number): Seg => [x, y, x, y];

/** 늘 같은 값을 내는 난수: 점과 돌을 흩어 놓는다 */
function scatter(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 무근 콘크리트: 흩어진 점과 작은 세모. size = 세모의 크기쯤 */
function rubble(): Motif {
  const r = scatter(7);
  const at = (x: number) => Math.round(x * 48) / 48;
  const segs: Seg[] = [];
  // 4 × 3 자리에 세모를 하나씩, 사이사이에 점
  for (let i = 0; i < 12; i++) {
    const [x, y] = [at(((i % 4) + 0.2 + r() * 0.5) / 4), at((Math.floor(i / 4) + 0.2 + r() * 0.5) / 3)];
    const [a, b, c, d] = ([[2, 1, 0, 2], [2, 0, 1, 2], [1, 2, -1, 1], [2, -1, 1, 1]] as const)[Math.floor(r() * 4)]!;
    const [p, q] = [[x + a / 48, y + b / 48], [x + c / 48, y + d / 48]] as const;
    if (i % 3 !== 1) segs.push([x, y, p[0]!, p[1]!], [p[0]!, p[1]!, q[0]!, q[1]!], [q[0]!, q[1]!, x, y]);
  }
  for (let i = 0; i < 48; i++) segs.push(dotAt(at(((i % 8) + r()) / 8), at((Math.floor(i / 8) + r()) / 6)));
  return { w: 17, h: 17, segs, gap: 2 };
}
/** 자갈: 흩어 놓은 점마다 이웃한 점과의 가운데까지를 돌 하나로 보고 조금 줄인다. size = 돌의 가로쯤 */
function stones(): Motif {
  const at = (x: number) => Math.round(x * 48) / 48;
  const [w, h] = [3, 2.2];
  const seeds: readonly Uv[] = [[0.1, 0.1], [0.4, 0.04], [0.73, 0.13], [0.24, 0.36], [0.56, 0.38], [0.9, 0.42], [0.07, 0.66], [0.38, 0.69], [0.7, 0.72], [0.95, 0.86], [0.52, 0.16]];
  const segs: Seg[] = [];
  seeds.forEach(([x, y], i) => {
    let cell: Uv[] = [[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x + 0.5, y + 0.5], [x - 0.5, y + 0.5]];
    seeds.forEach(([a, b], k) => {
      for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) {
        if (k === i && !ox && !oy) continue;
        const [dx, dy] = [(a + ox - x) * w * w, (b + oy - y) * h * h];
        const side = ([u, v]: Uv) => (u - (x + a + ox) / 2) * dx + (v - (y + b + oy) / 2) * dy;
        cell = cell.flatMap((p, n): Uv[] => {
          const q = cell[(n + 1) % cell.length]!;
          const [s, t] = [side(p), side(q)];
          const m: Uv = [p[0] + ((q[0] - p[0]) * s) / (s - t), p[1] + ((q[1] - p[1]) * s) / (s - t)];
          return s <= 0 ? (t <= 0 ? [p] : [p, m]) : t <= 0 ? [m] : [];
        });
      }
    });
    const k = [0.84, 0.9, 0.8, 0.87][i % 4]!;
    const p = cell.map(([u, v]): Uv => [at(x + (u - x) * k), at(y + (v - y) * k)]).filter((q, n, all) => q.join() !== all[(n + 1) % all.length]!.join());
    p.forEach((q, n) => segs.push([...q, ...p[(n + 1) % p.length]!]));
  });
  return { w, h, segs, gap: 0.6 };
}
/** 흙: 여섯 줄씩 엇갈린 빗금 묶음 */
function weave(): Motif {
  const segs: Seg[] = [];
  for (let i = 0; i < 6; i++) {
    const k = i / 12;
    segs.push([0.5 - k, k, 1 - k, 0.5 + k], [1 + k, 0.5 + k, 0.5 + k, 1 + k]);
  }
  return { w: 6 * R2, h: 6 * R2, segs, gap: 1 };
}

const MOTIFS: Readonly<Record<Exclude<HatchPattern, 'empty' | 'solid'>, Motif>> = {
  // 벽돌
  diagonal: { w: R2, h: R2, segs: [[0, 0, 1, 1]], gap: 1 },
  // 단열재, 시멘트 블록
  cross: { w: R2, h: R2, segs: [[0, 0, 1, 1], [0, 1, 1, 0]], gap: 1 },
  // 우레탄폼처럼 채우는 단열재: 0·60·120도
  triangle: { w: 2 / Math.sqrt(3), h: 2, segs: [[0, 0.25, 1, 0.25], [0, 0.75, 1, 0.75], [0, 0.25, 1, 1.25], [0, 0.25, 1, -0.75]], gap: 1 },
  // 몰탈
  dots: { w: 1, h: 1, segs: [dotAt(0.25, 0.25), dotAt(0.75, 0.75)], gap: 0.7 },
  // 합판, 마루
  parallel: { w: 1, h: 1, segs: [[0, 0.5, 1, 0.5]], gap: 1 },
  // 금속, 외장패널: 빗금 두 줄씩
  double: { w: R2, h: R2, segs: [[0, 0, 1, 1], [0.35, 0, 1.35, 1]], gap: 0.5 },
  // 석재: 실선과 끊긴 선이 번갈아
  broken: { w: R2, h: R2, segs: [[0, 0, 1, 1], [0.5, 0, 0.8, 0.3], [1, 0.5, 1.3, 0.8]], gap: 0.5 },
  // 석고보드: 짧은 빗금
  dashes: { w: R2, h: R2, segs: [[0, 0, 0.5, 0.5], [0.75, 0.25, 1.25, 0.75]], gap: 0.7 },
  // 목재: 빗금 사이를 엇갈려 잇는 선
  ladder: { w: 2 * R2, h: 2 * R2, segs: [[0, 0, 1, 1], [0.5, 0, 1.5, 1], [0.25, 0.25, 0, 0.5], [0.75, 0.75, 0.5, 1], [0.625, 0.125, 0.375, 0.375], [1.125, 0.625, 0.875, 0.875]], gap: 1 },
  concrete: rubble(),
  gravel: stones(),
  earth: weave(),
};

/** 고르는 순서 */
export const HATCH_PATTERNS: readonly HatchPattern[] = ['empty', 'solid', 'concrete', 'dots', 'diagonal', 'cross', 'triangle', 'broken', 'double', 'dashes', 'parallel', 'ladder', 'gravel', 'earth'];

/** 되풀이하는 한 칸 (종이 mm) */
export interface HatchTile {
  readonly w: number;
  readonly h: number;
  readonly gap: number;
  /** 네 수씩. 칸 밖으로 나가는 선은 반대쪽으로 옮겨 모두 칸 안에 든다 */
  readonly segs: Float32Array;
  /** 넓이 1 mm²마다의 선 길이 */
  readonly density: number;
}
/** 그래픽 칩에 한 번에 넘기는 선의 수. 모든 무늬가 이 안에 든다 (시험이 확인한다) */
export const MAX_SEGS = 96;

const tiles = new Map<string, HatchTile>();
export function hatchTile(h: CutHatch): HatchTile | null {
  if (h.pattern === 'empty' || h.pattern === 'solid') return null;
  const key = `${h.pattern}|${h.size}`;
  let t = tiles.get(key);
  if (!t) {
    const m = MOTIFS[h.pattern];
    const [w, hh] = [m.w * h.size, m.h * h.size];
    const segs = m.segs.flatMap(wrap);
    const length = segs.reduce((n, [a, b, c, d]) => n + (a === c && b === d ? 0.12 : Math.hypot((c - a) * w, (d - b) * hh)), 0);
    tiles.set(key, (t = { w, h: hh, gap: m.gap * h.size, density: length / (w * hh), segs: new Float32Array(segs.flatMap(([a, b, c, d]) => [a * w, b * hh, c * w, d * hh])) }));
  }
  return t;
}
/** 선을 칸의 경계에서 잘라 칸 안으로 옮긴다 */
function wrap([x1, y1, x2, y2]: Seg): Seg[] {
  const cuts = [0, 1];
  for (const [a, b] of [[x1, x2], [y1, y2]] as const) for (let k = Math.ceil(Math.min(a, b)); k <= Math.max(a, b); k++) if (a !== b) cuts.push((k - a) / (b - a));
  const at = (t: number): Uv => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
  if (x1 === x2 && y1 === y2) return [dotAt(x1 - Math.floor(x1), y1 - Math.floor(y1))];
  const s = [...new Set(cuts.filter((t) => t >= 0 && t <= 1))].sort((a, b) => a - b);
  return s.slice(1).flatMap((t, i): Seg[] => {
    if (t - s[i]! < 1e-9) return [];
    const [a, b, m] = [at(s[i]!), at(t), at((t + s[i]!) / 2)];
    const [ox, oy] = [Math.floor(m[0]), Math.floor(m[1])];
    return [[a[0] - ox, a[1] - oy, b[0] - ox, b[1] - oy]];
  });
}

/** 해치 선 하나: 각도(라디안), 지나는 점, 다음 줄까지의 이동, 선과 빈칸의 길이(비었으면 이어진 선, 0 = 점). 단위는 종이 mm */
export interface HatchLine {
  readonly angle: number;
  readonly base: Uv;
  readonly offset: Uv;
  readonly dashes: readonly number[];
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
/** CAD의 해치 선들: 칸이 되풀이하는 격자를 선마다의 방향으로 훑는다 */
export function hatchLines(h: CutHatch): HatchLine[] {
  if (h.pattern === 'empty' || h.pattern === 'solid') return [];
  const m = MOTIFS[h.pattern];
  const [w, hh] = [m.w * h.size, m.h * h.size];
  return m.segs.map(([x1, y1, x2, y2]) => {
    const point = x1 === x2 && y1 === y2;
    const [a, b] = point ? [1, 0] : [Math.round((x2 - x1) * N), Math.round((y2 - y1) * N)];
    const g = gcd(a, b);
    const [p, q] = [a / g, b / g];
    // p·s − q·r = 1: 바로 옆의 나란한 줄
    let [r, s] = [0, 0];
    if (!q) [r, s] = [0, p];
    else for (let k = 0; ; k++) if ((1 + q * k) % p === 0 || p === 0) { [r, s] = p ? [k, (1 + q * k) / p] : [-1 / q, 0]; break; }
    const period = Math.hypot(p * w, q * hh);
    const L = Math.hypot((x2 - x1) * w, (y2 - y1) * hh);
    return { angle: Math.atan2(q * hh, p * w), base: [x1 * w, y1 * hh], offset: [r * w, s * hh], dashes: L > period - 1e-6 ? [] : [L, L - period] };
  });
}

/** 재료의 이름으로 짐작하는 해치. 크기와 회색은 아이디알의 1/10 상세도에서 잰 값 (콜리, 2027-01-02) */
const HATCHES = {
  concrete: { pattern: 'solid', size: 1, color: '#808080' },
  plain: { pattern: 'concrete', size: 0.6, color: '#808080' },
  mortar: { pattern: 'dots', size: 0.32, color: '#666666' },
  brick: { pattern: 'diagonal', size: 0.79, color: '#4d4d4d' },
  block: { pattern: 'cross', size: 0.57, color: '#4d4d4d' },
  insulation: { pattern: 'cross', size: 0.64, color: '#b3b3b3' },
  foam: { pattern: 'triangle', size: 0.79, color: '#b3b3b3' },
  stone: { pattern: 'broken', size: 0.64, color: '#4d4d4d' },
  metal: { pattern: 'double', size: 0.9, color: '#4d4d4d' },
  gypsum: { pattern: 'dashes', size: 0.45, color: '#666666' },
  board: { pattern: 'parallel', size: 0.2, color: '#666666' },
  wood: { pattern: 'ladder', size: 0.38, color: '#4d4d4d' },
  gravel: { pattern: 'gravel', size: 2.2, color: '#4d4d4d' },
  earth: { pattern: 'earth', size: 1.02, color: '#4d4d4d' },
  empty: { pattern: 'empty', size: 1, color: '#4d4d4d' },
} as const satisfies Record<string, CutHatch>;
/** 위에서부터 먼저 맞는 것 */
const NAMES: readonly (readonly [RegExp, keyof typeof HATCHES])[] = [
  [/공기|유리(?!면|섬유)|glass(?! ?wool)|\bair\b|PVC|창틀/i, 'empty'],
  [/우레탄폼|뿜칠|spray/i, 'foam'],
  [/단열|insul|스티로폼|비드법|압출법|우레탄|그라스울|글라스울|유리면|미네랄울|암면|페놀폼|\b(EPS|XPS|PIR|PF)\b/i, 'insulation'],
  [/몰탈|모르타르|미장|플라스터|mortar|plaster(?!board)/i, 'mortar'],
  [/시멘트 ?블[록럭]|콘크리트 ?블[록럭]|ALC|\bblock|CMU/i, 'block'],
  [/무근|경량 ?콘크리트|기포|버림|plain concrete|screed/i, 'plain'],
  [/석고|gypsum|plasterboard|drywall/i, 'gypsum'],
  [/콘크리트|concrete|\bRC\b/i, 'concrete'],
  [/벽돌|brick/i, 'brick'],
  [/자갈|쇄석|잡석|gravel/i, 'gravel'],
  [/토사|표토|배합토|성토|되메우|흙|지반|soil|earth/i, 'earth'],
  [/합판|마루|plywood|MDF|flooring/i, 'board'],
  [/석재|대리석|화강석|타일|stone|granite|marble|tile/i, 'stone'],
  [/목재|각재|원목|wood|timber/i, 'wood'],
  [/철|강판|스틸|스테인리스|알루미늄|금속|징크|패널|steel|metal|alumin/i, 'metal'],
];
export const hatchByName = (name: string): CutHatch | undefined => {
  const k = NAMES.find(([re]) => re.test(name))?.[1];
  return k && HATCHES[k];
};
/** 무늬만 골랐을 때의 크기와 색 */
export const hatchOf = (pattern: HatchPattern): CutHatch => Object.values(HATCHES).find((h) => h.pattern === pattern)!;
export const cleanHatch = (h: CutHatch): CutHatch => ({ pattern: h.pattern, size: Math.round(h.size * 100) / 100, color: h.color.toLowerCase() });
export const hatchKey = (h: CutHatch): string => `${h.pattern}|${h.size}|${h.color}`;
