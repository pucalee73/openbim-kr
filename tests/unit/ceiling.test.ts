// 천장: 방 찾기, 플레넘, 막음판, 벽과의 관계, 따라오기, 공기로 채운 레이어와 비운 레이어 (결정사항 2026-12-26 (11))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel } from '../../src/ifc/fromModel';
import { readModel } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { FloorJoins, roomAt } from '../../src/model/floorJoin';
import { elementParts } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { profileArea } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import { AIR, MODEL_VERSION, type Point2 } from '../../src/model/types';
import { validateModel } from '../../src/model/validate';

function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  let affected: ReadonlySet<GlobalId> = new Set();
  store.subscribe((e) => (affected = e.affected.regenerate));
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  run('level.create', { elevation: 3300 });
  const [l1, l2] = q().levels().map((l) => l.id) as [GlobalId, GlobalId];
  const type = (c: string, n = '') => q().all('type').find((x) => x.ifcClass === c && x.name.includes(n))!.id;
  const J = () => FloorJoins.of(q(), registry);
  // 외벽: 선 = 구조 중심, 안쪽 마감면은 선에서 150 안쪽
  const ring = [{ a: [0, 0], b: [0, 4000] }, { a: [0, 4000], b: [6000, 4000] }, { a: [6000, 4000], b: [6000, 0] }, { a: [6000, 0], b: [0, 0] }];
  const walls: GlobalId[] = run('wall.create', { levelId: l1, typeId: type('IfcWallType', '외벽'), lines: ring, topLevelId: l2 }).elementIds;
  const slab: GlobalId = run('floor.create', { levelId: l2, typeId: type('IfcSlabType', '주택'), profiles: [{ profile: [[-100, -100], [6100, -100], [6100, 4100], [-100, 4100]] }] }).elementIds[0];
  const ceilType = type('IfcCoveringType', '각상');
  const solids = (id: GlobalId) => J().shape(id)!.solids;
  const box = (id: GlobalId) => ((p) => [Math.min(...p.map((x) => x[0])), Math.min(...p.map((x) => x[1])), Math.max(...p.map((x) => x[0])), Math.max(...p.map((x) => x[1]))].map(Math.round))((q().get(id, 'element')!.recipe as unknown as { profile: { outer: Point2[] } }).profile.outer);
  const ok = () => expect(validateModel(store.doc, registry)).toEqual([]);
  return { registry, store, run, q, l1, l2, type, J, walls, slab, ceilType, solids, box, ok, affected: () => affected };
}

