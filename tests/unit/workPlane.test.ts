// 면 위의 작업면·경사면·참조 평면: 면 찾기 → 작업면 → 익스트루전 → 커널
import { OcctKernel } from 'occt-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { MODEL_VERSION } from '../../src/model/types';
import { CommandExecutor } from '../../src/commands/executor';
import type { SolidForm, SolidResult } from '../../src/geometry/kernel';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { planarFace } from '../../src/geometry/planarFace';
import { dot3, planeFrame, planeFromBase, planeThrough, refPlaneToWork, toLocal, toWorld, type Vec3 } from '../../src/geometry/workPlane';
import { readModel } from '../../src/io/obm';
import { createEmptyModel, normalizeForms } from '../../src/model/factory';
import { formKeyPoints, raiseForm, solidForm, transformForm } from '../../src/model/forms';
import { newGlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { transformPoint, type PlaneTransform } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import type { InPlaceForm, Point2, WorkPlane } from '../../src/model/types';

let k: OcctKernel;
beforeAll(async () => {
  k = await OcctKernel.init();
}, 60_000);

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const solids = (...f: Parameters<typeof normalizeForms>[0]): SolidForm[] => normalizeForms(f).map(solidForm);
/** 박공지붕: 수직면에 그린 삼각형을 뒤로 6000 압출. a → b 방향으로 돌려 세울 수 있다 */
const gable = (a: Point2 = [0, 0], b: Point2 = [4000, 0]) => ({ kind: 'extrude' as const, plane: { line: [a, b] as const }, profile: [[0, 3000], [4000, 3000], [2000, 4500]] as Point2[], start: 0, end: -6000 });
/** 법선이 pick을 만족하는 삼각형이 속한 면 */
const face = (r: SolidResult, pick: (n: Vec3) => boolean) => {
  for (let t = 0; t < r.indices.length / 3; t++) {
    const f = planarFace({ pos: r.positions, index: r.indices, normals: r.normals, offset: [0, 0, 0] }, t, r.curves.flat());
    if (f && pick(f.normal)) return f;
  }
  throw new Error('면이 없음');
};

describe('면 → 작업면', () => {
  it('수평면·수직면은 {z}·{line}, 경사면은 원점·법선. 면을 정면으로 보면 왼쪽 아래가 (0, 0)', () => {
    const r = buildSolid(k, { forms: solids(gable()) });
    expect(r.volume).toBeCloseTo(((4000 * 1500) / 2) * 6000, -1);
    const flat = face(r, (n) => n[2] < -0.99);
    expect(planeThrough(flat.pts, flat.normal)).toEqual({ z: 3000 });
    const front = face(r, (n) => n[1] < -0.99);
    expect(planeThrough(front.pts, front.normal)).toEqual({ line: [[0, 0], [4000, 0]] });
    const slope = face(r, (n) => n[0] > 0.1 && n[2] > 0.1);
    expect(slope.border.length / 6).toBe(4);
    const p = planeThrough(slope.pts, slope.normal);
    const f = planeFrame(p);
    expect(f.w[0]).toBeCloseTo(0.6, 12);
    expect(f.w[2]).toBeCloseTo(0.8, 12);
    expect(f.v[2]).toBeCloseTo(0.6, 12); // y = 오르막
    const l = slope.pts.map((q) => toLocal(f, q));
    expect(Math.min(...l.map((q) => q[0]))).toBeCloseTo(0, 9);
    expect(Math.min(...l.map((q) => q[1]))).toBeCloseTo(0, 9);
    expect(Math.max(...l.map((q) => q[1]))).toBeCloseTo(2500, 9);
    for (const q of slope.pts) expect(dot3([q[0] - f.o[0], q[1] - f.o[1], q[2] - f.o[2]], f.w)).toBeCloseTo(0, 9);
    expect((planeFromBase(p, 1000) as any).origin[2]).toBe((p as any).origin[2] - 1000);
  });

  it('곡면은 고르지 않는다', () => {
    const r = buildSolid(k, { forms: solids({ kind: 'revolve', plane: { line: [[0, 0], [1000, 0]] }, axis: [[0, 0], [0, 1000]], profile: rect(0, 0, 500, 2000) }) });
    let curved = 0;
    for (let t = 0; t < r.indices.length / 3; t++) {
      const f = planarFace({ pos: r.positions, index: r.indices, normals: r.normals, offset: [0, 0, 0] }, t, r.curves.flat());
      if (!f) curved++;
      else expect(Math.abs(f.normal[2])).toBeGreaterThan(0.99);
    }
    expect(curved).toBeGreaterThan(10);
  });

  it('비스듬히 놓인 지붕의 경사면에 솔리드를 붙이고 보이드로 판다: 틈 없이 한 덩어리, 정확한 체적', () => {
    // 37°쯤 돌린 지붕: 좌표가 0.01로 떨어지지 않는다
    const g = gable([1234.56, 789.01], [1234.56 + 3194.54, 789.01 + 2407.26]);
    const roof = buildSolid(k, { forms: solids(g) });
    const slope = face(roof, (n) => n[2] > 0.1 && n[0] > 0);
    const plane = planeThrough(slope.pts, slope.normal);
    const on = (end: number, isVoid = false) => ({ kind: 'extrude' as const, plane, profile: rect(1000, 800, 2000, 1600), start: 0, end, ...(isVoid ? { void: true } : {}) });
    const add = buildSolid(k, { forms: solids(g, on(300)) });
    expect(add.solids).toBe(1);
    expect(add.valid).toBe(true);
    expect((add.volume - roof.volume) / (1000 * 800 * 300)).toBeCloseTo(1, 6);
    const cut = buildSolid(k, { forms: solids(g, on(-300, true)) });
    expect(cut.solids).toBe(1);
    expect((roof.volume - cut.volume) / (1000 * 800 * 300)).toBeCloseTo(1, 6);
  });

  it('경사면의 회전·스윕', () => {
    const plane: WorkPlane = { origin: [0, 0, 0], normal: [0, -0.6, 0.8], xDir: [1, 0, 0] };
    const rev = buildSolid(k, { forms: solids({ kind: 'revolve', plane, axis: [[0, 0], [0, 1000]], profile: rect(0, 0, 500, 2000) }) });
    expect(rev.volume / (Math.PI * 500 ** 2 * 2000)).toBeCloseTo(1, 6);
    const sw = buildSolid(k, { forms: solids({ kind: 'sweep', plane, path: { points: [[0, 0], [3000, 0], [3000, 2000]] }, profile: rect(-50, -50, 50, 50) }) });
    expect(sw.valid).toBe(true);
    expect(sw.solids).toBe(1);
    expect(sw.volume / (100 * 100 * 5000)).toBeCloseTo(1, 3);
  });
});

describe('작업면 익스트루전의 이동·회전·대칭·높이', () => {
  const planes: [string, WorkPlane][] = [
    ['수직면', { line: [[1000, 0], [4000, 0]] }],
    ['경사면', { origin: [500, 200, 1000], normal: [0, -0.6, 0.8], xDir: [1, 0, 0] }],
  ];
  const ops: [string, PlaneTransform][] = [
    ['이동', { kind: 'move', d: [300, -200] }],
    ['회전', { kind: 'rotate', c: [100, 700], angle: 33 }],
    ['대칭', { kind: 'mirror', a: [0, 0], b: [1000, 400] }],
  ];
  for (const [pn, plane] of planes)
    for (const [on, T] of ops)
      it(`${pn} ${on}: 옮긴 형상의 점 = 형상의 점을 옮긴 것`, () => {
        const f = normalizeForms([{ kind: 'extrude', plane, profile: [[0, 0], [900, 0], [900, 300], [0, 700]], start: -100, end: 400 }])[0]!;
        const want = formKeyPoints(solidForm(f)).map((p) => [...transformPoint([p[0], p[1]], T), p[2] + 250]);
        const got = formKeyPoints(solidForm(raiseForm(transformForm(f, T), 250)));
        expect(got.length).toBe(8);
        for (const w of want) expect(Math.min(...got.map((g) => Math.hypot(g[0] - w[0]!, g[1] - w[1]!, g[2] - w[2]!)))).toBeLessThan(0.02);
      });

  it('입력 정리: 수평 작업면은 보통 익스트루전으로, 법선은 단위 벡터로, xDir을 빼면 수평 방향', () => {
    expect(normalizeForms([{ kind: 'extrude', plane: { z: 3000 }, profile: rect(0, 0, 10, 10), end: 500 }])[0]).toMatchObject({ start: 3000, end: 3500 });
    expect(normalizeForms([{ kind: 'extrude', plane: { z: 3000 }, profile: rect(0, 0, 10, 10), end: 500 }])[0]!.kind).toBeUndefined();
    const f = normalizeForms([{ kind: 'extrude', plane: { origin: [0, 0, 0], normal: [0, -3, 4] }, profile: rect(0, 0, 10, 10), end: 500 }])[0] as InPlaceForm & { plane: any };
    expect(f.plane.normal).toEqual([0, -0.6, 0.8]);
    expect(f.plane.xDir[0]).toBe(1);
    expect(toWorld(planeFrame(f.plane), [0, 10])).toEqual([0, 8, 6]);
  });
});

describe('참조 평면', () => {
  const setup = () => {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    return { store, exec: new CommandExecutor(store, createDefaultCommands()) };
  };
  it('평면에서 그으면 수직면, 입면에서 그으면 수평·경사면', () => {
    expect(refPlaneToWork({ line: [[0, 500, 0], [3000, 500, 0]], dir: [0, 0, 1] })).toEqual({ line: [[0, 500], [3000, 500]] });
    expect(refPlaneToWork({ line: [[0, 0, 2400], [3000, 0, 2400]], dir: [0, 1, 0] })).toEqual({ z: 2400 });
    const t = planeFrame(refPlaneToWork({ line: [[0, 0, 0], [4000, 0, 3000]], dir: [0, 1, 0] }));
    expect(t.w[0]).toBeCloseTo(-0.6, 12);
    expect(t.w[2]).toBeCloseTo(0.8, 12);
    for (const p of [[0, 0, 0], [4000, 0, 3000], [4000, 9999, 3000]] as Vec3[]) expect(dot3([p[0] - t.o[0], p[1] - t.o[1], p[2] - t.o[2]], t.w)).toBeCloseTo(0, 8);
  });
  it('명령: 자리로 짓는 이름, 이름 바꾸기, 겹치는 이름 거부, 지우기, 실행 취소', () => {
    const { store, exec } = setup();
    const make = (args: object) => {
      const r = exec.execute<{ refPlaneId: string }>({ command: 'refPlane.create', args: args as any });
      if (!r.ok) throw new Error(r.message);
      return store.query().get(r.result.refPlaneId, 'refPlane')!;
    };
    const a = make({ line: [[2000, 0, 0], [2000, 5000, 0]] });
    expect(a.name).toBe('참조 평면 X 2000');
    expect(make({ line: [[2000, 0, 0], [2000, 900, 0]] }).name).toMatch(/^참조 평면 X 2000 · .{4}$/);
    expect(make({ line: [[0, 0, 2400], [900, 0, 2400]], dir: [0, 1, 0] }).name).toBe('참조 평면 Z 2400');
    expect(make({ line: [[0, 0, 0], [4000, 0, 3000]], dir: [0, 1, 0] }).name).toBe('참조 평면 경사 36.9°');
    make({ name: '지붕 경사', line: [[0, 0, 0], [1000, 0, 700]], dir: [0, 1, 0] });
    expect(exec.execute({ command: 'refPlane.edit', args: { refPlaneId: a.id, name: '지붕 경사' } })).toMatchObject({ ok: false, code: 'refPlane.nameTaken' });
    expect(exec.execute({ command: 'refPlane.edit', args: { refPlaneId: a.id, name: '외벽 중심' } }).ok).toBe(true);
    expect(store.query().refPlanes().map((r) => r.name)).toContain('외벽 중심');
    expect(exec.execute({ command: 'refPlane.create', args: { line: [[0, 0, 0], [0, 0, 100]] } }).ok).toBe(false); // 선이 미는 방향과 나란함
    expect(exec.execute({ command: 'refPlane.delete', args: { refPlaneId: a.id } }).ok).toBe(true);
    expect(store.query().get(a.id, 'refPlane')).toBeUndefined();
    store.undo();
    expect(store.query().get(a.id, 'refPlane')!.name).toBe('외벽 중심');
  });
  it('버전 2 문서는 그대로 열린다', () => {
    const { store } = setup();
    const doc = readModel({ ...store.doc, version: 2 });
    expect(doc.version).toBe(MODEL_VERSION);
    expect(doc.entities).toEqual(store.doc.entities);
    expect(newGlobalId()).toHaveLength(22);
  });
});
