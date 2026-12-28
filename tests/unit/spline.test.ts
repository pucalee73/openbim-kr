import { OcctKernel } from 'occt-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { deleteEdges, pushEdgeBy, transformEdges } from '../../src/geometry/sketchEdges';
import { joinOpens, offsetCurve } from '../../src/geometry/sketch2d';
import { nearestOnSpline, splineArcs, splinePieces, splineTolerance } from '../../src/geometry/spline';
import { arcInfo, checkProfile, isSimpleLoop, loopArea, loopToProfile, normalizeProfile, plainProfile, profileArea, profileToLoop, profileToSketch, reverseLoop, reverseRing, splineOf, transformProfile, withSpline, type Loop } from '../../src/model/profile';
import type { Point2 } from '../../src/model/types';
import { cleanLoop, closeSpline, EMPTY_SKETCH, endChain, finishCommand } from '../../src/ui/sketch/sketchState';

/** 조각 위의 점 (3차 에르미트) */
const at = (c: ReturnType<typeof splinePieces>[0], t: number): Point2 => {
  const s = 1 - t;
  const w = [s * s * (1 + 2 * t), t * s * s, t * t * (3 - 2 * t), -t * t * s];
  return [0, 1].map((k) => w[0]! * c.p[k]! + w[1]! * c.u[k]! + w[2]! * c.q[k]! + w[3]! * c.v[k]!) as unknown as Point2;
};
const toRun = (run: ReturnType<typeof splineArcs>, p: Point2): number => {
  let best = Infinity;
  for (let i = 0; i < run.length - 1; i++) {
    const [a, b] = [run[i]!, run[i + 1]!];
    const bu = a[2];
    if (bu) {
      const g = arcInfo([a[0], a[1]], [b[0], b[1]], bu);
      let d = (Math.atan2(p[1] - g.center[1], p[0] - g.center[0]) - g.startAngle) * Math.sign(g.sweep);
      d = ((d % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (d <= Math.abs(g.sweep) + 1e-6) best = Math.min(best, Math.abs(Math.hypot(p[0] - g.center[0], p[1] - g.center[1]) - g.radius));
    }
    best = Math.min(best, Math.hypot(p[0] - a[0], p[1] - a[1]), Math.hypot(p[0] - b[0], p[1] - b[1]));
    if (!bu) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (L * L);
      if (k >= 0 && k <= 1) best = Math.min(best, Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L);
    }
  }
  return best;
};
const dirs = (run: ReturnType<typeof splineArcs>, i: number, end: boolean) => {
  const [a, b] = [run[i]!, run[i + 1]!];
  return Math.atan2(b[1] - a[1], b[0] - a[0]) + (end ? 2 : -2) * Math.atan(a[2]);
};
const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

const SHAPES: [string, Point2[], boolean][] = [
  ['완만한 열린 곡선', [[0, 0], [1500, 800], [3500, 300], [6000, 1200]], false],
  ['급하게 꺾이는 S자', [[0, 0], [1000, 0], [1000, 200], [0, 200], [0, 400]], false],
  ['점 간격이 고르지 않음', [[0, 0], [30, 40], [5000, 100], [5020, 3000]], false],
  ['닫힌 자유곡선', [[0, 0], [3000, -500], [4000, 1500], [1500, 2500], [-800, 1200]], true],
  ['손잡이만 한 것', [[0, 0], [8, 5], [15, 0], [22, 6]], false],
];

describe('스플라인', () => {
  for (const [name, pts, closed] of SHAPES) {
    it(`${name}: 점을 지나고, 호의 연속이 허용 오차 안에서 접하며 따라간다`, () => {
      const run = splineArcs(pts, closed);
      const tol = splineTolerance(pts);
      for (const p of pts) expect(Math.min(...run.map((r) => Math.hypot(r[0] - p[0], r[1] - p[1])))).toBeLessThan(1e-9);
      for (const c of splinePieces(pts, closed)) for (let t = 0; t <= 1; t += 1 / 97) expect(toRun(run, at(c, t))).toBeLessThan(tol * 1.2 + 0.005);
      const n = run.length - 1;
      for (let i = 1; i < n; i++) expect(turn(dirs(run, i - 1, true), dirs(run, i, false))).toBeLessThan(0.01);
      if (closed) expect(turn(dirs(run, n - 1, true), dirs(run, 0, false))).toBeLessThan(0.01);
      expect(n).toBeLessThan(200);
    });
  }

  it('곡률이 점에서도 이어진다. 원 위의 점들은 원에 가깝다', () => {
    const second = (c: ReturnType<typeof splinePieces>[0], end: boolean) => [0, 1].map((k) => (end ? 6 * (c.p[k]! - c.q[k]!) + 2 * c.u[k]! + 4 * c.v[k]! : 6 * (c.q[k]! - c.p[k]!) - 4 * c.u[k]! - 2 * c.v[k]!));
    const pts: Point2[] = [[0, 0], [1000, 700], [2600, 400], [3000, 2000]];
    const cs = splinePieces(pts, false);
    const h = cs.map((c) => Math.sqrt(Math.hypot(c.q[0] - c.p[0], c.q[1] - c.p[1])));
    for (let i = 1; i < cs.length; i++) for (const k of [0, 1]) expect(second(cs[i - 1]!, true)[k]! / h[i - 1]! ** 2).toBeCloseTo(second(cs[i]!, false)[k]! / h[i]! ** 2, 6);
    const ring = Array.from({ length: 12 }, (_, i): Point2 => [2000 * Math.cos((i * Math.PI) / 6), 2000 * Math.sin((i * Math.PI) / 6)]);
    for (const r of splineArcs(ring, true)) expect(Math.abs(Math.hypot(r[0], r[1]) - 2000)).toBeLessThan(1);
    expect(nearestOnSpline(ring, true, [0, 2600])).toMatchObject({ piece: expect.any(Number) });
    expect(nearestOnSpline(ring, true, [100, 2600]).at[1]).toBeGreaterThan(1990);
  });
});

const D: Loop = [[0, 0], [4000, 0], withSpline([4000, 2000], { points: [[3000, 2600], [1000, 1800]] }), [0, 2000]];

describe('스플라인이 든 닫힌 선', () => {
  it('저장 형식을 오가고, 뒤집고, 옮겨도 같은 곡선', () => {
    const p = normalizeProfile(loopToProfile(D).outer, [], [], loopToProfile(D).splines);
    expect(p).toEqual({ outer: [[0, 0], [4000, 0], [4000, 2000], [0, 2000]], splines: [{ edge: 2, points: [[3000, 2600], [1000, 1800]] }] });
    expect(checkProfile(p)).toEqual([]);
    expect(profileToSketch(p)).toEqual(D);
    expect(profileToLoop(p).every((v) => !splineOf(v))).toBe(true);
    const area = profileArea(p);
    expect(area).toBeGreaterThan(8e6);
    expect(loopArea(reverseLoop(D))).toBeCloseTo(-area, 0);
    // 시계 방향으로 넣으면 스플라인의 점 순서까지 뒤집어 맞춘다
    const back = reverseRing(p);
    expect(normalizeProfile(back.outer, [], [], back.splines)).toEqual(p);
    for (const T of [{ kind: 'move', d: [500, -300] }, { kind: 'rotate', c: [100, 100], angle: 90 }, { kind: 'mirror', a: [0, 0], b: [0, 1] }] as const) expect(profileArea(transformProfile(p, T))).toBeCloseTo(area, 0);
    expect(plainProfile(p).splines).toBeUndefined();
    expect(profileArea(plainProfile(p))).toBeCloseTo(area, 0);
  });

  it('검사: 겹친 점, 없는 변, 잘못 닫힌 것, 꼬인 것', () => {
    const code = (splines: unknown, outer: Point2[] = [[0, 0], [1000, 0], [0, 1000]]) => checkProfile({ outer, splines } as never)[0]?.[0];
    expect(code([{ edge: 5, points: [[1, 1]] }])).toBe('profile.splines');
    expect(code([{ edge: 0, points: [[0, 0]] }])).toBe('profile.splines');
    expect(code([{ edge: 0, points: [] }])).toBe('profile.splines');
    expect(code([{ edge: 0, points: [[500, -100]], closed: true }])).toBe('profile.splines');
    expect(code([{ edge: 0, points: [[1000, 0]], closed: true }], [[0, 0]])).toBe('profile.splines');
    expect(code([{ edge: 0, points: [[500, 1500], [900, 1500]] }])).toBe('profile.selfIntersect');
  });

  it('스케치: 그리던 점 → 열린 선, 매끄럽게 닫기, 직선과 이어 닫기', () => {
    const open = endChain({ ...EMPTY_SKETCH, chain: [[0, 0]], spline: [[1000, 500], [2000, 0]] });
    expect(open.opens).toEqual([[[0, 0, 0, { points: [[1000, 500]] }], [2000, 0]]]);
    // 점을 하나만 더 찍으면 직선
    expect(endChain({ ...EMPTY_SKETCH, chain: [[0, 0]], spline: [[1000, 500]] }).opens).toEqual([[[0, 0], [1000, 500]]]);
    const smooth = closeSpline({ ...EMPTY_SKETCH, chain: [[0, 0]], spline: [[2000, 0], [1000, 1500]] })!;
    expect(smooth.loops[0]).toEqual([[0, 0, 0, { points: [[2000, 0], [1000, 1500]], closed: true }]]);
    expect(isSimpleLoop(smooth.loops[0]!)).toBe(true);
    expect(cleanLoop(smooth.loops[0]!)).toHaveLength(1);
    const call = finishCommand(smooth, { levelId: 'x' as never, editingId: null, height: 1, baseOffset: 0 });
    expect((call.args as any).profiles).toEqual([{ profile: [[0, 0]], splines: [{ edge: 0, points: [[2000, 0], [1000, 1500]], closed: true }] }]);
    expect(closeSpline({ ...EMPTY_SKETCH, chain: [[0, 0]], spline: [[2000, 0]] })).toBeNull();
    // 열린 스플라인의 양 끝을 직선이 이으면 루프가 된다 (방향이 거꾸로여도)
    const j = joinOpens([], [open.opens[0]!, [[0, 0], [0, -800], [2000, -800], [2000, 0]]]);
    expect(j.opens).toEqual([]);
    expect(isSimpleLoop(j.loops[0]!)).toBe(true);
    expect(j.loops[0]!.filter(splineOf)).toHaveLength(1);
  });

  it('스케치 편집: 통째로 옮기면 모양 그대로, 이웃 선을 밀면 끝이 따라오고, 띄우기는 안 됨', () => {
    const c = { loops: [D], opens: [] };
    const e = { set: 'loops', i: 0, ei: 2 } as const;
    const up = transformEdges(c, [e], { kind: 'move', d: [0, 500] })!.loops[0]!;
    expect(splineOf(up.find(splineOf)!)!.points).toEqual([[3000, 3100], [1000, 2300]]);
    expect(loopArea(up) - loopArea(D)).toBeCloseTo(4000 * 500, 0);
    const wide = pushEdgeBy(c, { set: 'loops', i: 0, ei: 1 }, 500)!.loops[0]!;
    expect(wide.map((v) => [v[0], v[1]])).toContainEqual([4500, 2000]);
    expect(splineOf(wide.find(splineOf)!)!.points).toEqual([[3000, 2600], [1000, 1800]]);
    expect(pushEdgeBy(c, e, 100)).toBeNull();
    expect(offsetCurve(D, 100, true)).toBeNull();
    expect(deleteEdges(c, [{ set: 'loops', i: 0, ei: 0 }]).opens[0]!.filter(splineOf)).toHaveLength(1);
  });
});

describe('스플라인 솔리드', () => {
  let k: OcctKernel;
  beforeAll(async () => {
    k = await OcctKernel.init();
  });
  it('압출·회전의 체적이 면적과 맞고, 곡면 사이에 선이 없다', () => {
    const p = normalizeProfile(loopToProfile(D).outer, [], [], loopToProfile(D).splines);
    const r = buildSolid(k, { forms: [{ void: false, profile: p, z0: 0, z1: 1000 }] });
    expect(r.volume / (profileArea(p) * 1000)).toBeCloseTo(1, 6);
    // 세로 모서리는 꺾인 네 곳뿐
    const vertical = new Set<string>();
    for (let i = 0; i < r.edges.length; i += 6) if (Math.abs(r.edges[i + 2]! - r.edges[i + 5]!) > 1) vertical.add(`${Math.round(r.edges[i]!)},${Math.round(r.edges[i + 1]!)}`);
    expect(vertical.size).toBe(4);
    const blob = { outer: [[2000, 0] as Point2], splines: [{ edge: 0, points: [[3500, 400], [3800, 2000], [2400, 2600]] as Point2[], closed: true as const }] };
    expect(checkProfile(blob)).toEqual([]);
    const cut = buildSolid(k, { forms: [{ void: false, profile: { outer: [[0, -1000], [6000, -1000], [6000, 4000], [0, 4000]] }, z0: 0, z1: 500 }, { void: true, profile: blob, z0: 100, z1: 500 }] });
    expect(cut.volume / (6000 * 5000 * 500 - Math.abs(profileArea(blob)) * 400)).toBeCloseTo(1, 6);
    expect(cut.valid).toBe(true);
    const turned = buildSolid(k, { forms: [{ void: false, kind: 'revolve', profile: blob, plane: { z: 0 }, axis: [[0, 0], [0, 1000]], angle0: 0, angle1: 360 }] });
    expect(turned.valid).toBe(true);
    expect(turned.volume).toBeGreaterThan(0);
  });
  it('명령으로 만든다', () => {
    const c = createDefaultCommands().list().find((x) => x.name === 'inPlace.create')!;
    expect(JSON.stringify(c.argsSchema)).toContain('splines');
    expect(JSON.stringify(createDefaultCommands().list().find((x) => x.name === 'floor.create')!.argsSchema)).not.toContain('splines');
  });
});
