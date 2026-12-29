// 시작과 끝의 단면이 다른 스윕 (레빗의 스윕 블렌드) — 결정사항 2026-12-29 (11).
// 두 단면의 변을 하나씩 짝지어 두고, 경로 위의 자리마다 그 사이의 단면을 만든다. 커널은 그 단면들을 이어 솔리드로 만든다.
import { arcInfo, bulgeOf, profileToLoop, xy, type Loop } from '../model/profile';
import type { Path3D, Point2, Profile } from '../model/types';
import { arc3, edgeDirs, pathEdges, type PathEdge } from './path3d';
import { dot3, rotateDir, toWorld, type Frame, type Vec3 } from './workPlane';

/** 짝지은 변 하나: 시작 단면의 [시작점, 가운데 점]과 끝 단면의 것. 끝점은 다음 변의 시작점 */
interface Pair {
  readonly a: Point2;
  readonly am: Point2;
  readonly b: Point2;
  readonly bm: Point2;
}
/** 단면 하나의 변들: 가운데 점이 곧은 선 위면 직선 */
export interface SectionEdge {
  readonly p: Vec3;
  readonly m: Vec3;
  readonly q: Vec3;
  readonly straight: boolean;
}
/** 한 번에 잇는 구간 (경로의 변 하나). 직선은 단면 둘을 곧게, 호는 여러 단면을 매끄럽게 */
export interface BlendRun {
  readonly smooth: boolean;
  /** 자리마다: 바깥 경계와 구멍들 */
  readonly stations: readonly (readonly (readonly SectionEdge[])[])[];
}

const TAU = Math.PI * 2;
/** 호는 이 각도마다 나눈다. 꺾인 자리에서 늘어난 원(타원)도 거의 그대로 나온다 */
const PIECE = TAU / 16;
/** 휜 경로에서 단면을 놓는 간격 */
const STEP = Math.PI / 18;
const lerp = (a: Point2, b: Point2, t: number): Point2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** 닫힌 선 위의 점을 길이로 찾는다 */
class Walk {
  readonly at: number[] = [0];
  constructor(private readonly l: Loop) {
    l.forEach((v, i) => this.at.push(this.at[i]! + this.length(i)));
  }
  private seg(i: number): [Loop[number], Loop[number]] {
    return [this.l[i]!, this.l[(i + 1) % this.l.length]!];
  }
  private length(i: number): number {
    const [a, b] = this.seg(i);
    const bu = bulgeOf(a);
    if (!bu) return Math.hypot(b[0] - a[0], b[1] - a[1]);
    const c = arcInfo(a, b, bu);
    return Math.abs(c.sweep) * c.radius;
  }
  get total(): number {
    return this.at.at(-1)!;
  }
  /** s(0~1, 넘치면 돌아감) 자리의 점 */
  point(s: number): Point2 {
    const d = (((s % 1) + 1) % 1) * this.total;
    let i = this.l.length - 1;
    while (i > 0 && this.at[i]! > d + 1e-9) i--;
    const [a, b] = this.seg(i);
    const len = this.at[i + 1]! - this.at[i]!;
    const k = len ? Math.min(1, (d - this.at[i]!) / len) : 0;
    const bu = bulgeOf(a);
    if (!bu) return lerp(xy(a), xy(b), k);
    const c = arcInfo(a, b, bu);
    const th = c.startAngle + c.sweep * k;
    return [c.center[0] + c.radius * Math.cos(th), c.center[1] + c.radius * Math.sin(th)];
  }
  /** 꼭짓점들의 자리와, 호를 잘게 나누는 자리 */
  marks(): number[] {
    return this.l.flatMap((v, i) => {
      const [a, b] = this.seg(i);
      const bu = bulgeOf(a);
      const n = bu ? Math.max(1, Math.ceil(Math.abs(arcInfo(a, b, bu).sweep) / PIECE - 1e-6)) : 1;
      return Array.from({ length: n }, (_, k) => (this.at[i]! + ((this.at[i + 1]! - this.at[i]!) * k) / n) / this.total);
    });
  }
}

const center = (w: Walk): Point2 => {
  const n = 64;
  const s: [number, number] = [0, 0];
  for (let i = 0; i < n; i++) {
    const p = w.point(i / n);
    s[0] += p[0] / n;
    s[1] += p[1] / n;
  }
  return s;
};

