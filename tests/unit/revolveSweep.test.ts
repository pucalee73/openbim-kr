import Ajv2020 from 'ajv/dist/2020';
import schema from '../../src/model/model.schema.json';
import { OcctKernel } from 'occt-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import type { SolidForm } from '../../src/geometry/kernel';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { circleLoop } from '../../src/geometry/sketch2d';
import { planeFrame, sweepProfileFrame, toLocal, toWorld } from '../../src/geometry/workPlane';
import { createEmptyModel, normalizeForms, type InPlaceFormInput } from '../../src/model/factory';
import { raiseForm, solidForm, transformForm } from '../../src/model/forms';
import { createDefaultRegistry } from '../../src/model/parameters';
import { loopToProfile } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { Point2 } from '../../src/model/types';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
let k: OcctKernel;
beforeAll(async () => {
  k = await OcctKernel.init();
}, 60_000);

const forms = (...f: InPlaceFormInput[]): SolidForm[] => normalizeForms(f).map(solidForm);
const build = (...f: InPlaceFormInput[]) => buildSolid(k, { forms: forms(...f) });
const box = (p: Float32Array) => {
  const r = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  p.forEach((v, i) => {
    r[i % 3] = Math.min(r[i % 3]!, v);
    r[3 + (i % 3)] = Math.max(r[3 + (i % 3)]!, v);
  });
  return r.map((v) => Math.round(v) + 0); // -0 → 0
};

describe('작업면 좌표', () => {
  it('수직면: x = 선 방향 거리, y = 높이, 오가면 그대로', () => {
    const f = planeFrame({ line: [[1000, 2000], [4000, 6000]] });
    expect(toWorld(f, [500, 700])).toEqual([1300, 2400, 700]);
    const p = toLocal(f, [1300, 2400, 700]);
    expect(p[0]).toBeCloseTo(500);
    expect(p[1]).toBeCloseTo(700);
  });
  it('스윕 단면: x = 진행 방향의 오른쪽, y = 위', () => {
    const f = sweepProfileFrame({ z: 100 }, { points: [[0, 0], [1000, 0]] });
    expect(toWorld(f, [50, 0]).map(Math.round)).toEqual([0, -50, 100]);
    expect(toWorld(f, [0, 30]).map(Math.round)).toEqual([0, 0, 130]);
  });
});

describe('회전', () => {
  it('360° 링과 90° 조각의 체적·위치', () => {
    const f = { kind: 'revolve', plane: { line: [[5000, 0], [6000, 0]] }, axis: [[0, 0], [0, 100]], profile: rect(100, 0, 200, 300) } as const;
    const full = build(f);
    expect(full.volume / (Math.PI * 30000 * 300)).toBeCloseTo(1, 9);
    expect(full.valid).toBe(true);
    expect(box(full.positions)).toEqual([4800, -200, 0, 5200, 200, 300]);
    // 축이 위쪽(+Z)이라 0 → 90°는 +X에서 +Y로
    const q = build({ ...f, startAngle: 0, endAngle: 90 });
    expect(q.volume / full.volume).toBeCloseTo(0.25, 9);
    expect(box(q.positions)).toEqual([5000, 0, 0, 5200, 200, 300]);
    expect(box(build({ ...f, startAngle: 90, endAngle: 180 }).positions)).toEqual([4800, 0, 0, 5000, 200, 300]);
  });
  it('보이드 회전: 상자에서 반구 홈', () => {
    const half = loopToProfile([[0, -100, 1], [0, 100]]);
    const r = build({ profile: rect(-500, -500, 500, 500), end: 1000 }, { kind: 'revolve', void: true, plane: { line: [[0, 0], [1, 0]] }, axis: [[0, 0], [0, 1000]], profile: half.outer.map(([x, y]) => [x, y + 1000] as Point2), arcs: half.arcs!.map((a) => ({ edge: a.edge, mid: [a.mid[0], a.mid[1] + 1000] as Point2 })) });
    expect(r.volume / (1e9 - ((4 / 3) * Math.PI * 1e6) / 2)).toBeCloseTo(1, 9);
  });
});

describe('스윕', () => {
  const profile = rect(-50, 0, 50, 100);
  it('ㄱ자(마이터)·닫힌 사각·접선 호·원 경로의 체적', () => {
    const s = (path: { points: Point2[]; arcs?: { edge: number; mid: Point2 }[]; closed?: true }, p = profile, holes?: { profile: Point2[] }[]) => build({ kind: 'sweep', plane: { z: 0 }, path, profile: p, ...(holes ? { holes } : {}) });
    expect(s({ points: [[0, 0], [1000, 0], [1000, 1000]] }).volume).toBeCloseTo(2000 * 1e4, 1);
    const ring = s({ points: rect(0, 0, 1000, 1000), closed: true });
    expect(ring.volume).toBeCloseTo(4000 * 1e4, 1);
    expect(box(ring.positions)).toEqual([-50, -50, 0, 1050, 1050, 100]); // 첫 꼭짓점도 마이터
    const c = loopToProfile(circleLoop([0, 0], 1000));
    expect(s({ points: [...c.outer], arcs: [...c.arcs!], closed: true }).volume / (2 * Math.PI * 1000 * 1e4)).toBeCloseTo(1, 6);
    // 구멍 있는 단면 (관)
    expect(s({ points: [[0, 0], [1000, 0], [1000, 1000]] }, profile, [{ profile: rect(-30, 20, 30, 80) }]).volume).toBeCloseTo(2000 * (1e4 - 3600), 1);
  });
  it('수직면 경로(문틀): 위로 → 옆으로 → 아래로', () => {
    const r = build({ kind: 'sweep', plane: { line: [[0, 0], [1000, 0]] }, path: { points: [[0, 0], [0, 2000], [1000, 2000], [1000, 0]] }, profile: rect(-50, -50, 50, 50) });
    expect(r.valid).toBe(true);
    expect(r.volume).toBeCloseTo(5000 * 1e4, 1);
    expect(box(r.positions)).toEqual([-50, -50, 0, 1050, 50, 2050]);
  });
  it('단면보다 급하게 꺾이는 경로는 valid = false', () => {
    expect(build({ kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 0], [1000, 0], [1000, 30], [0, 30]] }, profile }).valid).toBe(false);
  });
});