describe('천장', () => {
  it('방을 고르면 벽 마감선까지. 플레넘은 슬라브 밑면까지 저절로, 매스는 석고보드뿐', () => {
    const s = setup();
    const id = s.run('ceiling.createInRoom', { levelId: s.l1, typeId: s.ceilType, at: [3000, 2000] }).elementId;
    expect(s.box(id)).toEqual([150, 150, 5850, 3850]);
    // 슬라브 밑면 = 3300 - 270 = 3030, 천장 윗면 = 2400 + 50
    expect(s.J().plenum(id)).toEqual({ min: expect.closeTo(580, 3), max: expect.closeTo(580, 3), open: false });
    const list = s.solids(id);
    expect(list.map((x) => [x.z0, x.z1])).toEqual([[0, 19]]); // 각상 자리와 플레넘은 비어 있고, 가장자리는 다 벽에 닿아 막음판이 없다
    expect(s.q().derived(s.q().get(id, 'element')!, s.registry)!.volume).toBeCloseTo(5700 * 3700 * 19, 0);
    s.ok();
  });

  it('천장고를 지키고 플레넘이 바뀐다: 레벨·슬라브 두께·천장고', () => {
    const s = setup();
    const id = s.run('ceiling.createInRoom', { levelId: s.l1, typeId: s.ceilType, at: [3000, 2000], height: 2500 }).elementId;
    expect(s.J().plenum(id)!.min).toBeCloseTo(480, 3);
    s.run('level.edit', { levelId: s.l2, elevation: 3500 });
    expect(s.J().plenum(id)!.min).toBeCloseTo(680, 3);
    expect(s.q().get(id, 'element')!.params.baseOffset).toBe(2500);
    s.run('floor.setType', { ids: [s.slab], typeId: s.type('IfcSlabType', '콘크리트 슬라브') });
    expect(s.J().plenum(id)!.min).toBeCloseTo(800, 3);
    s.run('params.set', { id, params: { baseOffset: 3400 } });
    expect(s.J().plenum(id)!.min).toBeCloseTo(-100, 3); // 파고듦
    s.run('elements.delete', { ids: [s.slab] });
    expect(s.J().plenum(id)).toBeNull();
  });

  it('벽에 닿지 않는 가장자리만 슬라브까지 막는다. 끄면 없고, 슬라브가 바뀌면 다시 계산한다', () => {
    const s = setup();
    // 서쪽 절반만: 오른쪽 변(x = 3000)이 열려 있다
    const id = s.run('ceiling.create', { levelId: s.l1, typeId: s.ceilType, profiles: [{ profile: [[150, 150], [3000, 150], [3000, 3850], [150, 3850]] }] }).elementIds[0];
    const side = () => s.solids(id).filter((x) => x.z1 > 20);
    expect(side()).toHaveLength(1);
    expect([side()[0]!.z0, side()[0]!.z1]).toEqual([19, 630]);
    expect(Math.abs(profileArea(side()[0]!.profile))).toBeCloseTo(19 * 3700, 0);
    s.run('level.edit', { levelId: s.l2, elevation: 3500 });
    expect(s.affected().has(id)).toBe(true);
    expect(side()[0]!.z1).toBeCloseTo(830, 3);
    // 옆에 같은 높이의 천장이 이어지면 사이는 막지 않는다
    const b = s.run('ceiling.create', { levelId: s.l1, typeId: s.ceilType, profiles: [{ profile: [[3000, 150], [5850, 150], [5850, 3850], [3000, 3850]] }] }).elementIds[0];
    expect(s.affected().has(id)).toBe(true);
    expect(side()).toHaveLength(0);
    s.run('params.set', { id: b, params: { baseOffset: 2200 } });
    expect(side()).toHaveLength(1);
    s.run('params.set', { id, params: { closeEdges: false } });
    expect(side()).toHaveLength(0);
    s.ok();
  });

  it('벽과 1 mm 안쪽으로 떨어진 가장자리도 닿은 것으로 본다', () => {
    const s = setup();
    const id = s.run('ceiling.create', { levelId: s.l1, typeId: s.ceilType, profiles: [{ profile: [[150.5, 150.5], [5849.5, 150.5], [5849.5, 3849.5], [150.5, 3849.5]] }] }).elementIds[0];
    expect(s.solids(id).filter((x) => x.z1 > 20)).toHaveLength(0);
  });

  it('안으로 꺾인 가장자리와 뚫린 자리의 막음판은 모서리에서 이어진다', () => {
    const s = setup();
    const area = (id: GlobalId) => s.solids(id).filter((x) => x.z1 > 20).reduce((n, x) => n + Math.abs(profileArea(x.profile)), 0);
    const L = s.run('ceiling.create', { levelId: s.l1, typeId: s.ceilType, profiles: [{ profile: [[150, 150], [5850, 150], [5850, 2000], [3000, 2000], [3000, 3850], [150, 3850]] }] }).elementIds[0];
    expect(area(L)).toBeCloseTo(2850 * 19 + 1850 * 19 + 19 * 19, 0);
    s.run('elements.delete', { ids: [L] });
    const H = s.run('ceiling.create', { levelId: s.l1, typeId: s.ceilType, profiles: [{ profile: [[150, 150], [5850, 150], [5850, 3850], [150, 3850]], holes: [{ profile: [[2000, 1000], [3000, 1000], [3000, 2000], [2000, 2000]] }] }] }).elementIds[0];
    expect(area(H)).toBeCloseTo(1038 ** 2 - 1000 ** 2, 0);
  });

  it('경사 슬라브 밑에서는 막음판이 슬라브를 따라 기운다', () => {
    const s = setup();
    s.run('floor.setSlope', { elementId: s.slab, slope: { a: [0, 0], b: [0, 4000], za: 0, zb: -200 } });
    const id = s.run('ceiling.create', { levelId: s.l1, typeId: s.ceilType, profiles: [{ profile: [[150, 150], [3000, 150], [3000, 3850], [150, 3850]] }] }).elementIds[0];
    const p = s.J().plenum(id)!;
    expect(p.max - p.min).toBeCloseTo((3700 / 4000) * 200, 1);
    expect(s.solids(id).some((x) => x.hi && x.lo)).toBe(true);
  });

  it('칸막이 위로 그린 천장은 벽 자리를 비우고, 칸막이를 옮기면 방 경계가 따라간다', () => {
    const s = setup();
    const part = s.run('wall.create', { levelId: s.l1, typeId: s.type('IfcWallType', '칸막이'), lines: [{ a: [3000, 0], b: [3000, 4000] }], topLevelId: s.l2 }).elementIds[0];
    const whole = s.run('ceiling.create', { levelId: s.l1, typeId: s.ceilType, profiles: [{ profile: [[150, 150], [5850, 150], [5850, 3850], [150, 3850]] }] }).elementIds[0];
    const area = s.solids(whole).filter((x) => x.z0 === 0).reduce((n, x) => n + Math.abs(profileArea(x.profile)), 0);
    expect(area).toBeCloseTo((5700 - 103) * 3700, 0);
    s.run('elements.delete', { ids: [whole] });
    const id = s.run('ceiling.createInRoom', { levelId: s.l1, typeId: s.ceilType, at: [1000, 1000] }).elementId;
    expect(s.box(id)[2]).toBe(Math.round(3000 - 51.5));
    s.run('elements.move', { ids: [part], delta: [500, 0, 0] });
    expect(s.box(id)[2]).toBe(Math.round(3500 - 51.5));
    s.ok();
  });

  it('열린 방은 거부하고, 떨어져 선 벽은 구멍이 된다', () => {
    const s = setup();
    expect(() => s.run('ceiling.createInRoom', { levelId: s.l1, typeId: s.ceilType, at: [9000, 2000] })).toThrow(/ceiling.noRoom/);
    s.run('wall.create', { levelId: s.l1, typeId: s.type('IfcWallType', '내벽'), lines: [{ a: [2500, 2000], b: [3500, 2000] }], topLevelId: s.l2 });
    const r = roomAt(s.q(), s.registry, [1000, 1000], 2420)!;
    expect(r.holes).toHaveLength(1);
    expect(roomAt(s.q(), s.registry, [3000, 2000], 2420)).toBeNull(); // 벽 속
  });

  it('유형: 플레넘은 맨 위에 비운 레이어로만. 쓰는 유형과 마지막 유형은 못 지운다', () => {
    const s = setup();
    const board = { thickness: 9.5, part: 'interior' };
    expect(() => s.run('ceilingType.create', { name: '가', layers: [board, { thickness: 300, part: 'interior', gap: true, variable: true }] })).toThrow();
    expect(() => s.run('ceilingType.create', { name: '나', layers: [{ thickness: 300, part: 'interior', variable: true }, board] })).toThrow();
    const typeId = s.run('ceilingType.create', { name: '직천장', layers: [board] }).typeId;
    const id = s.run('ceiling.createInRoom', { levelId: s.l1, typeId, at: [3000, 2000], height: 3020.5 }).elementId;
    expect(s.J().plenum(id)!.min).toBeCloseTo(0, 3); // 슬라브 밑에 바로 붙음
    expect(() => s.run('ceilingType.delete', { typeId })).toThrow(/inUse/);
    expect(() => s.run('elements.explode', { ids: [id] })).toThrow(/notLayered/);
  });

  it('IFC: IfcCovering CEILING, 천장고와 플레넘, 레이어 묶음에는 플레넘을 뺀다', () => {
    const s = setup();
    s.run('ceiling.createInRoom', { levelId: s.l1, typeId: s.ceilType, at: [3000, 2000] });
    const ifc = exportExtrusionsIfc(extrusionInputsFromModel(s.store.doc, s.registry), { projectName: 'x', fileName: 'x.ifc' });
    expect(ifc).toMatch(/=IFCCOVERING\(.*\.CEILING\.\)/);
    expect(ifc).toMatch(/=IFCCOVERINGTYPE\(.*\.CEILING\.\)/);
    expect(ifc).toContain("'CeilingHeight',$,IFCLENGTHMEASURE(2400.)");
    expect(ifc).toContain("'PlenumHeight',$,IFCLENGTHMEASURE(580.)");
    expect(ifc).toContain('.AXIS3.,.NEGATIVE.,50.,$)');
  });
});

