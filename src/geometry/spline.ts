// 스케치의 스플라인 (결정사항 2026-12-28 (11)): 찍은 점을 모두 지나는 3차 곡선(가중치가 같은 NURBS, 곡률까지 이어짐).
// 저장하는 것은 지나는 점뿐이고, 형상은 허용 오차 안에서 서로 접하는 호의 연속으로 바꿔 계산한다. 그래서 면적·불리언·IFC는 호를 다루는 코드를 그대로 쓴다.
type P = readonly [number, number];
/** 호의 연속: 점마다 다음 점까지의 벌지(0 = 직선). 마지막 점의 벌지는 0 */
export type ArcRun = readonly (readonly [number, number, number])[];

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const len = (v: P) => Math.hypot(v[0], v[1]);
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];

/** 곡선 조각: 양 끝과 (매개변수 구간 길이를 곱한) 접선 */
interface Piece {
  readonly p: P;
  readonly q: P;
  readonly u: P;
  readonly v: P;
}

/** 점들을 지나는 스플라인의 조각들. 매개변수는 거리의 제곱근(점 간격이 고르지 않아도 고리가 잘 안 생김). 열린 곡선의 양 끝은 곡률 0 */
export function splinePieces(pts: readonly P[], closed: boolean): Piece[] {
  const n = pts.length;
  const count = closed ? n : n - 1;
  const h: number[] = [];
  const d: P[] = [];
  for (let i = 0; i < count; i++) {
    const s = sub(pts[(i + 1) % n]!, pts[i]!);
    h.push(Math.sqrt(len(s)) || 1);
    d.push([s[0] / h[i]!, s[1] / h[i]!]);
  }
  // 점마다의 접선 m: 곡률이 이어지는 조건. 대각 성분이 다른 성분의 합의 두 배라 반복 계산이 빠르게 모인다
  const m: P[] = pts.map((_, i) => d[Math.min(i, count - 1)]!);
  for (let step = 0; step < 60; step++) {
    let change = 0;
    for (let i = 0; i < n; i++) {
      let next: P;
      if (!closed && i === 0) next = [(3 * d[0]![0] - m[1]![0]) / 2, (3 * d[0]![1] - m[1]![1]) / 2];
      else if (!closed && i === n - 1) next = [(3 * d[count - 1]![0] - m[n - 2]![0]) / 2, (3 * d[count - 1]![1] - m[n - 2]![1]) / 2];
      else {
        const a = (i - 1 + n) % n;
        const [ha, hb] = [h[a]!, h[i]!];
        const at = (k: 0 | 1) => (3 * (hb * d[a]![k] + ha * d[i]![k]) - hb * m[a]![k] - ha * m[(i + 1) % n]![k]) / (2 * (ha + hb));
        next = [at(0), at(1)];
      }
      change = Math.max(change, Math.abs(next[0] - m[i]![0]) + Math.abs(next[1] - m[i]![1]));
      m[i] = next;
    }
    if (change < 1e-11) break;
  }
  return Array.from({ length: count }, (_, i) => {
    const j = (i + 1) % n;
    return { p: pts[i]!, q: pts[j]!, u: [m[i]![0] * h[i]!, m[i]![1] * h[i]!], v: [m[j]![0] * h[i]!, m[j]![1] * h[i]!] };
  });
}

function pointAt(c: Piece, t: number): P {
  const s = 1 - t;
  const [a, b, e, f] = [s * s * (1 + 2 * t), t * s * s, t * t * (3 - 2 * t), -t * t * s];
  return [a * c.p[0] + b * c.u[0] + e * c.q[0] + f * c.v[0], a * c.p[1] + b * c.u[1] + e * c.q[1] + f * c.v[1]];
}
function slopeAt(c: Piece, t: number): P {
  const [a, b, f] = [6 * t * (t - 1), (1 - t) * (1 - 3 * t), t * (3 * t - 2)];
  return [a * (c.p[0] - c.q[0]) + b * c.u[0] + f * c.v[0], a * (c.p[1] - c.q[1]) + b * c.u[1] + f * c.v[1]];
}

/** 방향 t로 출발해 e에서 끝나는 호의 벌지 */
function leave(s: P, t: P, e: P): number {
  const c = sub(e, s);
  const half = Math.atan2(cross(t, c), dot(t, c));
  const b = Math.tan(half / 2);
  // 볼록한 높이가 0.005 mm도 안 되면 직선 (반지름이 터무니없이 큰 호를 만들지 않게)
  return Math.abs(b) * len(c) < 0.01 ? 0 : b;
}

