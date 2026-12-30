// 바닥 위에 놓는 패밀리, 되풀이, 층 높이, 경로를 따라가는 형상 (결정사항 2026-12-27 (10))
import { beforeAll, describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { solidsOf } from '../../src/ifc/kernelSolids';
import { OcctKernel } from 'occt-wasm';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { packFamily, unpackFamily } from '../../src/io/familyFile';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { buildFamily, Families, floorFrame, nestCopy, seedFamily } from '../../src/model/family';
import { elementForms } from '../../src/model/forms';
import { newGlobalId, type GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { profileToLoop } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';
import { MODEL_VERSION, type Element, type Family } from '../../src/model/types';

const box = (s: any) => { const p = profileToLoop(s.solid.profile); const [x, y] = [p.map((v) => v[0]), p.map((v) => v[1])]; return [Math.min(...x), Math.min(...y), s.solid.z0, Math.max(...x), Math.max(...y), s.solid.z1].map((v) => Math.round(v * 100) / 100 || 0); };
function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const exec = (command: string, args: object) => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => {
    const r = exec(command, args);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const l1 = q().levels()[0]!.id;
  const family = (n: string): Family => q().families().find((x) => x.name === n)!;
  const type = (n: string, i = 0) => q().familyTypes(family(n).id)[i]!.id;
  const el = (id: GlobalId) => q().get(id, 'element') as Element;
  const place = (n: string, at: readonly [number, number], extra: object = {}): GlobalId => run('component.place', { typeId: type(n), levelId: l1, at, ...extra }).elementId;
  const shape = (id: GlobalId) => Families.of(q(), registry).build(el(id) as any);
  /** 곧은 계단: 단수와 단높이를 층 높이에서 */
  const stair = (over: object = {}) => {
    const [f] = seedFamily('stair', '시험 계단', q().materials()[0]!.id, newGlobalId);
    const { id: _i, kind: _k, ...rest } = f;
    const p = (key: string, dataType: string, value: number, formula?: string) => ({ key, name: `값 ${key}`, dataType, scope: 'type', value, ...(formula ? { formula } : {}) });
    return run('family.save', {
      family: {
        ...rest,
        params: [...f.params.filter((x) => x.key !== 'H'), { key: 'H', name: '높이', dataType: 'length', scope: 'type', value: 1, formula: 'levelH' }, p('T', 'length', 280), p('maxR', 'length', 175), p('n', 'number', 1, 'ceil(levelH / maxR)'), p('R', 'length', 1, 'levelH / n')],
        forms: [{ name: '단', plane: 'side', outer: { rect: ['i*T', 0, '(i + 1)*T', '(i + 1)*R'] }, from: '-W/2', to: 'W/2', material: 'mainMat', repeat: { count: 'n - 1' } }],
        ...over,
      },
      types: [{ name: '폭 1200', values: { W: 1200 } }],
    });
  };
  return { registry, store, exec, run, q, l1, family, type, el, place, shape, stair };
}

describe('책장', () => {
  it('칸 수대로 판이 생기고, 서로 겹치지 않는다', () => {
    const { family, q } = setup();
    const f = family('책장');
    for (const [cols, rows] of [[1, 5], [3, 4]] as const) {
      const s = buildFamily(f, { W: 1600, H: 2100, cols, rows }, {}, floorFrame([0, 0]));
      const by = (n: string) => s.solids.filter((x) => x.id === f.forms.find((y) => y.name === n)!.id);
      expect([by('세로판').length, by('선반').length, by('뒤판').length, by('걸레받이').length]).toEqual([cols + 1, cols * (rows + 1), cols, cols]);
      const all = s.solids.map(box);
      expect([Math.min(...all.map((b) => b[0]!)), Math.max(...all.map((b) => b[3]!)), Math.max(...all.map((b) => b[5]!))]).toEqual([-800, 800, 2100]);
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect([0, 1, 2].every((k) => a[k]! < b[k + 3]! - 0.02 && b[k]! < a[k + 3]! - 0.02)).toBe(false)));
      expect(s.solids.every((x) => x.part === 'furniture')).toBe(true);
    }
    expect(q().families('furniture')).toHaveLength(1);
  });
});

