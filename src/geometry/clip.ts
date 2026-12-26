// 평면 도형 자르기 (Clipper): 바닥과 벽이 겹치는 부분을 가른다. 호는 잘게 나눈 선으로 다룬다.
import ClipperLib from 'clipper-lib';
import { profileHoleLoops, profileToLoop, tessellateLoop } from '../model/profile';
import type { Point2, Profile } from '../model/types';

/** 바깥 경계(반시계) + 구멍 */
export interface Region {
  readonly outer: readonly Point2[];
  readonly holes: readonly (readonly Point2[])[];
}

/** 정수 좌표 단위: 0.001 mm */
const SCALE = 1000;

const ringArea = (r: readonly Point2[]) => r.reduce((n, p, i) => n + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0) / 2;
const around = (r: readonly Point2[]) => r.reduce((n, p, i) => n + Math.hypot(r[(i + 1) % r.length]![0] - p[0], r[(i + 1) % r.length]![1] - p[1]), 0);
export const regionArea = (list: readonly Region[]): number => list.reduce((n, r) => n + Math.abs(ringArea(r.outer)) - r.holes.reduce((m, h) => m + Math.abs(ringArea(h)), 0), 0);

export function regionOf(p: Profile): Region {
  const xy = (l: readonly (readonly number[])[]): Point2[] => l.map((v) => [v[0]!, v[1]!]);
  return { outer: xy(tessellateLoop(profileToLoop(p))), holes: profileHoleLoops(p).map((h) => xy(tessellateLoop(h))) };
}
export const profileOf = (r: Region): Profile => ({ outer: [...r.outer], ...(r.holes.length ? { holes: r.holes.map((h) => ({ outer: [...h] })) } : {}) });

function run(op: 'ctIntersection' | 'ctDifference' | 'ctUnion', a: readonly Region[], b: readonly Region[]): Region[] {
  const o = a[0]?.outer[0];
  if (!o) return [];
  const path = (r: readonly Point2[], ccw: boolean) => {
    const p = r.map((v) => ({ X: Math.round((v[0] - o[0]) * SCALE), Y: Math.round((v[1] - o[1]) * SCALE) }));
    return ClipperLib.Clipper.Orientation(p) === ccw ? p : p.reverse();
  };
  const paths = (l: readonly Region[]) => l.flatMap((r) => [path(r.outer, true), ...r.holes.map((h) => path(h, false))]);
  const c = new ClipperLib.Clipper(ClipperLib.Clipper.ioStrictlySimple);
  c.AddPaths(paths(a), ClipperLib.PolyType.ptSubject, true);
  c.AddPaths(paths(b), ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  const nz = ClipperLib.PolyFillType.pftNonZero;
  c.Execute(ClipperLib.ClipType[op], tree, nz, nz);
  const back = (p: { X: number; Y: number }[]): Point2[] => p.map((v) => [v.X / SCALE + o[0], v.Y / SCALE + o[1]]);
  // 반올림으로 생긴 실 같은 조각은 버린다
  const real = (r: readonly Point2[]) => r.length > 2 && Math.abs(ringArea(r)) > 1 && Math.abs(ringArea(r)) / around(r) > 0.02;
  return ClipperLib.JS.PolyTreeToExPolygons(tree)
    .map((e) => ({ outer: back(e.outer), holes: e.holes.map(back).filter(real) }))
    .filter((r) => real(r.outer));
}

export const intersect = (a: readonly Region[], b: readonly Region[]): Region[] => run('ctIntersection', a, b);
export const subtract = (a: readonly Region[], b: readonly Region[]): Region[] => run('ctDifference', a, b);

/** 모두 합친다. 닿은 조각 사이의 반올림 실금은 메운다 */
export function unite(list: readonly Region[]): Region[] {
  return list.length ? run('ctUnion', list, []) : [];
}
