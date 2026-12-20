// 2D 다각형 계산 (mm). 계산 중간값은 반올림하지 않는다.
import type { Point2 } from './types';

/** 부호 있는 면적: 반시계 방향이면 양수 (mm²) */
export function signedArea(points: readonly Point2[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** 길이 허용 오차 (mm). 입력 정밀도 0.01 mm보다 충분히 작게 */
export const LENGTH_EPS = 1e-6;

const cross = (o: Point2, a: Point2, b: Point2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function onSegment(p: Point2, a: Point2, b: Point2): boolean {
  return (
    Math.min(a[0], b[0]) - LENGTH_EPS <= p[0] &&
    p[0] <= Math.max(a[0], b[0]) + LENGTH_EPS &&
    Math.min(a[1], b[1]) - LENGTH_EPS <= p[1] &&
    p[1] <= Math.max(a[1], b[1]) + LENGTH_EPS
  );
}

/** 두 선분이 닿거나 교차하는가 (끝점 접촉 포함) */
function segmentsTouch(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > LENGTH_EPS && d2 < -LENGTH_EPS) || (d1 < -LENGTH_EPS && d2 > LENGTH_EPS)) &&
      ((d3 > LENGTH_EPS && d4 < -LENGTH_EPS) || (d3 < -LENGTH_EPS && d4 > LENGTH_EPS))) {
    return true;
  }
  return (
    (Math.abs(d1) <= LENGTH_EPS && onSegment(a, c, d)) ||
    (Math.abs(d2) <= LENGTH_EPS && onSegment(b, c, d)) ||
    (Math.abs(d3) <= LENGTH_EPS && onSegment(c, a, b)) ||
    (Math.abs(d4) <= LENGTH_EPS && onSegment(d, a, b))
  );
}

/**
 * 단순 다각형(자기 교차 없음, 중복 점 없음)인지 검사. O(n²) — 스케치 규모에서는 충분하다.
 * 이웃한 변은 공유 꼭짓점 외에 겹치지 않아야 하고, 이웃하지 않은 변은 전혀 닿지 않아야 한다.
 */
export function isSimplePolygon(points: readonly Point2[]): boolean {
  const n = points.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= LENGTH_EPS) return false; // 중복 점
  }
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      const c = points[j]!;
      const d = points[(j + 1) % n]!;
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (adjacent) {
        // 이웃 변: 되접힘(한 직선 위에서 반대로 겹침) 검사
        const shared = j === i + 1 ? b : a;
        const p = j === i + 1 ? a : b;
        const q = j === i + 1 ? d : c;
        if (Math.abs(cross(shared, p, q)) <= LENGTH_EPS) {
          const dot = (p[0] - shared[0]) * (q[0] - shared[0]) + (p[1] - shared[1]) * (q[1] - shared[1]);
          if (dot > 0) return false;
        }
        continue;
      }
      if (segmentsTouch(a, b, c, d)) return false;
    }
  }
  return true;
}

/** 점이 다각형 안에 있는가 (경계 위는 정하지 않음 — 닿음 검사와 같이 쓴다) */
export function pointInPolygon(p: Point2, poly: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** 두 다각형의 변이 어디서든 닿거나 교차하는가 */
export function polygonsTouch(P: readonly Point2[], Q: readonly Point2[]): boolean {
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % P.length]!;
    for (let j = 0; j < Q.length; j++) if (segmentsTouch(a, b, Q[j]!, Q[(j + 1) % Q.length]!)) return true;
  }
  return false;
}

/** 다각형 Q가 P 안에 완전히 들어가는가 (닿지 않고) */
export const polygonInside = (Q: readonly Point2[], P: readonly Point2[]): boolean => !polygonsTouch(P, Q) && pointInPolygon(Q[0]!, P);
