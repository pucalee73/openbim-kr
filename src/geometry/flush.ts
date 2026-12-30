// 이어진 면의 선 지우기: 선 바로 양쪽으로 같은 평면·같은 재료의 면이 이어지면 그 선은 보이지 않는 선이다 (결정사항 2026-12-26 (8)).
// 요소가 달라도, 접합하지 않았어도, 일부가 겹쳐 있어도 같다. 한 덩어리로 합친 모양의 윤곽만 남는다.
// 잘린 면에서는 맞닿은 선만 지우고 겹친 부분의 테두리는 남긴다 (겹친 곳을 찾을 수 있게).
// 그리기에만 쓴다: 요소·체적·스냅·IFC는 그대로다.

/** 같은 평면으로 보는 거리와 각도 (mm, 법선 내적) */
const FLAT = 0.05;
const PARALLEL = 1 - 1e-7;
/** 선에서 이만큼 떨어진 자리를 본다 */
const BESIDE = 0.3;
/** 이보다 짧은 토막은 버린다 */
const TINY = 0.5;

/** 면이 이보다 많은 것은 곡면을 잘게 나눈 것(가져온 물탱크, 의자 …)이라 이웃과 이어질 평면이 없고, 견주는 데만 오래 걸린다 */
const MAX_PLANES = 600;

type V3 = readonly [number, number, number];
type Span = [number, number];

export interface Box3 {
  readonly min: V3;
  readonly max: V3;
}
export const touching = (a: Box3, b: Box3, pad = 1): boolean => a.min.every((v, k) => v <= b.max[k]! + pad && b.min[k]! <= a.max[k]! + pad);

/** 한 평면 위, 한 재료의 삼각형들 */
interface Plane {
  readonly material: string;
  readonly n: V3;
  readonly d: number;
  /** 아홉 수씩 */
  readonly tris: number[];
  /** 삼각형들의 범위. 선에서 먼 면을 빨리 거른다 */
  readonly min: [number, number, number];
  readonly max: [number, number, number];
  /** 삼각형이 많으면 긴 축을 따라 칸으로 나눠 둔 것 (처음 쓸 때 만든다) */
  cells?: { readonly axis: number; readonly from: number; readonly lists: readonly number[][] };
}
export interface FlatFaces {
  readonly planes: readonly Plane[];
  readonly box: Box3;
}