/** 두 닫힌 선(반시계)의 변을 짝짓는다. 비틀림이 가장 적게 */
export function matchLoops(A: Loop, B: Loop): Pair[] {
  const [wa, wb] = [new Walk(A), new Walk(B)];
  const [ca, cb] = [center(wa), center(wb)];
  /** 가운데를 맞춘 거리의 제곱합 */
  const twist = (pairs: readonly (readonly [Point2, Point2])[]) => pairs.reduce((s, [p, q]) => s + (p[0] - ca[0] - q[0] + cb[0]) ** 2 + (p[1] - ca[1] - q[1] + cb[1]) ** 2, 0);
  /** 변마다의 [A의 구간, B의 구간] */
  let spans: [number, number, number, number][];
  const n = A.length;
  if (n === B.length && n > 2) {
    // 꼭짓점 수가 같으면 꼭짓점끼리
    let best = 0;
    let bd = Infinity;
    for (let k = 0; k < n; k++) {
      const d = twist(A.map((v, i) => [xy(v), xy(B[(i + k) % n]!)] as const));
      if (d < bd - 1e-6) [best, bd] = [k, d];
    }
    spans = A.map((_, i) => {
      const j = (i + best) % n;
      return [wa.at[i]! / wa.total, wa.at[i + 1]! / wa.total, wb.at[j]! / wb.total, wb.at[j + 1]! / wb.total];
    });
  } else {
    // 다르면 둘레의 비율로. 시작 자리는 비틀림이 가장 적은 곳
    const N = 72;
    const pa = Array.from({ length: N }, (_, i) => wa.point(i / N));
    let shift = 0;
    let bd = Infinity;
    for (let k = 0; k < N * 5; k++) {
      const s = k / (N * 5);
      const d = twist(pa.map((p, i) => [p, wb.point(i / N + s)] as const));
      if (d < bd - 1e-6) [shift, bd] = [s, d];
    }
    const cuts = [...wa.marks(), ...wb.marks().map((s) => (((s - shift) % 1) + 1) % 1)].sort((x, y) => x - y).filter((s, i, all) => !i || s - all[i - 1]! > 2e-3);
    if (cuts.length > 1 && cuts[0]! + 1 - cuts.at(-1)! <= 2e-3) cuts.pop();
    // 꼭짓점은 합쳐지지 않게 그 자리로 끌어당긴다
    const corner = (w: Walk, s: number): number => {
      const u = ((s % 1) + 1) % 1;
      const hit = w.at.map((d) => d / w.total).find((d) => Math.abs(d - u) < 2.5e-3 || Math.abs(d - u) > 1 - 2.5e-3);
      return hit === undefined ? s : s + (hit - u > 0.5 ? hit - u - 1 : hit - u < -0.5 ? hit - u + 1 : hit - u);
    };
    spans = cuts.map((s, i) => {
      const e = i + 1 < cuts.length ? cuts[i + 1]! : cuts[0]! + 1;
      return [corner(wa, s), corner(wa, e), corner(wb, s + shift), corner(wb, e + shift)];
    });
  }
  return spans.flatMap(([a0, a1, b0, b1]): Pair[] => {
    // 휜 변은 둘 다 같은 수로 나눈다
    const bend = (w: Walk, s: number, e: number): number => {
      const [p, m, q] = [w.point(s), w.point((s + e) / 2), w.point(e - 1e-12)];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const h = Math.hypot(m[0] - (p[0] + q[0]) / 2, m[1] - (p[1] + q[1]) / 2);
      return h < 1e-6 ? 0 : 4 * Math.atan2(2 * h, L || 1e-9);
    };
    const k = Math.max(1, Math.ceil(Math.max(bend(wa, a0, a1), bend(wb, b0, b1)) / PIECE - 1e-6));
    return Array.from({ length: k }, (_, i) => {
      const at = (w: Walk, s: number, e: number, x: number) => w.point(s + ((e - s) * x) / k);
      return { a: at(wa, a0, a1, i), am: at(wa, a0, a1, i + 0.5), b: at(wb, b0, b1, i), bm: at(wb, b0, b1, i + 0.5) };
    });
  });
}

/** 단면의 경계들(바깥, 구멍들)을 짝짓는다. 구멍의 수가 다르면 null */
export function matchProfiles(start: Profile, end: Profile): Pair[][] | null {
  const holes = (p: Profile) => (p.holes ?? []).map(profileToLoop);
  const [ha, hb] = [holes(start), holes(end)];
  if (ha.length !== hb.length) return null;
  const left = [...hb];
  const c = (l: Loop) => center(new Walk(l));
  const out = [matchLoops(profileToLoop(start), profileToLoop(end))];
  for (const h of ha) {
    const p = c(h);
    left.sort((x, y) => Math.hypot(c(x)[0] - p[0], c(x)[1] - p[1]) - Math.hypot(c(y)[0] - p[0], c(y)[1] - p[1]));
    out.push(matchLoops(h, left.shift()!));
  }
  return out;
}

interface Station {
  readonly o: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  /** 진행 방향 */
  readonly t: Vec3;
  /** 경로에서의 자리 (0~1) */
  readonly s: number;
  /** 꺾인 자리면 마이터 면의 법선 */
  readonly miter?: Vec3;
}

