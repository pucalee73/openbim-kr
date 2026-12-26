// 투시 뷰: 카메라의 셈과 명령 (결정사항 2026-12-26 (10))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { fieldOfView, halfTan, polar } from '../../src/geometry/camera';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { MODEL_VERSION, type View3D } from '../../src/model/types';

const setup = () => {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const ex = new CommandExecutor(store, createDefaultCommands());
  const raw = (command: string, args: object) => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => { const r = raw(command, args); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
  return { store, raw, run, view: (id: string) => store.query().get(id, 'view') as View3D };
};
const camera = { eye: [0, -5000, 1600], target: [0, 0, 1600] };

describe('투시 카메라', () => {
  it('화각과 화면 높이의 기울기: 36 × 24 틀이 늘 화면 안에', () => {
    expect(fieldOfView(18)).toBeCloseTo(90, 9);
    expect(halfTan(24, 2)).toBeCloseTo(0.5, 9); // 넓은 화면: 높이를 맞춤
    expect(halfTan(24, 0.75) * 0.75).toBeCloseTo(0.75, 9); // 좁은 화면: 폭을 맞춤
    expect(halfTan(35, 1.5)).toBeCloseTo(18 / 35 / 1.5, 9);
  });
  it('방향과 거리, 곧장 아래를 볼 때', () => {
    const p = polar([3000, 0, 4000], [0, 0, 0]);
    expect([p.theta, p.phi, p.dist]).toEqual([0, Math.asin(0.8), 5000]);
    expect(polar([0, 0, 1000], [0, 0, 0]).phi).toBeCloseTo(Math.PI / 2, 12);
  });
  it('만들기: 이름은 층으로, 같은 층에 또 만들면 겹치지 않게', () => {
    const { run, view } = setup();
    run('level.create', { elevation: 3300, name: '레벨 2' });
    const a = view(run('view.create', { viewType: '3d', camera }).viewId);
    expect(a).toMatchObject({ name: '투시 - 레벨 1', camera: { ...camera, lens: 28 } });
    expect(view(run('view.create', { viewType: '3d', camera: { eye: [0, 0, 4900], target: [1000, 0, 4900], lens: 35, upright: true } }).viewId)).toMatchObject({ name: '투시 - 레벨 2', camera: { lens: 35, upright: true } });
    expect(view(run('view.create', { viewType: '3d', camera }).viewId).name).toMatch(/^투시 - 레벨 1 · /);
  });
  it('고치기: 넣은 것만. 지우기는 투시 뷰만', () => {
    const { run, raw, store, view } = setup();
    const id = run('view.create', { viewType: '3d', camera }).viewId;
    run('view.edit', { viewId: id, camera: { lens: 50, upright: true } });
    run('view.edit', { viewId: id, sectionBox: { min: [0, 0, 0], max: [1, 1, 1] } });
    expect(view(id).camera).toEqual({ ...camera, lens: 50, upright: true });
    run('view.edit', { viewId: id, camera: { upright: false, eye: [0, -3000.004, 1600] } });
    expect(view(id)).toMatchObject({ camera: { eye: [0, -3000, 1600], target: camera.target, lens: 50 }, sectionBox: {} });
    expect(view(id).camera!.upright).toBeUndefined();
    expect(raw('view.edit', { viewId: id, camera: { target: [0, -3000, 1600] } }).ok).toBe(false);
    expect(raw('view.edit', { viewId: id, camera: { lens: 5 } }).ok).toBe(false);
    const basic = store.query().views()[0]!;
    expect(raw('view.edit', { viewId: basic.id, camera: { lens: 35 } }).ok).toBe(false);
    expect(raw('view.delete', { viewId: basic.id }).ok).toBe(false);
    expect(raw('view.create', { viewType: '3d' }).ok).toBe(false);
    expect(raw('view.delete', { viewId: id }).ok).toBe(true);
  });
  it('기본 3D 뷰가 늘 먼저, 저장하고 열기, 버전 13 문서', async () => {
    const { run, store } = setup();
    run('view.create', { viewType: '3d', name: '가', camera });
    expect(store.query().views()[0]!.name).toBe('3D 뷰');
    expect(await unpackObm(await packObm(store.doc, 'test'))).toEqual(store.doc);
    expect(readModel({ ...createEmptyModel(), version: 13 }).version).toBe(MODEL_VERSION);
  });
});
