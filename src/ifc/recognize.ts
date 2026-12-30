// IFC 가져오기 2단계: 메시를 보고 벽, 바닥, 밀어낸 모양을 되살린다 (결정사항 2026-12-30 (9)).
// 벽과 바닥은 치수(선, 두께, 높이, 경계, 뚫린 자리)로, 그 밖은 조각마다 익스트루전으로, 그것도 안 되면 면 덩어리로.
// 되살린 것은 체적이 메시와 맞을 때만 받아들인다: 비슷하지만 다른 모양이 되느니 고칠 수 없는 그대로가 낫다.
import { regionArea, subtract, unite, type Region } from '../geometry/clip';
import { meshVolume } from '../geometry/meshSolid';
import { planeFrame, type Vec3 } from '../geometry/workPlane';
import { checkProfile, normalizeProfile } from '../model/profile';
import type { Point2, Profile, ProfileArc } from '../model/types';
import { pathEdges, type FoundEdge } from '../underlay/meshEdges';
import type { RawMaterial, RawPiece, RawProduct } from './readIfc';

type Tri = readonly [Vec3, Vec3, Vec3];
export type ReadForm =
  | { readonly kind: 'extrude'; readonly profile: Profile; readonly z0: number; readonly z1: number; readonly material: RawMaterial }
  | { readonly kind: 'plane'; readonly profile: Profile; readonly origin: Vec3; readonly normal: Vec3; readonly xDir: Vec3; readonly depth: number; readonly material: RawMaterial }
  | { readonly kind: 'mesh'; readonly points: readonly number[]; readonly triangles: readonly number[]; readonly material: RawMaterial };
export interface ReadWall {
  /** 두께의 가운데 선. 왼쪽이 바깥 */
  readonly a: Point2;
  readonly b: Point2;
  readonly thickness: number;
  readonly z: number;
  readonly height: number;
  /** 바깥을 파일이 알려 주었는가 */
  readonly sided: boolean;
  /** 뚫린 자리: x는 선의 시작에서, z는 벽 아래에서 */
  readonly openings: readonly { readonly x0: number; readonly x1: number; readonly z0: number; readonly z1: number }[];
  readonly profile?: Profile;
  /** 레이어마다 몸이 따로 있는 파일: 몸이 있는 깊이들 (바깥면에서). 사이의 빈 곳은 공기층 */
  readonly bodies?: readonly (readonly [number, number])[];
}
export interface ReadFloor {
  readonly profile: Profile;
  readonly z0: number;
  readonly z1: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** 두 면이 나란하다고 보는 정도 (약 0.06°, 0.1 mm 안팎의 좌표 오차까지) */
const FLAT = 1e-3;
const TOL = 0.1;
/** 이보다 복잡한 것은 밀어낸 모양인지 찾지 않는다 */
const MAX_PRISM_TRIS = 1500;

export const trisOf = (pieces: readonly Pick<RawPiece, 'pos' | 'idx'>[]): Tri[] =>
  pieces.flatMap(({ pos, idx }) => {
    const at = (i: number): Vec3 => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
    return Array.from({ length: Math.floor(idx.length / 3) }, (_, t): Tri => [at(idx[t * 3]!), at(idx[t * 3 + 1]!), at(idx[t * 3 + 2]!)]);
  });

interface Face {
  readonly n: Vec3;
  readonly area: number;
  readonly t: Tri;
}
const facesOf = (tris: readonly Tri[]): Face[] =>
  tris.flatMap((t) => {
    const c = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const l = Math.hypot(...c);
    return l > 1e-3 ? [{ n: [c[0] / l, c[1] / l, c[2] / l] as Vec3, area: l / 2, t }] : [];
  });

const ringSum = (r: readonly Point2[]) => r.reduce((n, p, i) => n + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0) / 2;
const within = (p: Point2, r: readonly Point2[]): boolean => {
  let is = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i]!, r[j]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) is = !is;
  }
  return is;
};

/**
 * 한 평면의 삼각형들 → 도형. 맞닿은 변을 지우고 남은 변을 잇는다: 겹치지 않게 나눈 삼각형이라 이것이 정확하다.
 * (Clipper로 합치면 비스듬히 맞닿은 삼각형 사이의 변이 남아 도형이 갈라지는 일이 있다.) 이을 수 없으면 Clipper로
 */
