// 표면 무늬(줄눈): 재료의 값, 맞춘 자리가 요소를 따라가기, 면 안의 줄눈 (결정사항 2027-01-01 (2))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { jointLines, nearestJoint, surfaceAxes, surfaceChart, surfaceOrigin } from '../../src/geometry/surface';
import { BRICK_SURFACE, createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { validateModel } from '../../src/model/validate';

function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const tryRun = (command: string, args: object): any => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => { const r = tryRun(command, args); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
  const q = () => store.query();
  const brick = () => q().materials().find((m) => m.name === '벽돌')!;
  const id = run('extrusion.create', { levelId: q().levels()[0]!.id, profile: [[0, 0], [2000, 0], [2000, 300], [0, 300]], height: 1000 }).elementId;
  const anchors = () => q().get(id, 'element')!.surfaceAnchors;
  return { registry, store, run, tryRun, q, brick, id, anchors };
}

describe('재료의 표면 무늬', () => {
  it('새 프로젝트의 벽돌은 190 × 57, 줄눈 10, 반 장씩. 바꾸고 없앨 수 있다', () => {
    const { store, registry, run, tryRun, brick } = setup();
    expect(brick().surface).toEqual(BRICK_SURFACE);
    run('material.edit', { materialId: brick().id, surface: { width: 230, height: 57, joint: 8, shift: 0.25, color: '#D0C8C0' } });
    expect(brick().surface).toEqual({ width: 230, height: 57, joint: 8, shift: 0.25, color: '#d0c8c0' });
    run('material.edit', { materialId: brick().id, cutWeight: 0.2 });
    expect(brick().surface?.width).toBe(230);
    expect(tryRun('material.edit', { materialId: brick().id, surface: { width: 0, height: 0, joint: 5, shift: 0 } })).toMatchObject({ ok: false });
    expect(tryRun('material.edit', { materialId: brick().id, surface: { width: 2, height: 57, joint: 5, shift: 0 } })).toMatchObject({ ok: false });
    run('material.edit', { materialId: brick().id, surface: null });
    expect('surface' in brick()).toBe(false);
    expect(validateModel(store.doc, registry)).toEqual([]);
  });
});

describe('맞춘 자리', () => {
  it('면의 방향마다 하나. 옮기고 돌리고 대칭하면 따라가고, 되돌릴 수 있다', () => {
    const { store, registry, run, tryRun, id, anchors } = setup();
    run('surface.align', { ids: [id], normal: [0, -2, 0], at: [100, 0, 30] });
    run('surface.align', { ids: [id], normal: [1, 0, 0], at: [2000, 50, 30] });
    run('surface.align', { ids: [id], normal: [0, -1, 0], at: [120, 0, 30] });
    expect(anchors()).toHaveLength(2);
    expect(anchors()!.find((a) => a.normal[1] === -1)!.at).toEqual([120, 0, 30]);
    run('elements.move', { ids: [id], delta: [10, 20, 5] });
    expect(anchors()!.find((a) => a.normal[1] === -1)!.at).toEqual([130, 20, 35]);
    run('elements.rotate', { ids: [id], center: [0, 0], angle: 90 });
    expect(anchors()!.find((a) => a.normal[0] === 1)!.at).toEqual([-20, 130, 35]);
    run('elements.mirror', { ids: [id], axis: [[0, 0], [0, 1000]], copy: false });
    expect(anchors()!.find((a) => a.normal[0] === -1)!.at).toEqual([20, 130, 35]);
    expect(validateModel(store.doc, registry)).toEqual([]);
    run('surface.align', { ids: [id], normal: [-1, 0, 0], at: null });
    expect(anchors()).toHaveLength(1);
    run('surface.align', { ids: [id], at: null });
    expect(anchors()).toBeUndefined();
    expect(tryRun('surface.align', { ids: [id], at: [0, 0, 0] })).toMatchObject({ ok: false });
  });
});

describe('줄눈의 자리', () => {
  it('밖에서 볼 때 오른쪽이 u, 위가 v', () => {
    const near = (a: readonly number[], b: readonly number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!));
    near(surfaceAxes([0, -1, 0]).u, [1, 0, 0]);
    near(surfaceAxes([0, -1, 0]).v, [0, 0, 1]);
    near(surfaceAxes([1, 0, 0]).u, [0, 1, 0]);
    expect(surfaceAxes([0, 0, 1])).toEqual({ u: [1, 0, 0], v: [0, 1, 0] });
  });
  it('맞춘 적이 없으면 높이 0에 한 단의 밑이 온다. 방향이 조금 달라져도 맞춘 자리를 쓴다', () => {
    expect(surfaceOrigin(BRICK_SURFACE, [0, -1, 0], undefined)).toEqual([-5, -5]);
    const a = [{ normal: [0, -1, 0] as const, at: [300, 0, 40] as const }];
    expect(surfaceOrigin(BRICK_SURFACE, [0, -1, 0], a)).toEqual([300, 40]);
    expect(surfaceOrigin(BRICK_SURFACE, [Math.sin(0.2), -Math.cos(0.2), 0], a)[1]).toBeCloseTo(40);
    expect(surfaceOrigin(BRICK_SURFACE, [1, 0, 0], a)).toEqual([-5, -5]);
  });
  it('가장 가까운 줄눈: 둘째 단은 반 장 어긋난다', () => {
    expect(nearestJoint(BRICK_SURFACE, [0, 0], [190, 20])).toMatchObject({ u: 200, v: 0, row: 0 });
    expect(nearestJoint(BRICK_SURFACE, [0, 0], [290, 80])).toMatchObject({ u: 300, v: 67, row: 1 });
  });
  it('네모 면(삼각형 둘) 안의 줄눈: 이어진 줄은 하나로, 세로는 단마다', () => {
    const tris = [0, 0, 1000, 0, 1000, 134, 0, 0, 1000, 134, 0, 134];
    const l = jointLines(BRICK_SURFACE, [0, 0], tris, false);
    const flat = l.filter((s) => s[1] === s[3] && s[1] > 1 && s[1] < 133);
    expect(flat).toHaveLength(1);
    expect(flat[0]![0]).toBeCloseTo(0);
    expect(flat[0]![2]).toBeCloseTo(1000);
    const up = l.filter((s) => s[0] === s[2] && s[0] > 1 && s[0] < 999);
    expect(up.filter((s) => s[3] < 68).map((s) => s[0])).toEqual([200, 400, 600, 800]);
    expect(up.filter((s) => s[1] > 66).map((s) => s[0]).sort((a, b) => a - b)).toEqual([100, 300, 500, 700, 900]);
    expect(jointLines(BRICK_SURFACE, [0, 0], tris, true).length).toBeGreaterThan(l.length * 1.5);
    // 세로줄만: 바닥부터 꼭대기까지 한 줄
    const heads = jointLines({ width: 150, height: 0, joint: 5, shift: 0 }, [0, 0], tris, false).filter((s) => s[0] > 1 && s[0] < 999);
    expect(heads).toHaveLength(6);
    expect(heads.every((s) => s[0] === s[2] && s[1] < 0.01 && s[3] > 133.99)).toBe(true);
    // 가로줄만
    expect(jointLines({ width: 0, height: 50, joint: 0, shift: 0 }, [0, 0], tris, false).every((s) => s[1] === s[3])).toBe(true);
  });
});