/** 점과 호(또는 선분) 사이의 거리. 점이 호의 범위 가까이에 있다고 본다 */
function off(a: P, b: P, bulge: number, p: P): number {
  const c = sub(b, a);
  const L = len(c);
  if (L < 1e-12) return len(sub(p, a));
  const side = cross(c, sub(p, a)) / L;
  if (!bulge) return Math.abs(side);
  // 현의 가운데를 원점으로: 호의 볼록한 쪽은 벌지의 부호로 정해진다 (+면 진행 방향의 오른쪽)
  const r = (L * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
  const k = (L * (1 - bulge * bulge)) / (4 * bulge);
  const center: P = [(a[0] + b[0]) / 2 - (c[1] / L) * k, (a[1] + b[1]) / 2 + (c[0] / L) * k];
  return Math.abs(len(sub(p, center)) - r);
}

/** 조각의 [t0, t1]을 접하는 호 둘로. 오차가 크면 반으로 나눠 되풀이 */
function fit(c: Piece, t0: number, t1: number, tol: number, depth: number, out: [number, number, number][]): void {
  const [a, b] = [pointAt(c, t0), pointAt(c, t1)];
  const [da, db] = [slopeAt(c, t0), slopeAt(c, t1)];
  const [la, lb] = [len(da), len(db)];
  const chord = sub(b, a);
  if (len(chord) < 1e-9) return;
  const ta: P = la > 1e-12 ? [da[0] / la, da[1] / la] : [chord[0] / len(chord), chord[1] / len(chord)];
  const tb: P = lb > 1e-12 ? [db[0] / lb, db[1] / lb] : [chord[0] / len(chord), chord[1] / len(chord)];
  // 두 호의 접선 길이를 같게 둔 이음점
  const s: P = [ta[0] + tb[0], ta[1] + tb[1]];
  const A = 2 * (1 - dot(ta, tb));
  const vs = dot(chord, s);
  const L2 = dot(chord, chord);
  const k = A < 1e-12 ? (Math.abs(vs) < 1e-12 ? 0 : L2 / (2 * vs)) : (Math.sqrt(vs * vs + A * L2) - vs) / A;
  const deep = depth >= 12;
  if (k > 0 && k < 4 * len(chord)) {
    const j: P = [(a[0] + b[0] + k * (ta[0] - tb[0])) / 2, (a[1] + b[1] + k * (ta[1] - tb[1])) / 2];
    const b1 = leave(a, ta, j);
    const b2 = -leave(b, [-tb[0], -tb[1]], j);
    let worst = 0;
    for (let i = 1; i < 8; i++) {
      const p = pointAt(c, t0 + ((t1 - t0) * i) / 8);
      const first = dot(sub(p, j), chord) < 0;
      worst = Math.max(worst, first ? off(a, j, b1, p) : off(j, b, b2, p));
    }
    if ((worst <= tol && Math.abs(b1) < 0.6 && Math.abs(b2) < 0.6) || deep) {
      out.push([a[0], a[1], b1], [j[0], j[1], b2]);
      return;
    }
  } else if (deep) {
    out.push([a[0], a[1], 0]);
    return;
  }
  const mid = (t0 + t1) / 2;
  fit(c, t0, mid, tol, depth + 1, out);
  fit(c, mid, t1, tol, depth + 1, out);
}

/** 곡선과 호 사이의 허용 오차 (mm). 손잡이처럼 작은 것은 크기에 맞춰 더 촘촘하게 */
export const splineTolerance = (pts: readonly P[]): number => {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += len(sub(pts[i]!, pts[i - 1]!));
  return Math.min(0.1, L / 2000);
};

/** 점들을 지나는 스플라인 → 접하는 호의 연속. 첫 점과 마지막 점은 준 그대로 (닫힌 곡선은 마지막 점 = 첫 점) */
export function splineArcs(pts: readonly P[], closed: boolean): ArcRun {
  const tol = splineTolerance(pts);
  const out: [number, number, number][] = [];
  for (const c of splinePieces(pts, closed)) fit(c, 0, 1, tol, 0, out);
  const end = closed ? pts[0]! : pts[pts.length - 1]!;
  out.push([end[0], end[1], 0]);
  return out;
}

/** 점 p에 가장 가까운 곡선 위의 자리: 몇 번째 조각인가와 그 점 */
export function nearestOnSpline(pts: readonly P[], closed: boolean, p: P): { piece: number; at: P } {
  let best = { piece: 0, at: pts[0]!, d: Infinity };
  splinePieces(pts, closed).forEach((c, piece) => {
    let t = 0;
    let d = Infinity;
    for (let i = 0; i <= 32; i++) {
      const x = len(sub(pointAt(c, i / 32), p));
      if (x < d) [t, d] = [i / 32, x];
    }
    for (let w = 1 / 32; w > 1e-7; w /= 2) {
      for (const u of [t - w, t + w]) {
        if (u < 0 || u > 1) continue;
        const x = len(sub(pointAt(c, u), p));
        if (x < d) [t, d] = [u, x];
      }
    }
    if (d < best.d) best = { piece, at: pointAt(c, t), d };
  });
  return { piece: best.piece, at: best.at };
}
