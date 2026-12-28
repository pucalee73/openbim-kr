// 치수: 재는 자리를 찾고, 모델이 바뀌면 따라가고, 지운 것은 정리하는가
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { dimensionCandidates, dimensionLayout, dimensionText, type DrawingView } from '../../src/model/dimension';
import { createEmptyModel } from '../../src/model/factory';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { DimensionRef } from '../../src/model/types';
import { hasErrors, validateModel } from '../../src/model/validate';

function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const raw = (command: string, args: object): any => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => {
    const r = raw(command, args);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const levelId = q().levels()[0]!.id;
  const plan = q().views().find((v) => v.viewType === 'plan')!.id;
  const type = (n: string) => q().all('type').find((t) => t.ifcClass === 'IfcWallType' && t.name.startsWith(n))!.id;
  const wall = (n: string, a: number[], b: number[], more: object = {}): GlobalId => run('wall.create', { levelId, typeId: type(n), lines: [{ a, b }], ...more }).elementIds[0];
  const values = (id: string) => dimensionLayout(q().get(id, 'dimension')!, q(), registry)?.values.map((v) => Math.round(v * 100) / 100);
  return { registry, store, raw, run, q, levelId, plan, wall, values };
}
const W = (id: GlobalId, at: string) => ({ kind: 'wall', id, at }) as DimensionRef;

describe('평면도', () => {
  it('벽의 구조면·마감면·중심을 한 줄로 잰다. 고른 차례와 상관없고, 벽을 옮기면 따라간다', () => {
    const s = setup();
    const a = s.wall('외벽', [0, 5000], [0, 0]); // 바깥 = 왼쪽(+x가 아니라 진행 방향의 왼쪽)
    const b = s.wall('내벽', [4000, 0], [4000, 5000]);
    const r = s.run('dimension.create', { viewId: s.plan, refs: [W(b, 'coreCenter'), W(a, 'coreCenter')], through: [100, -800] });
    expect(r.values).toEqual([4000]);
    const all = s.run('dimension.create', { viewId: s.plan, refs: ['finishExterior', 'coreExterior', 'coreInterior', 'finishInterior'].map((x) => W(a, x)), through: [0, -1200] });
    expect([...all.values].sort((x: number, y: number) => x - y)).toEqual([50, 200, 220]);
    s.run('elements.move', { ids: [b], delta: [350, 0], detach: true });
    expect(s.values(r.dimensionId)).toEqual([4350]);
    s.store.undo();
    expect(s.values(r.dimensionId)).toEqual([4000]);
  });

  it('창의 끝과 벽의 끝, 경계의 변, 점. 창을 옮기고 넓히면 숫자가 바뀐다', () => {
    const s = setup();
    const w = s.wall('내벽', [0, 0], [6000, 0]);
    const typeId = s.q().familyTypes(s.q().families('window')[0]!.id)[0]!.id;
    const win = s.run('opening.place', { hostId: w, typeId, at: [2000, 0] }).elementId;
    const width = Number(s.q().typeOf(win)!.values!.W ?? 1200);
    const O = (at: string) => ({ kind: 'opening', id: win, at });
    const r = s.run('dimension.create', { viewId: s.plan, refs: [{ kind: 'wallEnd', id: w, at: 'a' }, O('left'), O('right'), { kind: 'wallEnd', id: w, at: 'b' }], through: [0, 900] });
    expect(r.values.reduce((x: number, y: number) => x + y, 0)).toBeCloseTo(6000, 6);
    expect(r.values[1]).toBeCloseTo(width, 6);
    const c = s.run('dimension.create', { viewId: s.plan, refs: [{ kind: 'wallEnd', id: w, at: 'a' }, O('center')], through: [0, 1500] });
    const was = c.values[0];
    s.run('opening.edit', { elementId: win, at: [3000, 0] });
    expect(Math.abs(s.values(c.dimensionId)![0]! - was)).toBeGreaterThan(500);
    const box = s.run('extrusion.create', { levelId: s.levelId, profile: [[0, 1000], [2500, 1000], [2500, 3000], [0, 3000]], height: 500 }).elementId;
    expect(s.run('dimension.create', { viewId: s.plan, refs: [{ kind: 'edge', id: box, at: '1/4' }, { kind: 'edge', id: box, at: '3/4' }], through: [0, 3500] }).values).toEqual([2500]);
    expect(s.run('dimension.create', { viewId: s.plan, refs: [{ kind: 'point', at: [0, 0] }, { kind: 'point', at: [300, 400] }], through: [500, 0], dir: [0, 1] }).values).toEqual([400]);
  });

  it('비스듬한 벽은 벽에 수직으로 재고, 나란하지 않은 것과 같은 자리는 거부한다', () => {
    const s = setup();
    const a = s.wall('내벽', [0, 0], [3000, 3000]);
    const b = s.wall('내벽', [2000, 0], [5000, 3000]);
    expect(s.run('dimension.create', { viewId: s.plan, refs: [W(a, 'coreCenter'), W(b, 'coreCenter')], through: [0, 0] }).values[0]).toBeCloseTo(2000 * Math.SQRT1_2, 6);
    const c = s.wall('내벽', [9000, 0], [9000, 3000]);
    const code = (args: object) => s.raw('dimension.create', { viewId: s.plan, through: [0, 0], ...args }).code;
    expect(code({ refs: [W(a, 'coreCenter'), W(c, 'coreCenter')] })).toBe('dimension.parallel');
    expect(code({ refs: [W(a, 'coreCenter'), W(a, 'wallCenter')] })).toBe('dimension.zero');
    expect(code({ refs: [W(a, 'coreCenter'), { kind: 'level', id: s.levelId }] })).toBe('dimension.ref');
    expect(code({ viewId: s.q().views()[0]!.id, refs: [W(a, 'coreCenter'), W(b, 'coreCenter')] })).toBe('dimension.view');
  });

  it('벽 하나를 돌려 나란하지 않게 되면 잴 수 없다고 알리고, 함께 돌리면 따라 돈다', () => {
    const s = setup();
    const a = s.wall('내벽', [0, 0], [0, 3000]);
    const b = s.wall('내벽', [4000, 0], [4000, 3000]);
    const { dimensionId } = s.run('dimension.create', { viewId: s.plan, refs: [W(a, 'coreCenter'), W(b, 'coreCenter')], through: [0, -500] });
    s.run('elements.rotate', { ids: [a, b], center: [0, 0], angle: 30 });
    expect(s.values(dimensionId)).toEqual([4000]);
    s.run('elements.rotate', { ids: [a], center: [0, 0], angle: 10 });
    expect(s.values(dimensionId)).toBeUndefined();
    expect(hasErrors(validateModel(s.store.doc, s.registry))).toBe(false);
  });
});