describe('난간', () => {
  it('길이가 어떻든 살의 안목 간격이 한도를 넘지 않는다', () => {
    const { family } = setup();
    const f = family('난간');
    for (const W of [300, 1000, 2000, 2015, 3777]) {
      const s = buildFamily(f, {}, { values: { W } }, floorFrame([0, 0]));
      const uprights = s.solids.filter((x) => ['기둥', '살'].includes(f.forms.find((y) => y.id === x.id)!.name)).map(box).sort((a, b) => a[0]! - b[0]!);
      const gaps = uprights.slice(1).map((b, i) => b[0]! - uprights[i]![3]!);
      expect(Math.max(...gaps)).toBeLessThanOrEqual(100.02);
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.05);
      expect([uprights[0]![0], uprights.at(-1)![3]]).toEqual([-W / 2, W / 2]);
    }
  });

  it('오르는 높이와 내밀기를 주면 손잡이가 꺾이고, 살은 손잡이까지 간다', async () => {
    const { place, shape, run, family, el, registry, q } = setup();
    const id = place('난간', [0, 0]);
    const rail = () => shape(id).solids.find((x) => x.id === family('난간').forms.find((f) => f.name === '손잡이')!.id)!.solid as any;
    expect(rail().path.points).toEqual([[-1000, 0, 1180], [1000, 0, 1180]]); // 내밀기 0: 0인 마디는 빠진다
    run('component.edit', { elementId: id, values: { up: 1200, ext: 300 } });
    expect(rail().path.points).toEqual([[-1300, 0, 1180], [-1000, 0, 1180], [1000, 0, 2380], [1300, 0, 2380]]);
    const s = await kernel.build({ forms: elementForms(el(id), registry, q()) });
    expect([s.valid, s.solids]).toEqual([true, 1]); // 모두 한 덩어리로 이어진다
    expect(s.zRange![1]).toBeCloseTo(2400, 0);
  });
});

describe('놓기와 옮기기', () => {
  it('자리·각도·높이, 돌리기, 대칭, 복사', () => {
    const { place, run, el, shape, l1, exec, type } = setup();
    const id = place('책장', [1000, 2000], { angle: 90, offset: 50 });
    expect(el(id)).toMatchObject({ ifcClass: 'IfcFurniture', name: '책장', recipe: { at: [1000, 2000], angle: 90 }, params: { baseOffset: 50 } });
    const b = shape(id).solids.map(box);
    // 앞(-y)이 90° 돌아 +x를 본다: 폭은 y로
    expect([Math.min(...b.map((x) => x[1]!)), Math.max(...b.map((x) => x[4]!)), Math.max(...b.map((x) => x[3]!))]).toEqual([1600, 2400, 1150]);
    run('elements.rotate', { ids: [id], center: [0, 0], angle: 45 });
    expect((el(id).recipe as any).angle).toBeCloseTo(135, 4);
    // 대칭한 형상 = 형상을 대칭한 것
    const rail = place('난간', [500, 100], { angle: 30, values: { up: 600, ext: 200 } });
    const pts = (i: GlobalId) => (shape(i).solids.at(-1)!.solid as any).path.points as number[][];
    const before = pts(rail);
    const [copy] = run('elements.mirror', { ids: [rail], axis: [[0, 0], [0, 1000]], copy: true }).elementIds;
    pts(copy).forEach((p, i) => [-before[i]![0]!, before[i]![1]!, before[i]![2]!].forEach((v, k) => expect(p[k]).toBeCloseTo(v, 1)));
    expect(exec('component.place', { typeId: type('고정창'), levelId: l1, at: [0, 0] })).toMatchObject({ code: 'component.category' });
    expect(exec('opening.place', { typeId: type('책장'), levelId: l1, free: { angle: 0, thickness: 100 }, at: [0, 0] })).toMatchObject({ code: 'opening.category' });
    expect(exec('opening.edit', { elementId: id, sill: 3 }).ok).toBe(false);
  });
});

describe('층 높이', () => {
  it('위 레벨이 움직이면 단수와 단높이가 다시 정해진다', () => {
    const { stair, run, l1, shape, q } = setup();
    const { typeIds } = stair();
    const id = run('component.place', { typeId: typeIds[0], levelId: l1, at: [0, 0] }).elementId;
    const top = () => { const s = shape(id).solids; return [s.length, Math.max(...s.map((x) => Math.max(...profileToLoop(x.solid.profile!).map((p) => p[1]), (x.solid as any).z1 ?? 0)))]; };
    const n0 = top()[0];
    expect(n0).toBe(Math.ceil(3000 / 175) - 1); // 위 레벨이 없거나 3,000
    const up = q().levels().find((l) => l.elevation > 0) ?? { id: run('level.create', { name: '2층', elevation: 3000 }).levelId };
    run('level.edit', { levelId: up.id, elevation: 4200 });
    expect(top()[0]).toBe(4200 / 175 - 1);
    expect(shape(id).get('R')).toBe(175);
  });
});