describe('이동·대칭·검사 (명령)', () => {
  const L: InPlaceFormInput = { kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 0], [1000, 0], [1000, 500]] }, profile: rect(0, 0, 80, 100) };
  const V: InPlaceFormInput = { kind: 'sweep', plane: { line: [[0, 0], [600, 800]] }, path: { points: [[0, 0], [0, 900], [700, 900]] }, profile: rect(0, 0, 80, 40) };
  const Q: InPlaceFormInput = { kind: 'revolve', plane: { line: [[0, 0], [600, 800]] }, axis: [[0, 0], [0, 10]], profile: rect(100, 0, 200, 50), startAngle: 20, endAngle: 110 };
  const H: InPlaceFormInput = { kind: 'revolve', plane: { z: 50 }, axis: [[0, 0], [300, 100]], profile: [[0, 100], [300, 200], [0, 300]], startAngle: 0, endAngle: 70 };
  it.each([['수평 스윕', L], ['수직 스윕', V], ['수직 회전', Q], ['수평 회전', H]] as const)('%s: 변환한 형상 = 원래 메시를 변환한 것', (_n, input) => {
    for (const T of [{ kind: 'move', d: [300, -200] }, { kind: 'mirror', a: [100, 0], b: [100, 1] }, { kind: 'mirror', a: [0, 50], b: [1, 50] }] as const) {
      const f = normalizeForms([input])[0]!;
      const before = buildSolid(k, { forms: [solidForm(f)] });
      const after = buildSolid(k, { forms: [solidForm(transformForm(f, T))] });
      const p = before.positions.map((v, i) => {
        const ax = i % 3;
        if (T.kind === 'move') return ax < 2 ? v + T.d[ax]! : v;
        if (T.b[0] === T.a[0]) return ax === 0 ? 2 * T.a[0] - v : v;
        return ax === 1 ? 2 * T.a[1] - v : v;
      });
      expect(after.volume / before.volume).toBeCloseTo(1, 6);
      const [a, b] = [box(after.positions), box(p)];
      a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(3)); // 메시 정점 위치 차이(현 오차 2 mm)
    }
  });
  it('축을 가로지르는 단면, 360° 넘는 각도, 겹친 경로 점은 거부', () => {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const ex = new CommandExecutor(store, createDefaultCommands());
    const levelId = store.query().levels()[0]!.id;
    const go = (f: unknown) => ex.execute({ command: 'inPlace.create', args: { levelId, forms: [f] } });
    expect(go(Q).ok).toBe(true);
    expect(go(L).ok).toBe(true);
    expect(go(V).ok).toBe(true);
    const valid = new Ajv2020({ strict: false }).compile(schema);
    expect(valid(store.doc), JSON.stringify(valid.errors)).toBe(true);
    expect(go({ ...Q, profile: rect(-10, 0, 200, 50) }).ok).toBe(false);
    expect(go({ ...Q, startAngle: 0, endAngle: 400 }).ok).toBe(false);
    expect(go({ ...L, path: { points: [[0, 0], [0, 0]] } }).ok).toBe(false);
    expect(go({ ...L, end: 100 }).ok).toBe(false); // 다른 종류의 값이 섞임
  });
});

describe('형상 하나를 높이로 옮기기', () => {
  it('어느 작업면의 형상이든 그대로 dz만큼 올라간다', () => {
    const line = [[0, 0], [1000, 1000]] as const;
    const profile = rect(100, 200, 300, 500);
    const list = normalizeForms([
      { profile, start: 500, end: -100 },
      { kind: 'revolve', plane: { z: 50 }, axis: [[0, 0], [0, 100]], startAngle: 0, endAngle: 90, profile },
      { kind: 'revolve', plane: { line }, axis: [[0, 0], [0, 100]], startAngle: 0, endAngle: 200, profile },
      { kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 0], [1000, 0], [1000, 1000]] }, profile: rect(-20, -20, 20, 40) },
      { kind: 'sweep', plane: { line }, path: { points: [[0, 0], [1000, 0], [2000, 1000]], arcs: [{ edge: 1, mid: [1700, 300] }] }, profile: rect(-20, -20, 20, 40) },
      { kind: 'sweep3d', path: { points: [[0, 0, 0], [1000, 0, 0], [1000, 1000, 800]] }, profile: rect(-20, -20, 20, 40) },
    ] as InPlaceFormInput[]);
    for (const f of list) {
      const a = buildSolid(k, { forms: [solidForm(f)] });
      const b = buildSolid(k, { forms: [solidForm(raiseForm(f, 1234.5))] });
      expect(b.volume / a.volume).toBeCloseTo(1, 6);
      const zs = (p: Float32Array) => {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 2; i < p.length; i += 3) (lo = Math.min(lo, p[i]!)), (hi = Math.max(hi, p[i]!));
        return [lo, hi];
      };
      const [z0, z1] = [zs(a.positions), zs(b.positions)];
      expect(z1[0]! - z0[0]!).toBeCloseTo(1234.5, 1);
      expect(z1[1]! - z0[1]!).toBeCloseTo(1234.5, 1);
    }
    expect(raiseForm(list[0]!, 100)).toMatchObject({ start: 600, end: 0 });
  });
});