describe('옆에서 본 뷰', () => {
  it('레벨과 바닥 면, 벽의 면, 창의 높이를 잰다', () => {
    const s = setup();
    const up = s.run('level.create', { elevation: 3300 }).levelId;
    const w = s.wall('외벽', [5000, 0], [0, 0], { topLevelId: up });
    const x = s.wall('내벽', [0, 3000], [0, 0], { topLevelId: up });
    const f = s.run('floor.create', { levelId: up, typeId: s.q().all('type').find((t) => t.ifcClass === 'IfcSlabType')!.id, profiles: [{ profile: [[0, 0], [5000, 0], [5000, 4000], [0, 4000]] }] }).elementIds[0];
    const front = s.run('view.create', { viewType: 'section', line: [[-1000, 1500], [6000, 1500]], depth: 4000 }).viewId;
    expect(s.run('dimension.create', { viewId: front, refs: [{ kind: 'level', id: s.levelId }, { kind: 'plate', id: f, at: 'slabBottom' }, { kind: 'plate', id: f, at: 'slabTop' }, { kind: 'level', id: up }], through: [-500, 0] }).values).toEqual([3300 - 270, 150, 120]);
    expect(s.run('dimension.create', { viewId: front, refs: [W(x, 'coreExterior'), W(x, 'coreInterior')], through: [0, 1000] }).values).toEqual([200]);
    expect(s.raw('dimension.create', { viewId: front, refs: [W(w, 'coreExterior'), W(w, 'coreInterior')], through: [0, 1000] }).code).toBe('dimension.ref');
    const list = dimensionCandidates(s.q().get(front, 'view') as DrawingView, s.q(), s.registry, () => true);
    expect(list.filter((c) => c.ref.kind === 'wall' && c.ref.id === x).length).toBeGreaterThan(3);
    // 레벨을 올리면 따라간다
    const h = s.run('dimension.create', { viewId: front, refs: [{ kind: 'level', id: s.levelId }, { kind: 'wallZ', id: x, at: 'top' }], through: [-900, 0] }).dimensionId;
    s.run('level.edit', { levelId: up, elevation: 3600 });
    expect(s.values(h)).toEqual([3600]);
  });
});

