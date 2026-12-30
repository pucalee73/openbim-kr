// 스케일(결정사항 2026-12-30 (6))과 링크 복사
import { OcctKernel } from 'occt-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { transformEdges } from '../../src/geometry/sketchEdges';
import { createEmptyModel, normalizeForms, type InPlaceFormInput } from '../../src/model/factory';
import { formKeyPoints, scaleForm, solidForm } from '../../src/model/forms';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Point2 } from '../../src/model/types';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
let kernel: OcctKernel;
beforeAll(async () => {
  kernel = await OcctKernel.init();
}, 60_000);

const setup = () => {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  const level = store.query().levels()[0]!.id;
  const run = (command: string, args: any): any => exec.execute({ command, args } as any);
  return { store, level, run, el: (id: string) => store.query().get(id as any, 'element')! as any };
};

const s45 = Math.SQRT1_2;
const cases: [string, InPlaceFormInput][] = [
  ['익스트루전(호와 구멍)', { profile: rect(0, 0, 2000, 1000), arcs: [{ edge: 1, mid: [2500, 500] }], holes: [{ profile: rect(300, 300, 600, 600) }], start: 200, end: 1200 }],
  ['수직면 익스트루전', { kind: 'extrude', plane: { line: [[1000, 500], [1300, 900]] }, profile: rect(100, 200, 900, 700), start: -50, end: 300 }],
  ['경사면 익스트루전', { kind: 'extrude', plane: { origin: [400, 300, 900], normal: [0, -s45, s45], xDir: [1, 0, 0] }, profile: rect(100, 200, 900, 700), start: 0, end: 300 }],
  ['회전', { kind: 'revolve', plane: { line: [[5000, 0], [6000, 0]] }, axis: [[0, 0], [0, 100]], profile: rect(100, 50, 200, 300), startAngle: 0, endAngle: 90 }],
  ['스윕(수평면, 호)', { kind: 'sweep', plane: { z: 300 }, path: { points: [[0, 0], [2000, 0], [3000, 1000]], arcs: [{ edge: 1, mid: [2000 + 1000 * s45, 1000 - 1000 * s45] }] }, profile: rect(-50, 0, 50, 100) }],
  ['스윕(수직면)', { kind: 'sweep', plane: { line: [[700, 100], [701, 100]] }, path: { points: [[0, 100], [0, 2000], [1500, 2000]] }, profile: rect(-50, -20, 50, 20) }],
  ['3D 스윕', { kind: 'sweep3d', path: { points: [[0, 0, 0], [3000, 0, 1500], [3000, 2000, 1500]] }, profile: rect(-50, -20, 50, 20) }],
];

describe('형상 스케일', () => {
  for (const [name, input] of cases)
    it(`${name}: 점은 기준점에서 k배, 부피는 k³배`, () => {
      const [f] = normalizeForms([input]);
      const c: Point2 = [700, -300];
      const z = 150;
      const volume = (x: typeof f) => buildSolid(kernel, { forms: [solidForm(x!)] });
      const before = volume(f);
      for (const k of [2, 0.5, 1.37]) {
        const g = scaleForm(f!, c, k, z);
        expect(g.id).toBe(f!.id);
        const got = formKeyPoints(solidForm(g));
        for (const p of formKeyPoints(solidForm(f!))) {
          const w = [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k, z + (p[2] - z) * k];
          expect(Math.min(...got.map((q) => Math.hypot(q[0] - w[0]!, q[1] - w[1]!, q[2] - w[2]!)))).toBeLessThan(0.05);
        }
        const after = volume(g);
        expect(after.valid).toBe(true);
        expect(after.volume / before.volume / k ** 3).toBeCloseTo(1, 3);
      }
    });
});