describe('공기로 채운 레이어', () => {
  it('벽의 공기층과 각상에는 투명한 매스가 있고, 물량과 IFC 형상에서는 뺀다', () => {
    const s = setup();
    const el = s.q().get(s.walls[0]!, 'element')!;
    const air = elementParts(el, s.registry, s.q()).filter((p) => p.finish === AIR);
    expect(air.map((p) => s.q().get(p.material!, 'material')!.name).sort()).toEqual(['각상', '공기층']);
    const all = s.solids(el.id).reduce((n, x) => n + Math.abs(profileArea(x.profile)) * (x.z1 - x.z0), 0);
    const real = s.solids(el.id).filter((x) => x.finish !== AIR).reduce((n, x) => n + Math.abs(profileArea(x.profile)) * (x.z1 - x.z0), 0);
    expect(all).toBeGreaterThan(real);
    expect(s.q().derived(el, s.registry)!.volume).toBeCloseTo(real, 0);
    const input = extrusionInputsFromModel(s.store.doc, s.registry).find((x) => x.globalId === el.id)!;
    expect(input.volume).toBeCloseTo(real, 0);
    expect(input.parts!.some((p) => p.finish === AIR || p.material === '공기층')).toBe(false);
  });

  it('비움으로 바꾸면 매스가 없다. 공기만으로는 유형을 만들 수 없다', () => {
    const s = setup();
    const id = s.type('IfcWallType', '외벽');
    const layers = s.q().get(id, 'type')!.layers!.map(({ air, ...l }) => (air ? { ...l, gap: true } : l));
    s.run('wallType.edit', { typeId: id, layers });
    expect(s.solids(s.walls[0]!).some((x) => x.finish === AIR)).toBe(false);
    expect(() => s.run('wallType.create', { name: '공기', layers: [{ thickness: 30, part: 'none', air: true }] })).toThrow();
  });

  it('예전 파일: 벽의 빈 자리는 공기로, 천장 유형이 들어온다', () => {
    const doc = createEmptyModel();
    const entities = Object.fromEntries(
      Object.entries(doc.entities).filter(([, e]) => !(e.kind === 'type' && e.ifcClass === 'IfcCoveringType'))
        .map(([k, e]) => [k, e.kind === 'type' && e.layers ? { ...e, layers: e.layers.map(({ air, ...l }) => (air ? { ...l, gap: true } : l)) } : e]),
    );
    const up = readModel({ ...doc, version: 14, entities });
    expect(up.version).toBe(MODEL_VERSION);
    const types = Object.values(up.entities).filter((e) => e.kind === 'type');
    expect(types.filter((x) => x.ifcClass === 'IfcCoveringType')).toHaveLength(2);
    expect(types.filter((x) => x.ifcClass === 'IfcWallType').flatMap((x) => x.layers!).filter((l) => l.gap)).toEqual([]);
    expect(Object.values(up.entities).filter((e) => e.kind === 'material' && e.name === '석고보드')).toHaveLength(1);
    expect(validateModel(up, createDefaultRegistry())).toEqual([]);
  });
});
