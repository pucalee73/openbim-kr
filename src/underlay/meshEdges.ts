// 삼각형 메시에서 모서리 되살리기: 꺾인 모서리만 남기고, 이어진 짧은 선은 곧으면 직선 하나로, 원 위에 있으면 원호로 묶는다.
// 메시로만 나오는 형식(IFC, OBJ, STL …)에서도 선 선택이 도면처럼 되게 하기 위함.
import type { Vec3 } from '../geometry/workPlane';

export interface FoundEdge {
  /** 점 둘 = 직선, 셋 = 원호(시작, 중간, 끝) */
  readonly pts: readonly Vec3[];
  /** 원 하나를 이루는 두 호는 같은 번호. 없으면 -1 */
  readonly group: number;
}

const SMOOTH = Math.cos((22 * Math.PI) / 180);
/** 이보다 많이 꺾이면 원호의 조각으로 보지 않는다 (팔각기둥은 그대로 팔각형) */
const ARC_TURN = Math.cos((35 * Math.PI) / 180);

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** pos: 좌표, idx: 삼각형의 정점 번호. weld: 같은 점으로 볼 거리. raw를 주면 되살리기 전의 선분들도 담는다 (면과 꼭 맞게 그릴 때) */
export function meshEdges(pos: ArrayLike<number>, idx: ArrayLike<number>, weld: number, raw?: number[]): FoundEdge[] {
  // 1. 같은 자리의 정점을 하나로
  const ids = new Map<string, number>();
  const P: Vec3[] = [];
  const of = new Int32Array(pos.length / 3);
  for (let i = 0; i < of.length; i++) {
    const p: Vec3 = [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
    const k = `${Math.round(p[0] / weld)},${Math.round(p[1] / weld)},${Math.round(p[2] / weld)}`;
    let id = ids.get(k);
    if (id === undefined) {
      id = P.length;
      ids.set(k, id);
      P.push(p);
    }
    of[i] = id;
  }
  // 2. 변마다 만나는 면들의 법선
  const n = P.length;
  const E = new Map<number, Vec3[]>();
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const v = [of[idx[t]!]!, of[idx[t + 1]!]!, of[idx[t + 2]!]!] as const;
    const c = cross(sub(P[v[1]]!, P[v[0]]!), sub(P[v[2]]!, P[v[0]]!));
    const l = len(c);
    if (v[0] === v[1] || v[1] === v[2] || v[2] === v[0] || !(l > 0)) continue;
    const nn: Vec3 = [c[0] / l, c[1] / l, c[2] / l];
    for (const [a, b] of [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]] as const) {
      const k = a < b ? a * n + b : b * n + a;
      const f = E.get(k);
      if (f) f.push(nn);
      else E.set(k, [nn]);
    }
  }
  // 3. 꺾였거나 한쪽이 빈 변만
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    const l = adj.get(a);
    if (l) l.push(b);
    else adj.set(a, [b]);
  };
  for (const [k, f] of E) {
    if (f.length > 1 && f.every((x) => Math.abs(dot(x, f[0]!)) > SMOOTH)) continue;
    const b = k % n;
    const a = (k - b) / n;
    link(a, b);
    link(b, a);
    raw?.push(...P[a]!, ...P[b]!);
  }
  // 4. 갈림길 사이의 이어진 선 → 직선·원호로 나누기
  const out: FoundEdge[] = [];
  const used = new Set<number>();
  const key = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
  const groups = { n: 0 };
  const walk = (a: number, b: number): number[] => {
    const c = [a, b];
    used.add(key(a, b));
    for (;;) {
      const [p, q] = [c.at(-2)!, c.at(-1)!];
      const nx = adj.get(q)!;
      if (q === a || nx.length !== 2) return c;
      const r = nx[0] === p ? nx[1]! : nx[0]!;
      if (used.has(key(q, r))) return c;
      used.add(key(q, r));
      c.push(r);
    }
  };
  for (const [a, nx] of adj) if (nx.length !== 2) for (const b of nx) if (!used.has(key(a, b))) pathEdges(walk(a, b).map((i) => P[i]!), weld, groups, out);
  for (const [a, nx] of adj) for (const b of nx) if (!used.has(key(a, b))) pathEdges(walk(a, b).map((i) => P[i]!), weld, groups, out); // 갈림길 없는 고리
  return out;
}

