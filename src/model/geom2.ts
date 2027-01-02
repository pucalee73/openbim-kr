// 평면 기하의 작은 도우미: 실과 면적선이 함께 쓴다
import type { Region } from '../geometry/clip';
import type { Point2 } from './types';

export type Segment = readonly [Point2, Point2];

export const sub = (a: Point2, b: Point2): Point2 => [a[0] - b[0], a[1] - b[1]];
export const along = (p: Point2, d: Point2, k: number): Point2 => [p[0] + d[0] * k, p[1] + d[1] * k];
export const dotOf = (a: Point2, b: Point2): number => a[0] * b[0] + a[1] * b[1];
export const crossOf = (a: Point2, b: Point2): number => a[0] * b[1] - a[1] * b[0];
export const gap = (a: Point2, b: Point2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const unitOf = (a: Point2, b: Point2): Point2 => ((L) => [(b[0] - a[0]) / L, (b[1] - a[1]) / L] as const)(gap(a, b) || 1);

export const inRing = (ring: readonly Point2[], p: Point2) =>
  ring.reduce((c, a, i) => ((b) => (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !c : c))(ring[(i + 1) % ring.length]!), false);
export const inRegion = (r: Region, p: Point2): boolean => inRing(r.outer, p) && !r.holes.some((h) => inRing(h, p));

export const signed = (r: readonly Point2[]) => r.reduce((n, p, i) => n + crossOf(p, r[(i + 1) % r.length]!), 0);
/** 한 줄로 이어진 점과 겹친 점을 뺀 고리 */
const tidy = (ring: readonly Point2[]): Point2[] => {
  const pts = ring.filter((p, i) => gap(p, ring[(i + 1) % ring.length]!) > 0.05);
  return pts.filter((p, i) => {
    const [a, b] = [pts[(i + pts.length - 1) % pts.length]!, pts[(i + 1) % pts.length]!];
    return Math.abs(crossOf(unitOf(a, p), sub(b, p))) > 0.02;
  });
};
/** 도형의 고리들: 안이 늘 진행 방향의 왼쪽 (바깥은 반시계, 구멍은 시계) */
export const ringsOf = (r: Region): Point2[][] => [r.outer, ...r.holes].map((x, i) => ((t) => (signed(t) > 0 === (i === 0) ? t : t.reverse()))(tidy(x)));
