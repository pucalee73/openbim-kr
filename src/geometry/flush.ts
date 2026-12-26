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
}
export interface FlatFaces {
  readonly planes: readonly Plane[];
  readonly box: Box3;
}

/** 삼각형들을 평면마다 모은다. 재료가 없는 면은 비교하지 않는다. z = 메시의 높이 */
export function flatFaces(pos: ArrayLike<number>, index: ArrayLike<number> | null, cuts: readonly { readonly material: string | null; readonly start: number; readonly count: number }[], z: number): FlatFaces {
  const planes: Plane[] = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const c of cuts) {
    if (!c.material) continue;
    const mine: Plane[] = [];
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
      if (L < 1e-3) continue;
      const u: V3 = [n[0]! / L, n[1]! / L, n[2]! / L];
      const d = u[0] * p[0]! + u[1] * p[1]! + u[2] * p[2]!;
      let at = mine.find((q) => dot(q.n, u) > PARALLEL && Math.abs(q.n[0] * p[0]! + q.n[1] * p[1]! + q.n[2] * p[2]! - q.d) < FLAT);
      if (!at) mine.push((at = { material: c.material, n: u, d, tris: [] }));
      at.tris.push(...p);
    }
    planes.push(...mine);
  }
  return { planes, box: { min: min as unknown as V3, max: max as unknown as V3 } };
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

/** 선분들(여섯 수씩, 절대 좌표)에서 이어진 면 위의 부분을 뺀다. near = 맞닿거나 겹칠 수 있는 다른 요소들 */
export function withoutFlush(segs: ArrayLike<number>, z: number, own: FlatFaces, near: readonly FlatFaces[], hidden?: HiddenSeams): Float32Array {
  const out: number[] = [];
  const all = [own, ...near].flatMap((f) => f.planes);
  for (let i = 0; i < segs.length; i += 6) {
    const a: V3 = [segs[i]!, segs[i + 1]!, segs[i + 2]! + z];
    const b: V3 = [segs[i + 3]!, segs[i + 4]!, segs[i + 5]! + z];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (L < 1e-6) continue;
    const u: V3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L];
    // 한 선에 두 재료의 모서리가 겹쳐 있으면 누구의 것인지 알 수 없으므로 모두 숨을 때만 숨긴다
    const hides = new Map<string, Span[]>();
    const edges = new Map<string, Span[]>();
    const flat: [Plane, Span[]][] = [];
    const add = (to: Map<string, Span[]>, k: string, v: readonly Span[]) => v.length && to.set(k, [...(to.get(k) ?? []), ...v]);
    for (const p of own.planes) {
      if (Math.abs(dot(p.n, a) - p.d) > FLAT || Math.abs(dot(p.n, b) - p.d) > FLAT) continue;
      const side: V3 = [p.n[1] * u[2] - p.n[2] * u[1], p.n[2] * u[0] - p.n[0] * u[2], p.n[0] * u[1] - p.n[1] * u[0]];
      const mine = union([BESIDE, -BESIDE].flatMap((off) => crossings(p.tris, a, u, side, off, L)));
      if (!mine.length) continue; // 평면은 같지만 이 선에는 닿지 않는다
      add(edges, p.material, mine);
      const facing: Plane[] = [];
      const against: Plane[] = [];
      for (const q of all) {
        if (q.material !== p.material) continue;
        const c = dot(q.n, p.n);
        if (Math.abs(c) < PARALLEL || Math.abs(dot(q.n, a) - q.d) > FLAT) continue;
        (c > 0 ? facing : against).push(q);
      }
      const cover = (list: readonly Plane[], off: number) => union(list.flatMap((q) => crossings(q.tris, a, u, side, off, L)));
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
        const over = all.filter((q) => dot(q.n, p.n) < -PARALLEL && Math.abs(dot(q.n, a) - q.d) <= FLAT);
        const under = (off: number) => union(over.flatMap((q) => crossings(q.tris, a, u, side, off, L)));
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
  }
  return new Float32Array(out);
}

/** 선에서 side 쪽으로 off만큼 옮긴 줄이 삼각형들을 지나는 구간 */
function crossings(tris: readonly number[], a: V3, u: V3, side: V3, off: number, L: number): Span[] {
  const out: Span[] = [];
  for (let i = 0; i < tris.length; i += 9) {
    const w: number[] = [];
    const t: number[] = [];
    for (let k = 0; k < 3; k++) {
      const d: V3 = [tris[i + k * 3]! - a[0], tris[i + k * 3 + 1]! - a[1], tris[i + k * 3 + 2]! - a[2]];
      w.push(dot(d, side) - off);
      t.push(dot(d, u));
    }
    if ((w[0]! > 0 && w[1]! > 0 && w[2]! > 0) || (w[0]! <= 0 && w[1]! <= 0 && w[2]! <= 0)) continue;
    let [lo, hi] = [Infinity, -Infinity];
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      if (w[k]! > 0 === w[j]! > 0) continue;
      const x = t[k]! + ((t[j]! - t[k]!) * w[k]!) / (w[k]! - w[j]!);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    lo = Math.max(0, lo);
    hi = Math.min(L, hi);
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