/** 삼각형들을 평면마다 모은다. 재료가 없는 면은 비교하지 않는다. z = 메시의 높이 */
export function flatFaces(pos: ArrayLike<number>, index: ArrayLike<number> | null, cuts: readonly { readonly material: string | null; readonly start: number; readonly count: number }[], z: number): FlatFaces {
  // 조각이 많은 요소(창이 여럿 뚫린 벽)도 같은 재료의 같은 평면은 하나로 모은다
  const planes = new Map<string, Plane[]>();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let many = false;
  for (const c of cuts) {
    if (!c.material) continue;
    let mine = planes.get(c.material);
    if (!mine) planes.set(c.material, (mine = []));
    for (let i = c.start; i + 2 < c.start + c.count; i += 3) {
      const p: number[] = [];
      for (let k = 0; k < 3; k++) {
        const v = (index ? index[i + k]! : i + k) * 3;
        p.push(pos[v]!, pos[v + 1]!, pos[v + 2]! + z);
      }
      for (let k = 0; k < 9; k++) {
        min[k % 3] = Math.min(min[k % 3]!, p[k]!);
        max[k % 3] = Math.max(max[k % 3]!, p[k]!);
      }
      const [ux, uy, uz, vx, vy, vz] = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!, p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
      const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const L = Math.hypot(n[0]!, n[1]!, n[2]!);
      if (L < 1e-3 || many) continue;
      const u: V3 = [n[0]! / L, n[1]! / L, n[2]! / L];
      const d = u[0] * p[0]! + u[1] * p[1]! + u[2] * p[2]!;
      let at = mine.find((q) => dot(q.n, u) > PARALLEL && Math.abs(q.n[0] * p[0]! + q.n[1] * p[1]! + q.n[2] * p[2]! - q.d) < FLAT);
      if (!at && mine.length >= MAX_PLANES) {
        many = true;
        continue;
      }
      if (!at) mine.push((at = { material: c.material, n: u, d, tris: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
      at.tris.push(...p);
      for (let k = 0; k < 9; k++) {
        if (p[k]! < at.min[k % 3]!) at.min[k % 3] = p[k]!;
        if (p[k]! > at.max[k % 3]!) at.max[k % 3] = p[k]!;
      }
    }
  }
  return { planes: many ? [] : [...planes.values()].flat(), box: { min: min as unknown as V3, max: max as unknown as V3 } };
}

/** 선분이 그 면의 범위에 닿을 수 있는가. 선 양옆 BESIDE까지 보므로 그만큼 넉넉히 */
const REACH = 1;
const reaches = (q: Plane, a: V3, b: V3): boolean => {
  for (let k = 0; k < 3; k++) if (Math.min(a[k]!, b[k]!) > q.max[k]! + REACH || Math.max(a[k]!, b[k]!) < q.min[k]! - REACH) return false;
  return true;
};

/** 자기 면 하나와 견줄 면들: 같은 쪽·반대쪽을 보는 같은 재료의 면, 이 면을 덮을 수 있는 면(재료는 무엇이든) */
interface Mates {
  readonly facing: readonly Plane[];
  readonly against: readonly Plane[];
  readonly over: readonly Plane[];
}
function matesOf(p: Plane, all: readonly Plane[]): Mates {
  const [facing, against, over]: [Plane[], Plane[], Plane[]] = [[], [], []];
  for (const q of all) {
    const c = dot(q.n, p.n);
    if (Math.abs(c) < PARALLEL) continue;
    if (c < -PARALLEL) over.push(q);
    if (q.material === p.material) (c > 0 ? facing : against).push(q);
  }
  return { facing, against, over };
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 숨긴 선의 자리: 그 면의 법선과 재료. 면과 같은 색으로 메워 틈이 비치지 않게 한다 */
export interface HiddenSeams {
  /** 여섯 수씩 */
  readonly segs: number[];
  /** 선분마다: 법선 */
  readonly normals: V3[];
  readonly materials: string[];
}

/** 선분마다의 지난 결과. 둘레가 바뀌지 않은 선분은 다시 셈하지 않는다 */
export type FlushMemo = { readonly out: readonly number[]; readonly hidden: HiddenSeams | null }[];

/**
 * 선분들(여섯 수씩, 절대 좌표)에서 이어진 면 위의 부분을 뺀다. near = 맞닿거나 겹칠 수 있는 다른 요소들.
 * memo = 같은 segs·own으로 지난번에 셈한 결과(비어 있으면 채운다), changed = 그 뒤로 바뀐 범위들
 */
export function withoutFlush(segs: ArrayLike<number>, z: number, own: FlatFaces, near: readonly FlatFaces[], hidden?: HiddenSeams, memo?: FlushMemo, changed: readonly Box3[] = []): Float32Array {
  const all: number[] = [];
  const keep = (m: FlushMemo[number]) => {
    for (const v of m.out) all.push(v);
    if (!hidden || !m.hidden) return;
    for (const v of m.hidden.segs) hidden.segs.push(v);
    hidden.normals.push(...m.hidden.normals);
    hidden.materials.push(...m.hidden.materials);
  };
  const of = flusher(segs, z, own, near, !!hidden);
  for (let i = 0; i < segs.length; i += 6) {
    const k = i / 6;
    let m = memo?.[k];
    if (m && changed.length) {
      const [za, zb] = [segs[i + 2]! + z, segs[i + 5]! + z];
      const box: Box3 = { min: [Math.min(segs[i]!, segs[i + 3]!), Math.min(segs[i + 1]!, segs[i + 4]!), Math.min(za, zb)], max: [Math.max(segs[i]!, segs[i + 3]!), Math.max(segs[i + 1]!, segs[i + 4]!), Math.max(za, zb)] };
      if (changed.some((c) => touching(c, box, 2 * REACH))) m = undefined;
    }
    if (!m) {
      m = of(i);
      if (memo) memo[k] = m;
    }
    keep(m);
  }
  return new Float32Array(all);
}

const NOTHING: FlushMemo[number] = { out: [], hidden: null };
/** 선분 하나씩 셈하는 함수를 만든다 */
function flusher(segs: ArrayLike<number>, z: number, own: FlatFaces, near: readonly FlatFaces[], seams: boolean): (i: number) => FlushMemo[number] {
  // 이 요소의 범위에 닿는 면만 본다. 선은 모두 그 안에 있다
  let every: Plane[] | null = null;
  const all = () => (every ??= [...own.planes, ...near.flatMap((f) => f.planes.filter((q) => touching(q, own.box, REACH)))]);
  const mates = new Map<Plane, Mates>();
  const matesFor = (p: Plane): Mates => {
    let m = mates.get(p);
    if (!m) mates.set(p, (m = matesOf(p, all())));
    return m;
  };
  return (i) => {
    const out: number[] = [];
    const hidden: HiddenSeams | null = seams ? { segs: [], normals: [], materials: [] } : null;
    const a: V3 = [segs[i]!, segs[i + 1]!, segs[i + 2]! + z];
    const b: V3 = [segs[i + 3]!, segs[i + 4]!, segs[i + 5]! + z];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (L < 1e-6) return NOTHING;
    const u: V3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L];
    // 한 선에 두 재료의 모서리가 겹쳐 있으면 누구의 것인지 알 수 없으므로 모두 숨을 때만 숨긴다
    const hides = new Map<string, Span[]>();
    const edges = new Map<string, Span[]>();
    const flat: [Plane, Span[]][] = [];
    const add = (to: Map<string, Span[]>, k: string, v: readonly Span[]) => v.length && to.set(k, [...(to.get(k) ?? []), ...v]);
    for (const p of own.planes) {
      if (!reaches(p, a, b)) continue;
      if (Math.abs(dot(p.n, a) - p.d) > FLAT || Math.abs(dot(p.n, b) - p.d) > FLAT) continue;
      const side: V3 = [p.n[1] * u[2] - p.n[2] * u[1], p.n[2] * u[0] - p.n[0] * u[2], p.n[0] * u[1] - p.n[1] * u[0]];
      const mine = union([BESIDE, -BESIDE].flatMap((off) => crossings(p, a, b, u, side, off, L)));
      if (!mine.length) continue; // 평면은 같지만 이 선에는 닿지 않는다
      add(edges, p.material, mine);
      const on = (q: Plane) => reaches(q, a, b) && Math.abs(dot(q.n, a) - q.d) <= FLAT;
      const m = matesFor(p);
      const facing = m.facing.filter(on);
      const against = m.against.filter(on);
      const cover = (list: readonly Plane[], off: number) => union(list.flatMap((q) => crossings(q, a, b, u, side, off, L)));
      let hide = both(cover(facing, BESIDE), cover(facing, -BESIDE));
      if (!hide.length) continue;
      if (against.length) {
        // 같은 재료가 이 면에 붙어 튀어나온 자리(한쪽만 덮임)는 꺾이는 선이라 남긴다
        const [r, l] = [cover(against, BESIDE), cover(against, -BESIDE)];
        const foot = [...minus(r, l), ...minus(l, r)];
        hide = minus(hide, foot);
      }
      add(hides, p.material, hide);
      flat.push([p, hide]);
    }
    const kept = [...edges].flatMap(([k, v]) => minus(union(v), hides.get(k) ?? []));
    const gone = minus(union([...hides.values()].flat()), kept);
    const put = (to: number[], s: number, e: number) => {
      for (const t of [s, e]) for (let k = 0; k < 3; k++) to.push(a[k]! + u[k]! * t - (k === 2 ? z : 0));
    };
    if (hidden) {
      for (const [p, hide] of flat) {
        // 다른 것에 덮인 면(벽 속의 단열재)은 보이지 않으므로 메우지 않는다
        const side: V3 = [p.n[1] * u[2] - p.n[2] * u[1], p.n[2] * u[0] - p.n[0] * u[2], p.n[0] * u[1] - p.n[1] * u[0]];
        const over = matesFor(p).over.filter((q) => reaches(q, a, b) && Math.abs(dot(q.n, a) - q.d) <= FLAT);
        const under = (off: number) => union(over.flatMap((q) => crossings(q, a, b, u, side, off, L)));
        const buried = over.length ? both(under(BESIDE), under(-BESIDE)) : [];
        for (const [s, e] of minus(both(hide, gone), buried)) {
          put(hidden.segs, s, e);
          hidden.normals.push(p.n);
          hidden.materials.push(p.material);
        }
      }
    }
    for (const [s, e] of minus([[0, L]], gone)) {
      if (e - s < Math.min(TINY, L * 0.5)) continue;
      put(out, s, e);
    }
    return { out, hidden: hidden?.segs.length ? hidden : null };
  };
}

/** 삼각형이 이보다 많은 면만 칸으로 나눈다 */
const MANY = 12;
const CELL = 500;
/** 선분 근처의 삼각형들 (아홉 수씩). 같은 삼각형이 두 번 나올 수 있다 (구간을 합치므로 결과는 같다) */
function trisNear(q: Plane, a: V3, b: V3): readonly (readonly number[])[] {
  if (q.tris.length <= MANY * 9) return [q.tris];
  if (!q.cells) {
    const size = q.max.map((v, k) => v - q.min[k]!);
    const axis = size.indexOf(Math.max(...size));
    const from = q.min[axis]!;
    const lists: number[][] = Array.from({ length: Math.floor(size[axis]! / CELL) + 1 }, () => []);
    for (let i = 0; i < q.tris.length; i += 9) {
      const [x, y, z] = [q.tris[i + axis]!, q.tris[i + 3 + axis]!, q.tris[i + 6 + axis]!];
      for (let c = Math.floor((Math.min(x, y, z) - from) / CELL); c <= Math.floor((Math.max(x, y, z) - from) / CELL); c++) for (let k = 0; k < 9; k++) lists[c]!.push(q.tris[i + k]!);
    }
    q.cells = { axis, from, lists };
  }
  const { axis, from, lists } = q.cells;
  const lo = Math.max(0, Math.floor((Math.min(a[axis]!, b[axis]!) - REACH - from) / CELL));
  const hi = Math.min(lists.length - 1, Math.floor((Math.max(a[axis]!, b[axis]!) + REACH - from) / CELL));
  return hi - lo + 1 > lists.length / 2 ? [q.tris] : lists.slice(lo, hi + 1);
}

/** 선에서 side 쪽으로 off만큼 옮긴 줄이 삼각형들을 지나는 구간 */
function crossings(q: Plane, a: V3, b: V3, u: V3, side: V3, off: number, L: number): Span[] {
  const out: Span[] = [];
  const [ax, ay, az] = a;
  const [ux, uy, uz] = u;
  const [sx, sy, sz] = side;
  // 가장 많이 도는 곳이라 배열을 만들지 않고 셈한다. w = 줄에서의 거리, t = 줄 위의 자리
  for (const tris of trisNear(q, a, b)) for (let i = 0; i < tris.length; i += 9) {
    const x0 = tris[i]! - ax, y0 = tris[i + 1]! - ay, z0 = tris[i + 2]! - az;
    const x1 = tris[i + 3]! - ax, y1 = tris[i + 4]! - ay, z1 = tris[i + 5]! - az;
    const x2 = tris[i + 6]! - ax, y2 = tris[i + 7]! - ay, z2 = tris[i + 8]! - az;
    const w0 = x0 * sx + y0 * sy + z0 * sz - off;
    const w1 = x1 * sx + y1 * sy + z1 * sz - off;
    const w2 = x2 * sx + y2 * sy + z2 * sz - off;
    const p0 = w0 > 0, p1 = w1 > 0, p2 = w2 > 0;
    if (p0 === p1 && p1 === p2) continue;
    const t0 = x0 * ux + y0 * uy + z0 * uz;
    const t1 = x1 * ux + y1 * uy + z1 * uz;
    const t2 = x2 * ux + y2 * uy + z2 * uz;
    let lo = Infinity;
    let hi = -Infinity;
    if (p0 !== p1) {
      const x = t0 + ((t1 - t0) * w0) / (w0 - w1);
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    if (p1 !== p2) {
      const x = t1 + ((t2 - t1) * w1) / (w1 - w2);
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    if (p2 !== p0) {
      const x = t2 + ((t0 - t2) * w2) / (w2 - w0);
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    if (lo < 0) lo = 0;
    if (hi > L) hi = L;
    if (hi > lo) out.push([lo, hi]);
  }
  return out;
}

/** 겹치거나 거의 닿은 구간을 합친다 */
function union(list: Span[]): Span[] {
  const out: Span[] = [];
  for (const [s, e] of list.sort((p, q) => p[0] - q[0])) {
    const last = out.at(-1);
    if (last && s <= last[1] + TINY) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}
const both = (a: readonly Span[], b: readonly Span[]): Span[] => a.flatMap(([s, e]) => b.flatMap(([p, q]): Span[] => (Math.min(e, q) > Math.max(s, p) ? [[Math.max(s, p), Math.min(e, q)]] : [])));
const minus = (a: readonly Span[], b: readonly Span[]): Span[] => b.reduce<Span[]>((rest, [p, q]) => rest.flatMap(([s, e]): Span[] => (q <= s || p >= e ? [[s, e]] : ([[s, p], [q, e]] as Span[]).filter(([x, y]) => y - x > 1e-6))), a.map(([s, e]) => [s, e]));

// ───────── 잘린 면 ─────────
/** 요소 하나를 한 재료로 자른 윤곽 (여섯 수씩). whole = 닫힌 윤곽 전부, segs = 그릴 선 */
export interface CutLoop {
  readonly whole: ArrayLike<number>;
  readonly segs: ArrayLike<number>;
}

/**
 * 같은 재료의 잘린 윤곽들. n = 자르는 평면의 법선.
 * 선 양쪽을 덮은 요소의 수가 같으면(맞닿은 자리) 뺀다. 수가 다르면 바깥 윤곽이거나 겹친 부분의 테두리라 남긴다
 */
export function outlineOf(list: readonly CutLoop[], n: V3): number[] {
  const items = list.filter((x) => x.whole.length).map((x) => ({ ...x, box: boxOf(x.whole) })).sort((a, b) => a.box.min[0] - b.box.min[0]);
  const out: number[] = [];
  // x로 늘어놓고 겹치는 것만 본다. 폭이 가장 넓은 것만큼 앞에서부터
  const reach = Math.max(0, ...items.map((x) => x.box.max[0] - x.box.min[0])) + 1;
  let from = 0;
  for (const me of items) {
    while (items[from]!.box.min[0] < me.box.min[0] - reach) from++;
    const near: ArrayLike<number>[] = [];
    for (let j = from; j < items.length && items[j]!.box.min[0] <= me.box.max[0] + 1; j++) if (touching(items[j]!.box, me.box)) near.push(items[j]!.whole);
    if (near.length < 2) {
      for (let i = 0; i < me.segs.length; i++) out.push(me.segs[i]!);
      continue;
    }
    for (let i = 0; i < me.segs.length; i += 6) {
      const a: V3 = [me.segs[i]!, me.segs[i + 1]!, me.segs[i + 2]!];
      const b: V3 = [me.segs[i + 3]!, me.segs[i + 4]!, me.segs[i + 5]!];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (L < 1e-6) continue;
      const u: V3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L];
      const side: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const inside = (off: number) => near.map((w) => within(w, a, u, side, off, L)).filter((x) => x.length);
      for (const [s, e] of minus([[0, L]], evenly(inside(BESIDE), inside(-BESIDE), L))) if (e - s >= Math.min(TINY, L * 0.5)) for (const t of [s, e]) for (let k = 0; k < 3; k++) out.push(a[k]! + u[k]! * t);
    }
  }
  return out;
}

/** 양쪽을 덮은 수가 같고 0이 아닌 구간 */
function evenly(right: readonly Span[][], left: readonly Span[][], L: number): Span[] {
  if (!right.length || !left.length) return [];
  const at = [...new Set([0, L, ...[...right, ...left].flat(2)])].sort((p, q) => p - q);
  const count = (list: readonly Span[][], t: number) => list.filter((x) => x.some(([s, e]) => s < t && t < e)).length;
  const out: Span[] = [];
  for (let i = 1; i < at.length; i++) {
    const [s, e] = [at[i - 1]!, at[i]!];
    const n = count(right, (s + e) / 2);
    if (n && n === count(left, (s + e) / 2)) out.push([s, e]);
  }
  return union(out);
}

function boxOf(s: ArrayLike<number>): Box3 {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, s[i]!);
    max[i % 3] = Math.max(max[i % 3]!, s[i]!);
  }
  return { min: min as unknown as V3, max: max as unknown as V3 };
}

/** 옆으로 off만큼 옮긴 줄이 닫힌 윤곽의 안쪽을 지나는 구간 (지날 때마다 안팎이 바뀐다) */
function within(loop: ArrayLike<number>, a: V3, u: V3, side: V3, off: number, L: number): Span[] {
  const ts: number[] = [];
  for (let i = 0; i < loop.length; i += 6) {
    const p: V3 = [loop[i]! - a[0], loop[i + 1]! - a[1], loop[i + 2]! - a[2]];
    const q: V3 = [loop[i + 3]! - a[0], loop[i + 4]! - a[1], loop[i + 5]! - a[2]];
    const [w0, w1] = [dot(p, side) - off, dot(q, side) - off];
    if (w0 > 0 === w1 > 0) continue;
    const [t0, t1] = [dot(p, u), dot(q, u)];
    ts.push(t0 + ((t1 - t0) * w0) / (w0 - w1));
  }
  if (ts.length % 2) return []; // 닫히지 않은 윤곽
  ts.sort((x, y) => x - y);
  const out: Span[] = [];
  for (let i = 0; i < ts.length; i += 2) {
    const [s, e] = [Math.max(0, ts[i]!), Math.min(L, ts[i + 1]!)];
    if (e > s) out.push([s, e]);
  }
  return out;
}
