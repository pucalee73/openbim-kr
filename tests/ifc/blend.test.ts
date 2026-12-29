import { OcctKernel } from 'occt-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SolidForm, SolidResult } from '../../src/geometry/kernel';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import type { Point2, Profile } from '../../src/model/types';

let k: OcctKernel;
beforeAll(async () => void (k = await OcctKernel.init()));
const build = (f: Partial<SolidForm> & Record<string, unknown>): SolidResult => buildSolid(k, { forms: [{ void: false, ...f } as SolidForm] });
const rect = (w: number, h: number, x = 0, y = 0): Profile => ({ outer: [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]] });
const circle = (r: number): Profile => ({ outer: [[r, 0], [-r, 0]], arcs: [{ edge: 0, mid: [0, r] }, { edge: 1, mid: [0, -r] }] });
const straight = (L: number) => ({ kind: 'sweep' as const, plane: { z: 0 }, path: { points: [[0, 0], [L, 0]] as Point2[] } });

describe('시작과 끝이 다른 스윕', () => {
  it('곧은 경로의 사각뿔대: 정확한 체적, 선은 모서리 열둘', () => {
    const r = build({ ...straight(3000), profile: rect(1000, 1000), endProfile: rect(400, 400) });
    expect(r.valid).toBe(true);
    expect(r.volume / 1e6).toBeCloseTo((3000 / 3) * (1000 ** 2 + 400 ** 2 + 1000 * 400) / 1e6, 2);
    expect(r.solids).toBe(1);
    expect(r.curves).toHaveLength(12);
  });
  it('네모 → 원', () => {
    const r = build({ ...straight(2000), profile: rect(1000, 1000), endProfile: circle(300) });
    expect(r.valid).toBe(true);
    expect(r.solids).toBe(1);
    expect(r.volume).toBeGreaterThan(2000 * Math.PI * 300 ** 2);
    expect(r.volume).toBeLessThan(2000 * 1e6);
    // 단면 넓이는 자리의 이차식이라 가운데 단면으로 확인한다: 비틀리지 않으면 가운데가 볼록하다
    expect(r.volume / 2000).toBeGreaterThan(580_000);
  });
  it('원뿔대와 구멍', () => {
    const r = build({ ...straight(1000), profile: circle(500), endProfile: circle(200) });
    expect(r.volume / 1e6).toBeCloseTo(((Math.PI * 1000) / 3) * (500 ** 2 + 200 ** 2 + 500 * 200) / 1e6, 0);
    const tube = build({ ...straight(1000), profile: { ...rect(1000, 1000), holes: [rect(600, 600)] }, endProfile: { ...rect(500, 500), holes: [rect(100, 100)] } });
    expect(tube.volume / 1e6).toBeCloseTo((1000 / 3) * (1e6 + 25e4 + 5e5 - (36e4 + 1e4 + 6e4)) / 1e6, 1);
  });
  it('꺾인 경로: 마이터에서 맞물려 한 덩어리, 같은 단면이면 보통 스윕과 같다', () => {
    const path = { points: [[0, 0], [3000, 0], [3000, 2000]] as Point2[] };
    const base = { kind: 'sweep' as const, plane: { z: 0 }, path };
    const plain = build({ ...base, profile: rect(200, 300, 0, 150) });
    const same = build({ ...base, profile: rect(200, 300, 0, 150), endProfile: rect(200, 300, 0, 150) });
    expect(same.volume / 1e6).toBeCloseTo(plain.volume / 1e6, 2);
    const r = build({ ...base, profile: rect(400, 600), endProfile: rect(200, 200) });
    expect([r.valid, r.solids]).toEqual([true, 1]);
    const round = build({ ...base, profile: circle(200), endProfile: circle(80) });
    expect([round.valid, round.solids]).toEqual([true, 1]);
  });
  it('휜 경로와 3D 경로', () => {
    const arc = build({ kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 0], [2000, 0], [4000, 2000]], arcs: [{ edge: 1, mid: [2000 + 2000 * Math.SQRT1_2, 2000 - 2000 * Math.SQRT1_2] }] }, profile: rect(400, 400), endProfile: rect(200, 200) } as never);
    expect([arc.valid, arc.solids]).toEqual([true, 1]);
    const L = 2000 + Math.PI * 1000;
    expect(arc.volume / 1e6 / ((L / 3) * (16e4 + 4e4 + 8e4) / 1e6)).toBeCloseTo(1, 1);
    const rail = build({ kind: 'sweep3d', path: { points: [[0, 0, 0], [3000, 0, 1500], [4500, 0, 1500], [4500, 2000, 1500]] }, profile: circle(60), endProfile: rect(60, 60) } as never);
    expect([rail.valid, rail.solids]).toEqual([true, 1]);
    const upright = build({ kind: 'sweep', plane: { line: [[0, 0], [1000, 0]] }, path: { points: [[0, 0], [0, 3000]] }, profile: rect(600, 600), endProfile: circle(150) } as never);
    expect([upright.valid, upright.zRange!.map((z) => Math.round(z) || 0)]).toEqual([true, [0, 3000]]);
  });
});