export function mergeTris(tris: readonly (readonly [Point2, Point2, Point2])[]): Region[] {
  const slow = () => unite(tris.map((t) => ({ outer: t, holes: [] })));
  if (tris.length > MAX_PRISM_TRIS) return slow();
  const P: Point2[] = [];
  const ids = new Map<string, number>();
  const of = (p: Point2): number => {
    const [x, y] = [Math.round(p[0] * 50), Math.round(p[1] * 50)];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) {
      const had = ids.get(`${x + i},${y + j}`);
      if (had !== undefined && Math.hypot(P[had]![0] - p[0], P[had]![1] - p[1]) < 0.02) return had;
    }
    ids.set(`${x},${y}`, P.length);
    P.push(p);
    return P.length - 1;
  };
  const edges = tris.flatMap((t) => {
    const v = (ringSum(t) < 0 ? [t[0], t[2], t[1]] : t).map(of);
    return v[0] === v[1] || v[1] === v[2] || v[2] === v[0] ? [] : [[v[0]!, v[1]!], [v[1]!, v[2]!], [v[2]!, v[0]!]];
  });
  const left = new Map<string, readonly [number, number]>();
  for (const [a, b] of edges) {
    // 변 위에 놓인 꼭짓점에서 나눈다
    const [p, q] = [P[a!]!, P[b!]!];
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    const L = Math.hypot(dx, dy);
    const on: { t: number; i: number }[] = [];
    P.forEach((r, i) => {
      if (i === a || i === b) return;
      const t = ((r[0] - p[0]) * dx + (r[1] - p[1]) * dy) / L;
      if (t > 0 && t < L && Math.abs((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / L < 0.02) on.push({ t, i });
    });
    const chain = [a!, ...on.sort((x, y) => x.t - y.t).map((x) => x.i), b!];
    for (let i = 1; i < chain.length; i++) {
      const [x, y] = [chain[i - 1]!, chain[i]!];
      if (!left.delete(`${y}>${x}`)) left.set(`${x}>${y}`, [x, y]);
    }
  }
  const next = new Map<number, number>();
  for (const [a, b] of left.values()) {
    if (next.has(a)) return slow(); // 한 점에서 스치는 도형
    next.set(a, b);
  }
  const rings: Point2[][] = [];
  while (next.size) {
    const first = next.keys().next().value!;
    const r: Point2[] = [];
    for (let k: number | undefined = first; ; ) {
      const to: number | undefined = next.get(k!);
      if (to === undefined) return slow();
      next.delete(k!);
      r.push(P[k!]!);
      k = to;
      if (k === first) break;
    }
    rings.push(r);
  }
  const real = rings.filter((r) => Math.abs(ringSum(r)) > 1);
  const outer = real.filter((r) => ringSum(r) > 0).map((o) => ({ outer: o, holes: [] as Point2[][] }));
  for (const h of real.filter((r) => ringSum(r) < 0)) {
    const o = outer.filter((x) => within(h[0]!, x.outer)).sort((a, b) => ringSum(a.outer) - ringSum(b.outer))[0];
    if (!o) return slow();
    o.holes.push(h);
  }
  return outer;
}

/** 고리 하나 → 곧은 변은 하나로, 원 위의 점들은 호로 */
function ringOf(r: readonly Point2[]): { profile: Point2[]; arcs: ProfileArc[] } | null {
  const out: FoundEdge[] = [];
  pathEdges([...r, r[0]!].map((p): Vec3 => [p[0], p[1], 0]), 0.05, { n: 0 }, out);
  if (out.length < 2) return null;
  const xy = (p: Vec3): Point2 => [p[0], p[1]];
  return { profile: out.map((e) => xy(e.pts[0]!)), arcs: out.flatMap((e, edge) => (e.pts.length === 3 ? [{ edge, mid: xy(e.pts[1]!) }] : [])) };
}
/** 도형 → 프로파일. 우리 규칙에 맞지 않으면 null */
export function toProfile(r: Region): Profile | null {
  const make = (curved: boolean): Profile | null => {
    const rings = [r.outer, ...r.holes].map(ringOf);
    if (rings.some((x) => !x)) return null;
    const [o, ...h] = rings as { profile: Point2[]; arcs: ProfileArc[] }[];
    if (!curved && rings.some((x) => x!.profile.length < 3)) return null;
    const p = normalizeProfile(o!.profile, curved ? o!.arcs : [], h.map((x) => ({ profile: x.profile, arcs: curved ? x.arcs : [] })));
    return checkProfile(p).length ? null : p;
  };
  try {
    return make(true) ?? make(false);
  } catch {
    return null;
  }
}

/** 이어진 조각끼리 나눈다 (한 물체에 다리 넷, 난간살 여럿이 든 경우) */
function components(pos: ArrayLike<number>, idx: ArrayLike<number>): number[][] {
  const at = new Map<string, number>();
  const up: number[] = [];
  const find = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  const of = Array.from({ length: pos.length / 3 }, (_, i) => {
    const k = `${Math.round(pos[i * 3]! * 20)},${Math.round(pos[i * 3 + 1]! * 20)},${Math.round(pos[i * 3 + 2]! * 20)}`;
    let id = at.get(k);
    if (id === undefined) {
      at.set(k, (id = up.length));
      up.push(id);
    }
    return id;
  });
  for (let t = 0; t + 2 < idx.length; t += 3) for (const k of [1, 2]) up[find(of[idx[t]!]!)] = find(of[idx[t + k]!]!);
  const groups = new Map<number, number[]>();
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const g = find(of[idx[t]!]!);
    const l = groups.get(g);
    if (l) l.push(idx[t]!, idx[t + 1]!, idx[t + 2]!);
    else groups.set(g, [idx[t]!, idx[t + 1]!, idx[t + 2]!]);
  }
  return [...groups.values()];
}

