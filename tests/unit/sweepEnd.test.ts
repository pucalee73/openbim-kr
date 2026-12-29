import { describe, expect, it } from 'vitest';
import { blendRuns, matchLoops } from '../../src/geometry/blend';
import { path3dStartFrame } from '../../src/geometry/path3d';
import { sweepProfileFrame, toWorld } from '../../src/geometry/workPlane';
import { checkEndProfile, solidForm, sweepEndFrame, transformForm, formKeyPoints } from '../../src/model/forms';
import { normalizeForms } from '../../src/model/factory';
import { profileArea, profileToLoop } from '../../src/model/profile';
import type { Point2, Profile, SweepForm } from '../../src/model/types';

const rect = (w: number, h: number): Profile => ({ outer: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] });
const circle = (r: number): Profile => ({ outer: [[r, 0], [-r, 0]], arcs: [{ edge: 0, mid: [0, r] }, { edge: 1, mid: [0, -r] }] });
const ring = (p: Profile) => [...p.outer];

describe('끝 단면이 다른 스윕', () => {
  it('꼭짓점 수가 같으면 시작점이 달라도 가까운 꼭짓점끼리 잇는다', () => {
    const b = rect(400, 400).outer;
    const turned: Profile = { outer: [b[2]!, b[3]!, b[0]!, b[1]!] };
    for (const p of matchLoops(profileToLoop(rect(1000, 1000)), profileToLoop(turned))) expect([Math.sign(p.a[0]), Math.sign(p.a[1])]).toEqual([Math.sign(p.b[0]), Math.sign(p.b[1])]);
  });
  it('네모와 원: 네모의 꼭짓점이 그대로 남는다', () => {
    const pairs = matchLoops(profileToLoop(rect(1000, 1000)), profileToLoop(circle(300)));
    for (const c of rect(1000, 1000).outer) expect(pairs.some((p) => Math.hypot(p.a[0] - c[0], p.a[1] - c[1]) < 1e-6)).toBe(true);
    for (const p of pairs) expect(Math.hypot(...p.b)).toBeCloseTo(300, 6);
  });
  it('끝 면은 시작 면과 같은 규칙: 곧은 경로면 옮긴 것과 같다', () => {
    const path = { points: [[0, 0], [2000, 1000]] as Point2[] };
    const a = sweepProfileFrame({ z: 500 }, path);
    const b = sweepEndFrame({ kind: 'sweep', plane: { z: 500 }, path });
    const [p, q] = [toWorld(a, [30, 40]), toWorld(b, [30, 40])];
    [2000, 1000, 0].forEach((d, i) => expect(q[i]! - p[i]!).toBeCloseTo(d, 6));
    const p3 = { points: [[0, 0, 0], [1000, 0, 400]] as [number, number, number][] };
    const [c, d] = [toWorld(path3dStartFrame(p3), [30, 40]), toWorld(sweepEndFrame({ kind: 'sweep3d', path: p3 }), [30, 40])];
    [1000, 0, 400].forEach((x, i) => expect(d[i]! - c[i]!).toBeCloseTo(x, 6));
  });
  it('닫힌 경로와 구멍 수가 다른 단면은 거부', () => {
    const holed: Profile = { ...rect(500, 500), holes: [rect(100, 100)] };
    expect(checkEndProfile({ profile: rect(1, 1), endProfile: rect(2, 2), path: { closed: true } })![0]).toBe('sweep.endClosed');
    expect(checkEndProfile({ profile: rect(900, 900), endProfile: holed, path: {} })![0]).toBe('sweep.endHoles');
    expect(checkEndProfile({ profile: rect(900, 900), path: { closed: true } })).toBeNull();
    expect(blendRuns({ points: [[0, 0, 0], [1, 0, 0]] }, rect(900, 900), holed)).toBeNull();
  });
  it('대칭하면 끝 단면도 뒤집고, 꼭짓점 스냅에 끝 단면이 들어간다', () => {
    const lop: Point2[] = [[0, 0], [300, 0], [0, 100]];
    const f = normalizeForms([{ kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 0], [2000, 0]] }, profile: ring(rect(400, 400)), endProfile: { profile: lop } }])[0] as SweepForm;
    expect(profileArea(f.endProfile!)).toBeCloseTo(15000);
    const at = (x: SweepForm) => formKeyPoints(solidForm(x)).map((p) => p.map((v) => Math.round(v) || 0).join());
    expect(at(f)).toContain('2000,-300,0');
    const m = transformForm(f, { kind: 'mirror', a: [0, 0], b: [1, 0] }) as SweepForm;
    expect(at(m)).toContain('2000,300,0');
    expect(at(m)).toContain('2000,0,100');
  });
});