describe('정리와 저장', () => {
  it('지운 요소의 자리는 빠지고, 잴 것이 하나만 남으면 치수도 지워진다. 실행 취소는 1단계', () => {
    const s = setup();
    const ids = [0, 2000, 5000].map((x) => s.wall('내벽', [x, 0], [x, 3000]));
    const { dimensionId } = s.run('dimension.create', { viewId: s.plan, refs: ids.map((id) => W(id, 'coreCenter')), through: [0, -500] });
    s.run('elements.delete', { ids: [ids[1]] });
    expect(s.values(dimensionId)).toEqual([5000]);
    s.store.undo();
    expect(s.values(dimensionId)).toEqual([2000, 3000]);
    s.run('elements.delete', { ids: [ids[1], ids[2]] });
    expect(s.q().get(dimensionId, 'dimension')).toBeUndefined();
    s.store.undo();
    const sec = s.run('view.create', { viewType: 'section', line: [[-1000, 1500], [6000, 1500]], depth: 100 }).viewId;
    const d = s.run('dimension.create', { viewId: sec, refs: ids.map((id) => W(id, 'coreCenter')), through: [0, 500] }).dimensionId;
    s.run('view.delete', { viewId: sec });
    expect([!!s.q().get(d, 'dimension'), !!s.q().get(dimensionId, 'dimension')]).toEqual([false, true]);
  });

  it('유형: 만들고 고치고, 쓰는 유형과 마지막 유형은 지우지 못한다. 저장했다 열어도 그대로', async () => {
    const s = setup();
    const first = s.q().dimensionTypes()[0]!;
    expect(first).toMatchObject({ name: '기본 치수', textSize: 2.5, widthFactor: 1 });
    expect(s.raw('dimensionType.delete', { typeId: first.id }).code).toBe('dimensionType.last');
    const { typeId } = s.run('dimensionType.create', { name: '사무소', font: '나눔고딕', textSize: 3, tick: 'dot', bold: true, comma: false });
    const ids = [0, 2000].map((x) => s.wall('내벽', [x, 0], [x, 3000]));
    s.run('dimension.create', { viewId: s.plan, refs: ids.map((id) => W(id, 'coreCenter')), through: [0, -500], typeId });
    expect(s.raw('dimensionType.delete', { typeId }).code).toBe('dimensionType.inUse');
    s.run('dimensionType.edit', { typeId, font: null, comma: true, bold: false });
    expect(s.q().get(typeId, 'dimensionType')).toEqual({ kind: 'dimensionType', id: typeId, name: '사무소', textSize: 3, widthFactor: 1, tick: 'dot', decimals: 1 });
    s.run('view.edit', { viewId: s.plan, scale: 50 });
    expect((await unpackObm(await packObm(s.store.doc, 'test'))).entities).toEqual(s.store.doc.entities);
  });

  it('버전 29 파일을 열면 기본 치수 유형이 생긴다', () => {
    const doc = createEmptyModel();
    const entities = Object.fromEntries(Object.entries(doc.entities).filter(([, e]) => e.kind !== 'dimensionType'));
    const now = readModel({ ...doc, version: 29, entities });
    expect(Object.values(now.entities).filter((e) => e.kind === 'dimensionType')).toHaveLength(1);
  });

  it('숫자: 쉼표, 반올림, 끝의 0', () => {
    const one = { decimals: 1 };
    expect([12345.64, 3000, 9.5, 999.96, 1000000].map((v) => dimensionText(v, one))).toEqual(['12,345.6', '3,000', '9.5', '1,000', '1,000,000']);
    expect(dimensionText(9.5, { decimals: 0 })).toBe('10');
    expect(dimensionText(12345.678, { decimals: 2, comma: false })).toBe('12345.68');
  });
});