/** d 방향으로 밀어낸 모양인가: 양 끝 면은 d에 수직이고 나머지는 모두 d와 나란하다 */
function prismAlong(faces: readonly Face[], d: Vec3, frame: { readonly u: Vec3; readonly v: Vec3 }, volume: number): { readonly region: Region; readonly lo: number; readonly hi: number } | null {
  let [lo, hi] = [Infinity, -Infinity];
  for (const f of faces) for (const p of f.t) (lo = Math.min(lo, dot(p, d))), (hi = Math.max(hi, dot(p, d)));
  if (!(hi - lo > 0.5)) return null;
  const caps: [Face[], Face[]] = [[], []];
  for (const f of faces) {
    const c = Math.abs(dot(f.n, d));
    if (c < FLAT * 5) continue;
    if (c < 1 - FLAT) return null;
    const h = dot(f.t[0], d);
    if (Math.abs(h - lo) < TOL) caps[0].push(f);
    else if (Math.abs(h - hi) < TOL) caps[1].push(f);
    else return null;
  }
  if (!caps[0].length || !caps[1].length) return null;
  const region = mergeTris(caps[1].map((f) => f.t.map((p): Point2 => [dot(p, frame.u), dot(p, frame.v)]) as unknown as readonly [Point2, Point2, Point2]));
  if (region.length !== 1) return null;
  const V = regionArea(region) * (hi - lo);
  return Math.abs(V - volume) <= Math.max(volume * 0.002, 100) ? { region: region[0]!, lo, hi } : null;
}