function section(pairs: readonly Pair[], st: Station): SectionEdge[] {
  const place = (p: Point2): Vec3 => {
    const q = toWorld({ o: st.o, u: st.u, v: st.v, w: st.t }, p);
    if (!st.miter) return q;
    const k = dot3([st.o[0] - q[0], st.o[1] - q[1], st.o[2] - q[2]], st.miter) / dot3(st.t, st.miter);
    return [q[0] + st.t[0] * k, q[1] + st.t[1] * k, q[2] + st.t[2] * k];
  };
  const pts = pairs.map((x) => lerp(x.a, x.b, st.s));
  const at = pts.map(place);
  return pairs.map((x, i) => {
    const m = lerp(x.am, x.bm, st.s);
    const [p, q] = [pts[i]!, pts[(i + 1) % pts.length]!];
    return { p: at[i]!, m: place(m), q: at[(i + 1) % at.length]!, straight: Math.hypot(m[0] - (p[0] + q[0]) / 2, m[1] - (p[1] + q[1]) / 2) < 1e-3 };
  });
}

/**
 * 경로를 따라 단면이 바뀌는 구간들. dirs를 주면 변마다의 단면 방향으로 쓴다(면에 그린 경로), 없으면 늘 똑바로 선다(3D 경로).
 * 닫힌 경로나 구멍의 수가 다른 단면은 만들 수 없다(null).
 */
export function blendRuns(path: Path3D, start: Profile, end: Profile, dirs: readonly (readonly [Pick<Frame, 'u' | 'v'>, Pick<Frame, 'u' | 'v'>])[] | null = null): BlendRun[] | null {
  if (path.closed) return null;
  const pairs = matchProfiles(start, end);
  if (!pairs) return null;
  const edges = pathEdges(path);
  const d = dirs ?? edgeDirs(edges, false);
  const lens = edges.map((e) => (e.m ? arcLen(e) : Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2])));
  const total = lens.reduce((x, y) => x + y, 0);
  /** 변 i와 다음 변 사이가 꺾였으면 마이터 면의 법선 */
  const miter = (i: number): Vec3 | undefined => {
    const [e, f] = [edges[i], edges[i + 1]];
    if (!e || !f || dot3(e.t1, f.t0) > Math.cos((0.05 * Math.PI) / 180)) return undefined;
    return [e.t1[0] + f.t0[0], e.t1[1] + f.t0[1], e.t1[2] + f.t0[2]];
  };
  let done = 0;
  return edges.map((e, i): BlendRun => {
    const [s0, s1] = [done / total, (done + lens[i]!) / total];
    done += lens[i]!;
    const [m0, m1] = [i ? miter(i - 1) : undefined, miter(i)];
    const list: Station[] = [];
    if (!e.m) {
      list.push({ o: e.a, ...d[i]![0], t: e.t0, s: s0, ...(m0 ? { miter: m0 } : {}) }, { o: e.b, ...d[i]![1], t: e.t1, s: s1, ...(m1 ? { miter: m1 } : {}) });
    } else {
      const { c, n, ang } = arc3(e.a, e.m, e.b);
      const k = Math.max(3, Math.ceil(ang / STEP));
      const r: Vec3 = [e.a[0] - c[0], e.a[1] - c[1], e.a[2] - c[2]];
      for (let j = 0; j <= k; j++) {
        const th = (ang * j) / k;
        const q = rotateDir(r, n, th);
        const cut = j === 0 ? m0 : j === k ? m1 : undefined;
        list.push({ o: j === k ? e.b : [c[0] + q[0], c[1] + q[1], c[2] + q[2]], u: rotateDir(d[i]![0].u, n, th), v: rotateDir(d[i]![0].v, n, th), t: rotateDir(e.t0, n, th), s: s0 + ((s1 - s0) * j) / k, ...(cut ? { miter: cut } : {}) });
      }
    }
    return { smooth: !!e.m, stations: list.map((st) => pairs.map((p) => section(p, st))) };
  });
}

function arcLen(e: PathEdge): number {
  const { c, ang } = arc3(e.a, e.m!, e.b);
  return Math.hypot(e.a[0] - c[0], e.a[1] - c[1], e.a[2] - c[2]) * ang;
}

/** 경로 끝의 단면을 그리는 면 (시작 면과 같은 규칙: 뒤에서 앞을 보는 쪽이 w) */
export function endFrame(path: Path3D, dirs: readonly (readonly [Pick<Frame, 'u' | 'v'>, Pick<Frame, 'u' | 'v'>])[] | null = null): Frame {
  const edges = pathEdges(path);
  const e = edges.at(-1)!;
  const d = (dirs ?? edgeDirs(edges, !!path.closed)).at(-1)![1];
  return { o: e.b, u: d.u, v: d.v, w: [-e.t1[0], -e.t1[1], -e.t1[2]] };
}
