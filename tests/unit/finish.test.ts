// 재료의 기본색과 마감색 (결정사항 2026-12-26 (9))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { packFamily, unpackFamily } from '../../src/io/familyFile';
import { migrateModel, packObm, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { FloorJoins } from '../../src/model/floorJoin';
import { elementParts } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { isColored, surfaceColor } from '../../src/model/materials';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { validateModel } from '../../src/model/validate';

const registry = createDefaultRegistry();
function setup() {
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const raw = (command: string, args: object) => ex.execute<any>({ command, args });
  const run = (command: string, args: object): any => {
    const r = raw(command, args);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const mat = (name: string) => q().materials().find((m) => m.name === name)!.id;
  const parts = (id: GlobalId) => elementParts(q().get(id, 'element')!, registry, q());
  const white = run('finish.create', { name: '백색', color: '#F5F5F2' }).finishId as GlobalId;
  const gray = run('finish.create', { name: '회색', color: '#808080' }).finishId as GlobalId;
  return { store, raw, run, q, mat, parts, white, gray, levelId: q().levels()[0]!.id };
}
const box = (x: number) => [[x, 0], [x + 1000, 0], [x + 1000, 200], [x, 200]];

describe('마감색', () => {
  it('색은 마감색, 없으면 재료의 기본색, 둘 다 없으면 회색(null)', () => {
    const { q, run, mat, white } = setup();
    expect(surfaceColor(q(), mat('벽돌'))).toBe('#a65a42');
    expect(surfaceColor(q(), mat('벽돌'), white)).toBe('#f5f5f2');
    run('material.edit', { materialId: mat('벽돌'), color: null });
    expect(surfaceColor(q(), mat('벽돌'))).toBeNull();
    expect(surfaceColor(q(), null)).toBeNull();
  });

  it('같은 이름, 틀린 색, 쓰고 있는 것 지우기는 거부', () => {
    const { raw, run, white, levelId } = setup();
    expect(raw('finish.create', { name: '백색', color: '#000000' }).ok).toBe(false);
    expect(raw('finish.create', { name: '빨강', color: 'red' }).ok).toBe(false);
    const { elementId } = run('extrusion.create', { levelId, profile: box(0), height: 3000 });
    run('elements.setFinish', { ids: [elementId], finishId: white });
    expect(raw('finish.delete', { finishId: white })).toMatchObject({ ok: false });
    run('elements.setFinish', { ids: [elementId], finishId: null });
    expect(raw('finish.delete', { finishId: white }).ok).toBe(true);
  });

  it('요소의 재료를 바꾸면 마감색이 지워지고, 같은 재료를 다시 주면 남는다', () => {
    const { q, run, mat, white, levelId } = setup();
    const { elementId } = run('extrusion.create', { levelId, profile: box(0), height: 3000 });
    run('elements.setMaterial', { ids: [elementId], materialId: mat('목재') });
    run('elements.setFinish', { ids: [elementId], finishId: white });
    run('elements.setMaterial', { ids: [elementId], materialId: mat('목재') });
    expect(q().get(elementId, 'element')!.params.finish).toBe(white);
    run('elements.setMaterial', { ids: [elementId], materialId: mat('철재') });
    expect(q().get(elementId, 'element')!.params.finish).toBeUndefined();
  });

  it('솔리드: 재료가 같아도 색이 다르면 따로 묶고, 재료를 따로 정한 솔리드는 요소의 마감색을 따르지 않는다', () => {
    const { run, mat, parts, white, gray, levelId } = setup();
    const form = (x: number, more: object) => ({ profile: box(x), start: 0, end: 500, ...more });
    const { elementId } = run('inPlace.create', { levelId, forms: [form(0, {}), form(2000, { finish: gray }), form(4000, { material: mat('목재') })] });
    run('elements.setFinish', { ids: [elementId], finishId: white });
    expect(parts(elementId).map((p) => [p.material, p.finish])).toEqual([[null, white], [null, gray], [mat('목재'), undefined]]);
  });

  it('벽: 레이어의 마감색은 형상과 체적을 바꾸지 않고, 색이 다른 벽끼리는 만난 자리의 선을 남긴다', () => {
    const make = (paint: (s: ReturnType<typeof setup>) => GlobalId | null) => {
      const s = setup();
      const type = s.q().all('type').find((x) => x.name.startsWith('외벽'))!;
      const finish = paint(s);
      const other = s.run('wallType.create', { name: '칠한 벽', layers: type.layers!.map((l, i) => (i === 0 && finish ? { ...l, finish } : l)) }).typeId;
      const [a] = s.run('wall.create', { levelId: s.levelId, typeId: type.id, height: 3000, lines: [{ a: [0, 0], b: [4000, 0] }] }).elementIds;
      s.run('wall.create', { levelId: s.levelId, typeId: other, height: 3000, lines: [{ a: [4000, 0], b: [4000, 4000] }] });
      const shape = FloorJoins.of(s.q(), registry).shape(a)!;
      return { solids: shape.solids.map((x) => x.profile), seams: shape.seams.length };
    };
    const [plain, painted] = [make(() => null), make((s) => s.white)];
    expect(painted.solids).toEqual(plain.solids);
    expect(painted.seams).toBe(plain.seams - 1);
  });

  it('IFC: 재료는 하나, 겉모습은 색마다, 부재에 마감색 이름', () => {
    const { store, run, mat, white, gray, levelId } = setup();
    const ids = [0, 2000, 4000].map((x) => run('extrusion.create', { levelId, profile: box(x), height: 3000 }).elementId);
    run('elements.setMaterial', { ids, materialId: mat('목재') });
    run('elements.setFinish', { ids: [ids[0]], finishId: white });
    run('elements.setFinish', { ids: [ids[1]], finishId: gray });
    const txt = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), { projectName: 'x', fileName: 'x.ifc', levels: levelsFromModel(store.doc) });
    const count = (s: string) => txt.split(s).length - 1;
    expect(count('=IFCMATERIAL(')).toBe(1);
    expect(count('=IFCSURFACESTYLE(')).toBe(3);
    expect(txt).toContain("IFCCOLOURRGB($,0.502,0.502,0.502)");
    expect(count("IFCPROPERTYSINGLEVALUE('Finish'")).toBe(2);
  });

  it('저장하고 다시 열기, 버전 12 문서에 기본색 채우기', async () => {
    const { store, run, gray } = setup();
    const type = store.query().all('type').find((x) => x.name.startsWith('외벽'))!;
    run('wallType.edit', { typeId: type.id, layers: type.layers!.map((l, i) => (i ? l : { ...l, finish: gray })) });
    const back = await unpackObm(await packObm(store.doc, 'test'));
    expect(back).toEqual(store.doc);
    expect(validateModel(back, registry)).toEqual([]);
    const old = { ...createEmptyModel(), version: 12 } as any;
    old.entities = Object.fromEntries(Object.entries(old.entities).map(([id, e]: any) => { const { color: _c, ...rest } = e; return [id, e.name === '벽돌' ? { ...rest, color: '#112233' } : rest]; }));
    const up = migrateModel(old) as any;
    const color = (name: string) => (Object.values(up.entities) as any[]).find((e) => e.kind === 'material' && e.name === name).color;
    expect([color('콘크리트'), color('벽돌'), color('공기층')]).toEqual(['#b9b8b3', '#112233', undefined]);
  });

  it('패밀리: 유형의 마감색 파라미터, 파일로 옮기면 이름으로 맞춘다', () => {
    const a = setup();
    const family = a.q().families().find((f) => f.name === '고정창')!;
    const type = a.q().familyTypes(family.id)[0]!;
    a.run('familyType.edit', { typeId: type.id, values: { frameFin: a.gray } });
    expect(a.raw('finish.delete', { finishId: a.gray }).ok).toBe(false);
    const b = setup(); // 회색이 다른 id로 이미 있다
    const { args } = unpackFamily(packFamily(a.q(), family.id), b.q(), (n) => `${n} 사본`);
    b.run('family.save', args);
    const got = b.q().families().find((f) => f.name === '고정창 사본')!;
    expect(b.q().familyTypes(got.id).map((x) => x.values!.frameFin).filter(Boolean)).toEqual([b.gray]);
    expect(b.q().finishes()).toHaveLength(2);
  });

  it('뷰: 3D는 색, 도면은 회색으로 시작하고 뷰마다 바꾼다', () => {
    const { q, run } = setup();
    const by = (type: string) => q().views().find((v) => v.viewType === type)!;
    expect([isColored(by('3d')), isColored(by('plan')), isColored(by('elevation'))]).toEqual([true, false, false]);
    run('view.edit', { viewId: by('elevation').id, colored: true });
    run('view.edit', { viewId: by('3d').id, colored: false });
    expect([isColored(by('3d')), isColored(by('elevation'))]).toEqual([false, true]);
  });
});