const UP: Vec3 = [0, 0, 1];
const tidy = (n: Vec3): Vec3 => {
  const v = n.map((x) => (Math.abs(x) < 2e-5 ? 0 : x)) as [number, number, number];
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const xDirOf = (n: Vec3): Vec3 => (Math.hypot(n[0], n[1]) < 1e-9 ? [1, 0, 0] : tidy([-n[1], n[0], 0]));

function formOf(tris: readonly Tri[], material: RawMaterial): ReadForm | null {
  if (tris.length < 5 || tris.length > MAX_PRISM_TRIS) return null;
  const o = tris[0]![0];
  let volume = 0;
  for (const [a, b, c] of tris) volume += dot(sub(a, o), cross(sub(b, o), sub(c, o))) / 6;
  volume = Math.abs(volume);
  if (volume < 1) return null;
  const faces = facesOf(tris);
  const up = prismAlong(faces, UP, { u: [1, 0, 0], v: [0, 1, 0] }, volume);
  if (up) {
    const profile = toProfile(up.region);
    if (profile) return { kind: 'extrude', profile, z0: up.lo, z1: up.hi, material };
  }
  // 넓은 면부터 그 방향으로 밀어낸 것인지 본다
  const dirs: { n: Vec3; area: number }[] = [];
  for (const f of faces) {
    const same = dirs.find((d) => Math.abs(dot(d.n, f.n)) > 1 - 1e-6);
    if (same) same.area += f.area;
    else if (dirs.length < 60) dirs.push({ n: f.n, area: f.area });
    else return null;
  }
  // 밀어낸 방향은 옆면이 많은 쪽일 수 있어 좁은 면도 본다
  for (const { n } of dirs.sort((a, b) => b.area - a.area)) {
    if (Math.abs(n[2]) > 1 - 1e-6) continue;
    const normal = tidy(n);
    const xDir = xDirOf(normal);
    const f = planeFrame({ origin: [0, 0, 0], normal, xDir });
    const p = prismAlong(faces, normal, { u: f.u, v: f.v }, volume);
    if (!p) continue;
    // 원점을 도형의 한 점으로: 스케치로 고칠 때 가까이 있게
    const [x, y] = p.region.outer[0]!;
    const local = (q: Point2): Point2 => [q[0] - x, q[1] - y];
    const profile = toProfile({ outer: p.region.outer.map(local), holes: p.region.holes.map((h) => h.map(local)) });
    if (!profile) continue;
    const origin = [0, 1, 2].map((i) => f.u[i]! * x + f.v[i]! * y + normal[i]! * p.lo) as unknown as Vec3;
    return { kind: 'plane', profile, origin, normal, xDir, depth: p.hi - p.lo, material };
  }
  return null;
}

const sameMaterial = (a: RawMaterial, b: RawMaterial) => a.name === b.name && a.color === b.color && a.transparency === b.transparency;
/** 이보다 조각이 많으면 하나하나 익스트루전으로 두지 않고 덩어리로 (난간살 수백 개가 형상 수백 개가 되지 않게) */
const MAX_FORMS = 24;

/** 벽·바닥이 아닌 것: 조각마다 익스트루전, 안 되면 재료마다 면 덩어리 하나 */
export function readForms(pieces: readonly RawPiece[]): ReadForm[] {
  const parts = pieces.flatMap((p) => components(p.pos, p.idx).map((idx) => ({ pos: p.pos, idx, material: p.material })));
  const out: ReadForm[] = [];
  const rest: typeof parts = [];
  for (const p of parts) {
    const f = parts.length <= MAX_FORMS ? formOf(trisOf([{ pos: p.pos, idx: Uint32Array.from(p.idx) }]), p.material) : null;
    if (f) out.push(f);
    else rest.push(p);
  }
  const groups: { material: RawMaterial; list: typeof parts }[] = [];
  for (const p of rest) {
    const g = groups.find((x) => sameMaterial(x.material, p.material));
    if (g) g.list.push(p);
    else groups.push({ material: p.material, list: [p] });
  }
  for (const g of groups) {
    const points: number[] = [];
    const triangles: number[] = [];
    const ids = new Map<string, number>();
    for (const p of g.list) {
      const own = new Map<number, number>();
      const of = (i: number): number => {
        let id = own.get(i);
        if (id === undefined) {
          const v = [0, 1, 2].map((k) => Math.round(p.pos[i * 3 + k]! * 100) / 100);
          const key = v.join();
          id = ids.get(key);
          if (id === undefined) {
            ids.set(key, (id = points.length / 3));
            points.push(...v);
          }
          own.set(i, id);
        }
        return id;
      };
      for (let t = 0; t + 2 < p.idx.length; t += 3) {
        const [a, b, c] = [of(p.idx[t]!), of(p.idx[t + 1]!), of(p.idx[t + 2]!)];
        if (a !== b && b !== c && c !== a) triangles.push(a, b, c);
      }
    }
    if (triangles.length) out.push({ kind: 'mesh', points, triangles, material: g.material });
  }
  return out;
}

/** 공기층은 몸을 그리지 않는 파일이 많다 (우리 것도) */
export const AIR_NAME = /\bair\b|air (gap|space|layer)|공기|cavity|lucht|luft/i;
const airOf = (p: RawProduct, thickness: number): number => {
  const l = p.layers?.layers ?? [];
  return Math.abs(l.reduce((n, x) => n + x.thickness, 0) - thickness) < 1 ? l.reduce((n, x) => n + (x.air || AIR_NAME.test(x.name) ? x.thickness : 0), 0) : 0;
};

const volumeOf = (p: RawProduct) => p.pieces.reduce((n, x) => n + Math.abs(meshVolume(x.pos, x.idx)), 0);

/** 곧고 두께가 고른 벽이면 치수로. 아니면 null. center = 건물의 가운데 (바깥이 어느 쪽인지 모를 때) */
export function readWall(p: RawProduct, center: Point2): ReadWall | null {
  const tris = trisOf(p.pieces);
  if (!tris.length || tris.length > 5000) return null;
  const faces = facesOf(tris);
  // 가장 넓은 수직면의 방향
  const dirs: { n: Vec3; area: number }[] = [];
  for (const f of faces) {
    if (Math.abs(f.n[2]) > FLAT) continue;
    const same = dirs.find((d) => Math.abs(dot(d.n, f.n)) > 1 - 1e-6);
    if (same) same.area += f.area;
    else dirs.push({ n: f.n, area: f.area });
  }
  const top = dirs.sort((a, b) => b.area - a.area)[0];
  if (!top) return null;
  let n = tidy([top.n[0], top.n[1], 0]);
  // 바깥: 첫 레이어가 바깥이고 쌓이는 쪽이 안
  const dir = p.layers?.dir;
  const sided = !!dir && Math.abs(dot(dir, n)) > 0.9;
  if (sided) {
    if (dot(dir, n) > 0) n = [-n[0], -n[1], 0];
  } else {
    const q = tris[0]![0];
    if ((q[0] - center[0]) * n[0] + (q[1] - center[1]) * n[1] < 0) n = [-n[0], -n[1], 0];
  }
  // 왼쪽이 바깥이 되는 진행 방향
  const u: Vec3 = [n[1], -n[0], 0];
  let [s0, s1, x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (const t of tris) for (const q of t) {
    const [s, x] = [dot(q, n), dot(q, u)];
    (s0 = Math.min(s0, s)), (s1 = Math.max(s1, s)), (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (z0 = Math.min(z0, q[2])), (z1 = Math.max(z1, q[2]));
  }
  const T = s1 - s0;
  if (!(T > 5 && T < 2000)) return null;
  // 앞면과 뒷면을 저마다 도형으로 만들어 합친다: 연귀로 자른 끝은 한쪽 면에만 있다
  const side = (at: number) => mergeTris(faces.filter((f) => Math.abs(dot(f.n, n)) > 1 - FLAT && Math.abs(dot(f.t[0], n) - at) < 0.5).map((f) => f.t.map((q): Point2 => [dot(q, u) - x0, q[2] - z0]) as unknown as readonly [Point2, Point2, Point2]));
  const region = unite([...side(s0), ...side(s1)]);
  if (region.length !== 1) return null;
  // 바깥 면과 안쪽 면이 벽의 크기다: 구조만 슬래브까지 내려간 부분은 우리 접합이 다시 만든다
  const [xs, zs] = [region[0]!.outer.map((q) => q[0]), region[0]!.outer.map((q) => q[1])];
  const [dx, dz] = [Math.min(...xs), Math.min(...zs)];
  const [L, H] = [Math.max(...xs) - dx, Math.max(...zs) - dz];
  if (!(L > 10 && H > 10) || L < T * 0.5) return null;
  if (dx || dz) {
    const to = (r: readonly Point2[]) => r.map((q): Point2 => [q[0] - dx, q[1] - dz]);
    region[0] = { outer: to(region[0]!.outer), holes: region[0]!.holes.map(to) };
    (x0 += dx), (z0 += dz);
  }
  const box: Region = { outer: [[0, 0], [L, 0], [L, H], [0, H]], holes: [] };
  // 양 끝을 비스듬히 자른 모서리(연귀)와 이웃 벽에 파인 자리만큼은 달라도 된다: 접합은 우리가 다시 푼다
  const V = volumeOf(p);
  const full = regionArea(region) * T;
  const many = p.pieces.length > 1;
  const bodies: [number, number][] = [];
  if (many) {
    const spans = p.pieces.map(({ pos }): [number, number] => {
      let [lo, hi] = [Infinity, -Infinity];
      for (let i = 0; i < pos.length; i += 3) {
        const s = s1 - (pos[i]! * n[0] + pos[i + 1]! * n[1]);
        (lo = Math.min(lo, s)), (hi = Math.max(hi, s));
      }
      return [lo, hi];
    });
    for (const s of spans.sort((a, b) => a[0] - b[0])) {
      const last = bodies.at(-1);
      if (last && s[0] < last[1] + 0.5) last[1] = Math.max(last[1], s[1]);
      else bodies.push(s);
    }
  }
  const filled = many ? bodies.reduce((k, b) => k + b[1] - b[0], 0) / T : (T - airOf(p, T)) / T;
  if (V > full * (many ? 1.05 : 1.01) + 1000 || V < full * filled * (many ? 0.93 : 0.98) - T * T * H * 1.1) return null;
  const openings: { x0: number; x1: number; z0: number; z1: number }[] = [];
  const missing: Region[] = [];
  for (const m of subtract([box], region)) {
    const [mx, mz] = [m.outer.map((q) => q[0]), m.outer.map((q) => q[1])];
    const o = { x0: Math.min(...mx), x1: Math.max(...mx), z0: Math.min(...mz), z1: Math.max(...mz) };
    if (Math.min(o.x1 - o.x0, o.z1 - o.z0) < 3) continue; // 반올림으로 생긴 실
    const square = Math.abs(regionArea([m]) - (o.x1 - o.x0) * (o.z1 - o.z0)) < Math.max(1, regionArea([m]) * 1e-4);
    if (square && !m.holes.length && o.x0 > 1 && o.x1 < L - 1 && o.z1 < H - 1) openings.push(o);
    else missing.push(m);
  }
  const at = (x: number): Point2 => [u[0] * (x + x0) + n[0] * ((s0 + s1) / 2), u[1] * (x + x0) + n[1] * ((s0 + s1) / 2)];
  const base = { a: at(0), b: at(L), thickness: T, z: z0, height: H, sided, openings, ...(bodies.length > 1 ? { bodies } : {}) };
  if (!missing.length) return base;
  const shape = subtract([box], missing);
  const profile = shape.length === 1 ? toProfile(shape[0]!) : null;
  return profile ? { ...base, profile } : null;
}

/** 수평이고 두께가 고른 판이면 */
export function readFloor(p: RawProduct): ReadFloor | null {
  const tris = trisOf(p.pieces);
  if (!tris.length || tris.length > 5000) return null;
  type Flat = NonNullable<ReturnType<typeof prismAlong>>;
  const flat = (list: readonly RawPiece[]): Flat | null => prismAlong(facesOf(trisOf(list)), UP, { u: [1, 0, 0], v: [0, 1, 0] }, list.reduce((n, x) => n + Math.abs(meshVolume(x.pos, x.idx)), 0));
  let f = flat(p.pieces);
  if (!f && p.pieces.length > 1) {
    // 레이어마다 몸이 따로 있는 것: 경계가 같고 빈틈없이 쌓였으면 하나로
    const list = p.pieces.map((x) => flat([x]));
    if (list.some((x) => !x)) return null;
    const own = (list as Flat[]).sort((a, b) => a.lo - b.lo);
    const same = (a: Region, b: Region) => regionArea(subtract([a], [b])) + regionArea(subtract([b], [a])) < regionArea([a]) * 1e-3;
    if (own.some((x, i) => i > 0 && (Math.abs(x.lo - own[i - 1]!.hi) > 0.5 || !same(x.region, own[0]!.region)))) return null;
    f = { region: own[0]!.region, lo: own[0]!.lo, hi: own.at(-1)!.hi };
  }
  if (!f || f.hi - f.lo > 2000 || Math.sqrt(regionArea([f.region])) < f.hi - f.lo) return null;
  const profile = toProfile(f.region);
  return profile ? { profile, z0: f.lo, z1: f.hi } : null;
}