describe('거부와 이름', () => {
  it('보이드, 벽에 붙는 것을 안에 넣기, 너무 많은 되풀이, 점 하나짜리 경로', () => {
    const { stair, family, exec } = setup();
    const { kind: _k, ...f } = family('책장') as any;
    const save = (over: object) => exec('family.save', { family: { ...f, ...over }, types: [{ name: 'x', values: {} }] });
    expect(save({ voids: [{ part: 'structure', rect: [0, 0, 1, 1] }] })).toMatchObject({ code: 'family.invalid' });
    expect(save({ nested: [{ name: 'w', family: nestCopy(family('고정창'), {}), typeName: 'x', at: [0, 0, 0] }] })).toMatchObject({ code: 'family.invalid' });
    expect(save({ forms: [{ ...f.forms[0], repeat: { count: 501 } }] }).ok).toBe(false);
    expect(save({ forms: [{ ...f.forms[0], path: [[0, 0, 0]] }] }).ok).toBe(false);
    expect(() => stair()).not.toThrow();
  });
  it('i나 levelH라는 파라미터가 이미 있는 패밀리는 그 값을 그대로 쓴다', () => {
    const [f] = seedFamily('generic', 'x', null, newGlobalId);
    const g = { ...f, params: [...f.params, { key: 'i', name: 'i', dataType: 'number' as const, scope: 'type' as const, value: 7 }], forms: [{ ...f.forms[0]!, outer: { rect: [0, 0, 'i', 10] as const } }] };
    expect(box(buildFamily(g, {}, {}, floorFrame([0, 0])).solids[0])[3]).toBe(7);
  });
});

describe('안에 넣기와 익스플로드', () => {
  it('난간을 품은 계단: 한 겹 풀면 난간이 제자리에 난간으로 남고, 한 번 더 풀면 살은 한 부재로', async () => {
    const { stair, family, run, l1, el, registry, q } = setup();
    const rail = family('난간');
    const { typeIds } = stair({ nested: [{ name: '난간', family: { ...nestCopy(rail, {}), shared: true }, typeName: '기본 1200', at: ['-W/2 + 50', 'n*T/2', 0], values: { W: 1000, up: 500 }, repeat: { count: 2, step: ['W - 100', 0, 0] } }] });
    const id = run('component.place', { typeId: typeIds[0], levelId: l1, at: [3000, 1000], angle: 30 }).elementId;
    const vol = async (ids: GlobalId[]) => (await Promise.all(ids.map((x) => kernel.build({ forms: elementForms(el(x), registry, q()) })))).reduce((n, r) => n + r.volume, 0);
    const before = await Families.of(q(), registry).build(el(id) as any).solids.reduce(async (n, s) => (await n) + (await kernel.build({ forms: [s.solid] })).volume, Promise.resolve(0));
    const ifc = async () => exportExtrusionsIfc(extrusionInputsFromModel(await Promise.resolve(q().doc), registry, new Map([[id, await solidsOf(kernel, el(id), registry, q())]])), { projectName: 'x', fileName: 'x', timestamp: 't', levels: levelsFromModel(q().doc) });
    const text = await ifc();
    expect([text.split('=IFCSTAIR(').length - 1, text.split('=IFCRAILING(').length - 1, text.split('=IFCRAILINGTYPE(').length - 1]).toEqual([1, 2, 1]);
    const { elementIds } = run('elements.explode', { ids: [id] });
    expect(elementIds.map((x: GlobalId) => el(x).ifcClass).sort()).toEqual(['IfcBuildingElementProxy', 'IfcRailing', 'IfcRailing']);
    expect(q().families('railing')).toHaveLength(3); // 따로 세기를 켠 것은 원본과 다르다
    const rails = elementIds.filter((x: GlobalId) => el(x).ifcClass === 'IfcRailing');
    const parts = run('elements.explode', { ids: rails }).elementIds;
    expect(parts).toHaveLength(8); // 기둥, 살, 아래 가로대, 손잡이 × 2
    const after = await vol([...elementIds.filter((x: GlobalId) => !rails.includes(x)), ...parts]);
    expect(Math.abs(after - before) / before).toBeLessThan(0.001);
  });
});