/** 이어진 점들 → 직선·원호. 처음과 끝이 같으면 고리 */
export function pathEdges(path: readonly Vec3[], weld: number, groups: { n: number }, out: FoundEdge[]): void {
  let pts = path.filter((p, i) => !i || len(sub(p, path[i - 1]!)) > weld * 0.01);
  if (pts.length < 2) return;
  const closed = pts.length > 3 && len(sub(pts[0]!, pts.at(-1)!)) <= weld;
  if (closed) {
    // 원 하나인가, 아니면 꺾인 자리를 시작으로
    const m = pts.length - 1;
    const h = m >> 1;
    if (m >= 8 && onCircle(pts, 0, m, weld) && isArc(pts[0]!, pts[h >> 1]!, pts[h]!) && isArc(pts[h]!, pts[h + ((m - h) >> 1)]!, pts[0]!)) {
      const g = groups.n++;
      out.push({ pts: [pts[0]!, pts[h >> 1]!, pts[h]!], group: g }, { pts: [pts[h]!, pts[h + ((m - h) >> 1)]!, pts[0]!], group: g });
      return;
    }
    const turn = (i: number) => dot(sub(pts[i]!, pts[(i + m - 1) % m]!), sub(pts[(i + 1) % m]!, pts[i]!)) / (len(sub(pts[i]!, pts[(i + m - 1) % m]!)) * len(sub(pts[(i + 1) % m]!, pts[i]!)));
    let s = 0;
    for (let i = 1; i < m; i++) if (turn(i) < turn(s)) s = i;
    pts = [...pts.slice(s, m), ...pts.slice(0, s), pts[s]!];
  }
  let i = 0;
  while (i < pts.length - 1) {
    // 곧은 구간
    let j = i + 1;
    while (j + 1 < pts.length && straight(pts, i, j + 1, weld)) j++;
    // 원호 구간 (조각 셋 이상)
    let k = i + 3;
    if (k < pts.length && onCircle(pts, i, k, weld)) {
      while (k + 1 < pts.length && onCircle(pts, i, k + 1, weld)) k++;
      if (len(sub(pts[k]!, pts[i]!)) < weld * 4) k = i + ((k - i) >> 1); // 한 바퀴 돈 것은 둘로
      // 아주 작은 원은 반으로 나눠도 양 끝이나 가운데가 겹칠 수 있다: 그러면 호를 정할 수 없어 곧은 선으로
      if (k > j && isArc(pts[i]!, pts[(i + k) >> 1]!, pts[k]!)) {
        out.push({ pts: [pts[i]!, pts[(i + k) >> 1]!, pts[k]!], group: -1 });
        i = k;
        continue;
      }
    }
    out.push({ pts: [pts[i]!, pts[j]!], group: -1 });
    i = j;
  }
}

/** 세 점이 호를 정하는가 (겹치거나 한 줄이 아닌가) */
function isArc(a: Vec3, m: Vec3, b: Vec3): boolean {
  const [u, v] = [sub(m, a), sub(b, a)];
  return len(cross(u, v)) > 5e-3 * len(u) * len(v) && len(u) * len(v) > 0;
}

function straight(p: readonly Vec3[], i: number, j: number, tol: number): boolean {
  const d = sub(p[j]!, p[i]!);
  const L = len(d);
  if (!(L > 0)) return false;
  for (let k = i + 1; k < j; k++) {
    const e = sub(p[k]!, p[i]!);
    if (len(cross(e, d)) / L > tol || dot(e, d) < 0) return false;
  }
  return true;
}

/** p[i..j]가 한 원 위의 고른 조각들인가 */
function onCircle(p: readonly Vec3[], i: number, j: number, tol: number): boolean {
  let lo = Infinity;
  let hi = 0;
  for (let k = i; k < j; k++) {
    const d = sub(p[k + 1]!, p[k]!);
    const l = len(d);
    lo = Math.min(lo, l);
    hi = Math.max(hi, l);
    if (k > i) {
      const e = sub(p[k]!, p[k - 1]!);
      if (dot(d, e) / (l * len(e)) < ARC_TURN) return false;
    }
  }
  // 양 끝 조각은 잘려 짧을 수 있지만 길이가 너무 다르면 원호가 아니다
  if (hi > lo * 3 && j - i < 6) return false;
  // 원 하나로 닫히면 세 점을 고르게 잡는다
  const m = j - i;
  const [a, b, c] = [p[i]!, p[i + Math.floor(m / 3)]!, p[i + Math.floor((2 * m) / 3)]!];
  const [u, v] = [sub(b, a), sub(c, a)];
  const w = cross(u, v);
  const w2 = dot(w, w);
  const [uu, vv] = [dot(u, u), dot(v, v)];
  if (!(w2 > 1e-10 * uu * vv)) return false; // 거의 곧음
  const q = cross([uu * v[0] - vv * u[0], uu * v[1] - vv * u[1], uu * v[2] - vv * u[2]], w);
  const o: Vec3 = [a[0] + q[0] / (2 * w2), a[1] + q[1] / (2 * w2), a[2] + q[2] / (2 * w2)];
  const r = len(sub(a, o));
  const wl = Math.sqrt(w2);
  const eps = Math.max(tol * 2, r * 1e-3);
  for (let k = i; k <= j; k++) {
    const d = sub(p[k]!, o);
    if (Math.abs(len(d) - r) > eps || Math.abs(dot(d, w)) / wl > eps) return false;
  }
  return true;
}