describe('elements.scale', () => {
  it('익스트루전: 단면과 높이, 기준 높이를 정하면 간격띄우기까지', () => {
    const { level, run, el } = setup();
    const id = run('extrusion.create', { levelId: level, profile: rect(0, 0, 2000, 1000), height: 1000 }).result.elementId;
    expect(run('elements.scale', { ids: [id], center: [0, 0], factor: 1.5 }).ok).toBe(true);
    expect(el(id).recipe.profile.outer).toEqual(rect(0, 0, 3000, 1500));
    expect(el(id).params.height).toBe(1500);
    expect(el(id).params.baseOffset ?? 0).toBe(0);
    // 윗면(1500)을 제자리에 두고 절반
    expect(run('elements.scale', { ids: [id], center: [0, 0], factor: 0.5, z: 1500 }).ok).toBe(true);
    expect(el(id).params).toMatchObject({ height: 750, baseOffset: 750 });
  });
  it('모델 인플레이스: 형상을 모두 함께', () => {
    const { level, run, el } = setup();
    const id = run('inPlace.create', { levelId: level, forms: [{ profile: rect(0, 0, 1000, 1000), start: 0, end: 1000 }, { void: true, profile: rect(200, 200, 400, 400), start: 500, end: 1000 }] }).result.elementId;
    expect(run('elements.scale', { ids: [id], center: [0, 0], factor: 2 }).ok).toBe(true);
    expect(el(id).recipe.forms.map((f: any) => [f.profile.outer[2], f.start, f.end])).toEqual([[[2000, 2000], 0, 2000], [[800, 800], 1000, 2000]]);
  });
  it('벽이 섞여 있으면 통째로 거부, 배율 1과 0도 거부', () => {
    const { store, level, run, el } = setup();
    const id = run('extrusion.create', { levelId: level, profile: rect(0, 0, 2000, 1000), height: 1000 }).result.elementId;
    const w = run('wall.create', { levelId: level, typeId: store.query().all('type').find((x) => x.ifcClass === 'IfcWallType')!.id, lines: [{ a: [0, 3000], b: [4000, 3000] }] }).result.elementIds[0];
    const r = run('elements.scale', { ids: [id, w], center: [0, 0], factor: 2 });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toContain('scale.kind');
    expect(el(id).params.height).toBe(1000);
    expect(JSON.stringify(run('elements.scale', { ids: [id], center: [0, 0], factor: 1 }))).toContain('scale.one');
    expect(run('elements.scale', { ids: [id], center: [0, 0], factor: 0 }).ok).toBe(false);
  });
});

it('스케치: 호의 굽은 정도는 그대로, 점만 k배', () => {
  const r = transformEdges({ loops: [], opens: [[[0, 0], [1000, 0, 0.5], [1000, 1000]]] }, [{ set: 'opens', i: 0, ei: 0 }, { set: 'opens', i: 0, ei: 1 }], { kind: 'scale', c: [0, 0], k: 2 })!;
  expect(r.opens[0]!.map((v) => [...v])).toEqual([[0, 0], [2000, 0, 0.5], [2000, 2000]]);
});

describe('underlay.copy', () => {
  const link = () => {
    const s = setup();
    const id = s.run('underlay.create', { format: 'dxf', fileName: '평면.dxf', fileId: 'a'.repeat(64), levelId: s.level, origin: [1000, 0, 0], hiddenLayers: ['중심선'], path: '도면/평면.dxf', pinned: true }).result.underlayId;
    return { ...s, id, get: (x: string) => s.store.query().get(x as any, 'underlay')! as any };
  };
  it('옮겨 복사: 설정과 원본의 자리는 같고 고정은 풀린다', () => {
    const { run, id, get } = link();
    const r = run('underlay.copy', { underlayId: id, delta: [500, 200, 3000] });
    expect(r.ok).toBe(true);
    const [a, b] = [get(id), get(r.result.underlayId)];
    expect(b).toMatchObject({ origin: [1500, 200, 3000], fileId: a.fileId, path: '도면/평면.dxf', hiddenLayers: ['중심선'] });
    expect(b.name).not.toBe(a.name);
    expect([a.pinned, b.pinned]).toEqual([true, undefined]);
    expect(a.origin).toEqual([1000, 0, 0]);
  });
  it('돌려 복사', () => {
    const { run, id, get } = link();
    const r = run('underlay.copy', { underlayId: id, center: [0, 0], angle: 90 });
    expect(get(r.result.underlayId)).toMatchObject({ origin: [0, 1000, 0], angle: 90 });
  });
});