describe('휜 벽의 줄눈', () => {
  const arc = { c: [1000, 0] as const, mid: -Math.PI / 2 };
  const on = (r: number, deg: number, z = 0) => [1000 + r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180), z] as const;
  const out = (deg: number, k = 1) => [k * Math.cos((deg * Math.PI) / 180), k * Math.sin((deg * Math.PI) / 180), 0] as const;
  it('볼록한 쪽과 오목한 쪽 모두 밖에서 볼 때 오른쪽이 u이고, 거리는 그 면의 원둘레', () => {
    const a = surfaceChart(out(-90), on(3000, -90), arc);
    expect(a.side).toBe(1);
    expect(a.uv(on(3000, -80, 50))[0] - a.uv(on(3000, -90))[0]).toBeCloseTo((3000 * Math.PI) / 18);
    expect(a.uv(on(3000, -80, 50))[1]).toBe(50);
    const b = surfaceChart(out(-90, -1), on(2800, -90), arc);
    expect(b.side).toBe(-1);
    expect(b.uv(on(2800, -80))[0] - b.uv(on(2800, -90))[0]).toBeCloseTo((-2800 * Math.PI) / 18);
    // 가운데에서 반 바퀴까지는 끊기지 않는다
    expect(a.uv(on(3000, 80))[0] - a.uv(on(3000, -260 + 10))[0]).toBeCloseTo((3000 * 330 * Math.PI) / 180);
  });
  it('벽 끝의 평평한 면은 펴지 않는다', () => {
    expect(surfaceChart([0, 1, 0], [4000, 0, 0], arc).side).toBe(0);
  });
  it('맞춘 자리는 볼록한 쪽과 오목한 쪽에 하나씩. 벽을 돌리면 따라간다', () => {
    const { run, q, brick } = setup();
    const typeId = q().all('type').find((t) => t.ifcClass === 'IfcWallType')!.id;
    const [id] = run('wall.create', { levelId: q().levels()[0]!.id, typeId, height: 1000, lines: [{ a: [4000, 0], b: [-2000, 0], mid: [1000, -3000] }] }).elementIds;
    const anchors = () => q().get(id, 'element')!.surfaceAnchors!;
    run('surface.align', { ids: [id], normal: out(-90), at: on(3000, -90, 10) });
    run('surface.align', { ids: [id], normal: out(-60, -1), at: on(2800, -60, 20) });
    run('surface.align', { ids: [id], normal: out(-40), at: on(3000, -40, 30) });
    expect(anchors().map((a) => a.at[2]).sort()).toEqual([20, 30]);
    const at = (c: readonly [number, number], deg: number) => surfaceChart(out(deg), [c[0] + 3000 * out(deg)[0], c[1] + 3000 * out(deg)[1], 0], { c, mid: (deg * Math.PI) / 180 });
    expect(at([1000, 0], -40).origin(brick().surface!, anchors())).toEqual([expect.closeTo((-40 * Math.PI * 3000) / 180, 1), 30]);
    run('elements.rotate', { ids: [id], center: [0, 0], angle: 90 });
    expect(at([0, 1000], 50).origin(brick().surface!, anchors())).toEqual([expect.closeTo((50 * Math.PI * 3000) / 180, 1), 30]);
  });
});
