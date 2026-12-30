// 다른 .obm 쓰기: 링크(부착과 중첩), 놓기, 가져오기 (결정사항 2026-12-30 (8))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { packObm } from '../../src/io/obm';
import { forLink, linkedModels, linkLoop, mergeEntities, placedModel, withIds } from '../../src/io/otherModel';
import { extrusionInputsFromModel } from '../../src/ifc/fromModel';
import { createEmptyModel } from '../../src/model/factory';
import { newGlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { validateModel } from '../../src/model/validate';
import { toolList } from '../../src/mcp/tools';
import type { ModelDoc } from '../../src/model/types';

const registry = createDefaultRegistry();
function setup() {
  const store = new ModelStore(createEmptyModel(), registry);
  const exec = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: any): any => {
    const r = exec.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const type = (cls: string) => q().all('type').find((x) => x.ifcClass === cls)!;
  return { store, exec, run, q, type, level: q().levels()[0]!.id };
}
/** 벽 넷과 바닥, 창 하나, 매스 하나가 있는 건물 */
function building() {
  const s = setup();
  s.run('level.create', { elevation: 3300, name: '2층' });
  const up = s.q().levels()[1]!.id;
  const P = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]];
  const { elementIds } = s.run('wall.create', { levelId: s.level, typeId: s.type('IfcWallType').id, lines: P.map((a, i) => ({ a, b: P[(i + 1) % 4] })) });
  s.run('floor.create', { levelId: s.level, typeId: s.type('IfcSlabType').id, profiles: [{ profile: P }] });
  s.run('opening.place', { hostId: elementIds[0], typeId: s.type('IfcWindowType').id, at: [3000, 0], sill: 900 });
  s.run('extrusion.create', { levelId: up, profile: [[1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000]], height: 800 });
  return s;
}
const pack = (doc: ModelDoc, files = new Map<string, Uint8Array>()) => packObm(doc, 'test', new Date(0), files);
const errors = (doc: ModelDoc) => validateModel(doc, registry).filter((i) => i.severity === 'error');
const link = (s: ReturnType<typeof setup>, fileName: string, fileId: string, over = {}) => s.run('underlay.create', { format: 'obm', fileName, fileId, levelId: s.level, ...over }).underlayId;
const F = (c: string) => c.repeat(64);
const area = (p: readonly (readonly number[])[]) => Math.abs(p.reduce((n, a, i) => n + a[0]! * p[(i + 1) % p.length]![1]! - p[(i + 1) % p.length]![0]! * a[1]!, 0) / 2);

describe('놓기', () => {
  it('돌리고 옮겨도 모델이 그대로 유효하고 물량이 같다', () => {
    const { store } = building();
    const d = placedModel(store.doc, { at: [12000, -3000, 500], angle: 30 });
    expect(errors(d)).toEqual([]);
    const vol = (doc: ModelDoc) => extrusionInputsFromModel(doc, registry).reduce((n, x) => n + (x.volume ?? area(x.profile) * x.height), 0);
    expect(vol(d) / vol(store.doc)).toBeCloseTo(1, 4);
    const w = Object.values(d.entities).find((e) => e.kind === 'element' && e.recipe.kind === 'wall') as any;
    expect(w.recipe.line.a).toEqual([12000, -3000]);
    expect(w.recipe.line.b[0]).toBeCloseTo(12000 + 6000 * Math.cos(Math.PI / 6), 1);
    expect(Object.values(d.entities).filter((e) => e.kind === 'level').map((l: any) => l.elevation).sort()).toEqual([3800, 500]);
  });
  it('id를 바꿔도 관계가 이어진다', () => {
    const { store } = building();
    const d = withIds(store.doc, () => newGlobalId());
    expect(errors(d)).toEqual([]);
    expect(Object.keys(d.entities).some((id) => id in store.doc.entities)).toBe(false);
  });
});