describe('안에 든 것 돌리기', () => {
  for (const hand of [false, true])
    it(`식탁의 맞은편 의자: 풀어도 모양이 그대로이고 IFC의 자리도 같다 (뒤집기 ${hand})`, async () => {
      const { family, run, l1, el, registry, q } = setup();
      const nest = (name: string, more: object) => ({ name, family: { ...nestCopy(family('책장'), {}), shared: true }, typeName: 'x', values: { W: 400, H: 900 }, ...more });
      const [f] = seedFamily('furniture', '식탁', q().materials()[0]!.id, newGlobalId);
      const { id: _i, kind: _k, ...rest } = f;
      const { typeIds } = run('family.save', { family: { ...rest, nested: [nest('뒤', { at: [100, 500, 0] }), nest('앞', { at: [50, -500, 0], angle: 180 }), nest('옆', { at: [700, 20, 10], angle: '-W/20', handFlipped: true })] }, types: [{ name: 'a', values: {} }] });
      const id = run('component.place', { typeId: typeIds[0], levelId: l1, at: [1000, 2000], angle: 25, handFlipped: hand }).elementId;
      const corners = (ids: GlobalId[]) => ids.flatMap((x) => elementForms(el(x), registry, q()).flatMap((s: any) => profileToLoop(s.profile).map((p) => [p[0], p[1], s.z0 + q().baseZ(el(x), registry)].map((v) => (Math.round(v * 10) / 10 || 0).toFixed(1)).join(',')))).sort();
      const before = corners([id]);
      const input = extrusionInputsFromModel(q().doc, registry)[0]!.opening!;
      expect(input.shared!.map((s) => Math.round(s.angle))).toEqual(hand ? [0, -180, 30] : [0, 180, -30]);
      // IFC의 자리(안의 것의 원점과 각도)로 되돌린 모서리도 화면과 같다
      const turn = (v: readonly number[], a: number) => [v[0]! * Math.cos(a) - v[1]! * Math.sin(a), v[0]! * Math.sin(a) + v[1]! * Math.cos(a)];
      const a0 = (25 * Math.PI) / 180;
      const placed = input.shared!.flatMap((s) => s.forms.flatMap((g: any) => profileToLoop(g.profile).map((p) => {
        const l = turn([p[0], p[1]], (s.angle * Math.PI) / 180);
        const w = turn([l[0]! + s.at[0], l[1]! + s.at[1]], a0);
        return [w[0]! + 1000, w[1]! + 2000, g.z0 + s.at[2]].map((v) => (Math.round(v * 10) / 10 || 0).toFixed(1)).join(',');
      })));
      expect(placed.filter((x) => !before.includes(x))).toEqual([]);
      expect(corners(run('elements.explode', { ids: [id] }).elementIds)).toEqual(before);
    });
});

describe('저장', () => {
  it('.obf와 .obm으로 오가고, 버전 21 문서에는 책장과 난간이 생긴다', async () => {
    const { family, q, store, place } = setup();
    place('난간', [0, 0], { angle: 15, values: { W: 1234 } });
    expect(await unpackObm(await packObm(store.doc, 'test'))).toEqual(JSON.parse(JSON.stringify(store.doc)));
    const other = setup();
    const { args, replaced } = unpackFamily(packFamily(q(), family('난간').id), other.q(), (n) => `${n} 2`);
    expect([replaced, args.family.name, args.family.forms.at(-1)!.path]).toEqual([false, '난간 2', family('난간').forms.at(-1)!.path]);
    other.run('family.save', args);
    const old = createEmptyModel();
    const drop = new Set(Object.values(old.entities).filter((e: any) => e.kind === 'family' && ['furniture', 'railing', 'stair'].includes(e.category)).map((e) => e.id));
    const entities = Object.fromEntries(Object.entries(old.entities).filter(([k, e]: any) => !drop.has(k as any) && !drop.has(e.family)));
    const up = readModel({ ...old, version: 21, entities });
    expect(up.version).toBe(MODEL_VERSION);
    expect(Object.values(up.entities).filter((e: any) => e.kind === 'family').map((e: any) => e.name)).toEqual(expect.arrayContaining(['책장', '난간', '곧은 계단']));
  });
});

let kernel: any;
beforeAll(async () => { const k = await OcctKernel.init(); kernel = { build: async (job: any) => buildSolid(k, job) }; });