describe('링크 안의 링크', () => {
  it('부착한 것만 따라오고, 중첩한 것과 도면은 내용까지 뺀다', async () => {
    const c = building();
    const cBytes = await pack(c.store.doc);
    const b = setup();
    const id = link(b, 'C.obm', F('c'), { origin: [20000, 0, 100], angle: 90, attach: true });
    link(b, 'D.obm', F('d'));
    b.run('underlay.create', { format: 'dxf', fileName: '도면.dxf', fileId: F('e'), levelId: b.level });
    const all = new Map([[F('c'), cBytes], [F('d'), cBytes], [F('e'), new Uint8Array(500_000).map((_, i) => (i * 7919) % 251)]]);
    const full = await pack(b.store.doc, all);
    const slim = await forLink(full);
    expect(slim.dropped).toBe(2);
    expect(slim.bytes.length).toBeLessThan(cBytes.length * 2.2);
    const docs = await linkedModels(slim.bytes);
    expect(docs).toHaveLength(2);
    const wall = Object.values(docs[1]!.entities).find((e) => e.kind === 'element' && e.recipe.kind === 'wall') as any;
    expect(wall.recipe.line).toMatchObject({ a: [20000, 0], b: [20000, 6000] });
    expect((await linkedModels(slim.bytes)).map((d) => Object.keys(d.entities))).toEqual(docs.map((d) => Object.keys(d.entities))); // id가 늘 같다
    b.run('underlay.edit', { underlayId: id, attach: false });
    expect(await linkedModels((await forLink(await pack(b.store.doc, all))).bytes)).toHaveLength(1);
  });
  it('자기 자신과, 부착을 따라가면 자기가 나오는 파일을 알아본다', async () => {
    const a = building();
    const mine = { projectId: a.store.doc.projectId, fileName: 'A.obm' };
    const aBytes = await pack(a.store.doc);
    expect(await linkLoop(aBytes, 'A.obm', mine)).toBe(true);
    expect(await linkLoop(aBytes, 'A동 사본.obm', mine)).toBe(false); // 다른 이름으로 저장한 것
    const b = setup();
    const id = link(b, 'A.obm', F('a'), { attach: true });
    const files = new Map([[F('a'), aBytes]]);
    expect(await linkLoop(await pack(b.store.doc, files), 'B.obm', mine)).toBe(true);
    b.run('underlay.edit', { underlayId: id, attach: false });
    expect(await linkLoop((await forLink(await pack(b.store.doc, files))).bytes, 'B.obm', mine)).toBe(false);
  });
  it('.obm 링크는 크기를 바꾸거나 세울 수 없고, 다른 형식에는 부착이 없다', () => {
    const s = setup();
    const id = link(s, 'C.obm', F('c'));
    for (const c of [{ unit: 2 }, { upright: true }, { base: [1, 0, 0] }]) expect(s.exec.execute({ command: 'underlay.edit', args: { underlayId: id, ...c } })).toMatchObject({ ok: false, code: 'underlay.model' });
    const dxf = s.run('underlay.create', { format: 'dxf', fileName: 'a.dxf', fileId: F('e'), levelId: s.level, attach: true }).underlayId;
    expect(s.q().get(dxf, 'underlay')!.attach).toBeUndefined();
  });
});

describe('가져오기', () => {
  it('높이가 같은 레벨과 같은 유형은 우리 것을 쓰고, 한 번에 실행 취소된다', () => {
    const a = setup();
    const b = building();
    const before = a.store.doc;
    const add = mergeEntities(before, b.store.doc, 'B동', registry);
    a.run('model.import', { entities: add });
    expect(errors(a.store.doc)).toEqual([]);
    const q = a.q();
    expect(q.all('element')).toHaveLength(b.q().all('element').length);
    expect(q.levels().map((l) => l.name)).toEqual([b.q().levels()[0]!.name, '2층']);
    expect(q.views().some((v) => v.viewType === 'plan' && v.name === '2층')).toBe(true);
    // 새 프로젝트마다 든 기본 유형·재료·패밀리는 내용이 같으므로 늘지 않는다
    expect(q.all('type')).toHaveLength(new ModelStore(before, registry).query().all('type').length);
    expect(q.materials().length).toBe(new ModelStore(before, registry).query().materials().length);
    expect(q.families().length).toBe(new ModelStore(before, registry).query().families().length);
    const vol = (d: ModelDoc) => extrusionInputsFromModel(d, registry).reduce((n, x) => n + (x.volume ?? 0), 0);
    expect(vol(a.store.doc)).toBeCloseTo(vol(b.store.doc), 0);
    a.store.undo();
    expect(a.store.doc.entities).toEqual(before.entities);
  });
  it('이름만 같고 내용이 다른 유형은 이름을 달리해 따로 넣는다', () => {
    const a = setup();
    const b = building();
    const w = b.type('IfcWallType');
    b.run('wallType.edit', { typeId: w.id, layers: w.layers!.map((l) => (l.part === 'structure' ? { ...l, thickness: l.thickness + 50 } : l)) });
    a.run('model.import', { entities: mergeEntities(a.store.doc, b.store.doc, 'B동', registry) });
    expect(a.q().all('type').filter((x) => x.ifcClass === 'IfcWallType').map((x) => x.name)).toContain(`${w.name} (B동)`);
    expect(errors(a.store.doc)).toEqual([]);
  });
  it('두 번 가져와도 되고, 높이가 다르면 레벨을 더한다', () => {
    const a = setup();
    const b = building();
    a.run('model.import', { entities: mergeEntities(a.store.doc, b.store.doc, 'B', registry) });
    a.run('model.import', { entities: mergeEntities(a.store.doc, placedModel(b.store.doc, { at: [0, 9000, 450], angle: 0 }), 'B', registry) });
    expect(a.q().levels().map((l) => [l.name, l.elevation])).toEqual([[b.q().levels()[0]!.name, 0], [`${b.q().levels()[0]!.name} (B)`, 450], ['2층', 3300], ['2층 (B)', 3750]]);
    expect(errors(a.store.doc)).toEqual([]);
  });
  it('링크를 함께 지우고, 고정한 링크면 거부한다. 클로드의 도구에는 없다', () => {
    const a = setup();
    const b = building();
    const id = link(a, 'B.obm', F('b'), { pinned: true });
    const args = { entities: mergeEntities(a.store.doc, b.store.doc, 'B', registry), removeUnderlayId: id };
    expect(a.exec.execute({ command: 'model.import', args })).toMatchObject({ ok: false, code: 'underlay.pinned' });
    a.run('underlay.edit', { underlayId: id, pinned: false });
    a.run('model.import', args);
    expect(a.q().underlays()).toEqual([]);
    expect(toolList(a.exec.commands.list()).map((x) => x.name)).not.toContain('model_import');
  });
});
