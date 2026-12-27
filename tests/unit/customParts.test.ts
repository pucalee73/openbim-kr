// 사용자가 만든 요소 구분 (결정사항 2026-12-27 (8))
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { stepString } from '../../src/ifc/step';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { elementParts } from '../../src/model/forms';
import { createDefaultRegistry } from '../../src/model/parameters';
import { allParts, MAX_CUSTOM_PARTS, partName } from '../../src/model/parts';
import { ModelStore } from '../../src/model/store';
import { PART_ROLES } from '../../src/model/types';

const rect = (x: number, w = 1000) => [[x, 0], [x + w, 0], [x + w, 1000], [x, 1000]];
function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const raw = (command: string, args: object) => ex.execute<any>({ command, args }) as any;
  const run = (command: string, args: object): any => {
    const r = raw(command, args);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const levelId = q().levels()[0]!.id;
  const part = (name: string) => run('part.create', { name }).partId;
  const box = (x = 0, extra: object = {}) => run('extrusion.create', { levelId, profile: rect(x), height: 3000, ...extra }).elementId;
  return { registry, store, raw, run, q, levelId, part, box };
}

describe('사용자가 만든 요소 구분', () => {
  it('더하고, 이름을 바꾸고, 지운다. 겹치거나 긴 이름과 한도를 넘는 것은 거부', () => {
    const { raw, run, q, part, store } = setup();
    const a = part(' 설비 ');
    expect(allParts(q())).toEqual([...PART_ROLES.slice(0, -1), a, 'none']);
    expect(partName(q(), a)).toBe('설비');
    expect(raw('part.create', { name: '설비' }).code).toBe('part.nameTaken');
    expect(raw('part.create', { name: '구조' }).code).toBe('part.nameTaken');
    expect(raw('part.create', { name: '가나다라마바사아자차카' }).code).toBe('part.nameLong');
    run('part.rename', { partId: a, name: '기계 설비' });
    expect(partName(q(), a)).toBe('기계 설비');
    expect(raw('part.delete', { partId: 'structure' }).ok).toBe(false);
    for (let i = 1; i < MAX_CUSTOM_PARTS; i++) part(`구분${i}`);
    expect(raw('part.create', { name: '하나 더' }).code).toBe('part.limit');
    run('part.delete', { partId: a });
    expect(q().all('part')).toHaveLength(MAX_CUSTOM_PARTS - 1);
    store.undo();
    expect(q().get(a, 'part')?.name).toBe('기계 설비');
  });

  it('요소·솔리드·레이어·링크에 준다. 없는 구분은 거부, 쓰는 구분은 못 지운다', () => {
    const { raw, run, q, part, box, levelId, registry } = setup();
    const [m, n, ghost] = [part('설비'), part('가설'), '0ghostghostghostghost0'];
    const el = box(0, { part: m });
    const parts = (id: any) => elementParts(q().get(id, 'element')!, registry, q()).map((p) => p.part);
    expect(parts(el)).toEqual([m]);
    expect(raw('elements.setPart', { ids: [el], part: ghost }).ok).toBe(false);
    expect(raw('params.set', { id: el, params: { part: ghost } }).ok).toBe(false);
    run('elements.setPart', { ids: [el], part: n });
    // 인플레이스: 구조가 먼저, 만든 구분, 구분없음
    const mix = run('inPlace.create', { levelId, forms: [{ profile: rect(0), end: 100 }, { profile: rect(500), end: 100, part: m }, { profile: rect(800), end: 100, part: 'structure' }] }).elementId;
    expect(parts(mix)).toEqual(['structure', m, 'none']);
    const typeId = run('wallType.create', { name: '설비벽', layers: [{ thickness: 100, part: m }, { thickness: 100, part: 'structure' }] }).typeId;
    const w = run('wall.create', { levelId, typeId, height: 3000, lines: [{ a: [0, 5000], b: [6000, 5000] }] }).elementIds[0];
    const win = q().familyTypes(q().families().find((f) => f.name === '고정창')!.id)[0]!.id;
    const before = q().derived(q().get(w, 'element')!, registry)!.volume;
    run('opening.place', { hostId: w, typeId: win, at: [3000, 5000] }); // 만든 구분의 레이어도 뚫린다
    expect(q().derived(q().get(w, 'element')!, registry)!.volume).toBeLessThan(before);
    run('elements.explode', { ids: [w] });
    expect(q().all('type').some((x) => x.name.startsWith('설비 - '))).toBe(true);
    const link = run('underlay.create', { format: 'dwg', fileName: 'a.dwg', fileId: 'a'.repeat(64), levelId, part: m, layerParts: { 배관: n } }).underlayId;
    expect(raw('underlay.edit', { underlayId: link, part: ghost }).ok).toBe(false);
    expect(raw('part.delete', { partId: n })).toMatchObject({ ok: false, code: 'part.inUse' });
  });

  it('표시 필터에 넣고, 구분을 지우면 필터에서도 빠진다', () => {
    const { run, q, part, raw } = setup();
    const m = part('설비');
    const viewId = q().views()[0]!.id;
    const show = () => q().get(viewId, 'view')!.showParts;
    run('view.edit', { viewId, showParts: [m, 'structure'] });
    expect(show()).toEqual(['structure', m]);
    expect(raw('view.edit', { viewId, showParts: ['0ghostghostghostghost0'] }).ok).toBe(true); // 모르는 것은 무시 → 모두 보기
    expect(show()).toBeUndefined();
    run('view.edit', { viewId, showParts: [m] });
    run('part.delete', { partId: m });
    expect(show()).toBeUndefined();
  });

  it('저장했다 열면 같고, IFC에는 이름으로 나간다', async () => {
    const { store, registry, part, box, run, levelId, q } = setup();
    const m = part('설비');
    box(0, { part: m });
    run('wall.create', { levelId, typeId: run('wallType.create', { name: '설비벽', layers: [{ thickness: 100, part: m }, { thickness: 100, part: 'structure' }] }).typeId, height: 3000, lines: [{ a: [0, 5000], b: [6000, 5000] }] });
    const back = await unpackObm(await packObm(store.doc, 'test'));
    expect(back).toEqual(JSON.parse(JSON.stringify(store.doc)));
    expect(new ModelStore(back, registry).issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(readModel(JSON.parse(JSON.stringify({ ...createEmptyModel(), version: 19 }))).version).toBe(store.doc.version);
    const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), { projectName: 'x', fileName: 'x', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc) });
    expect(ifc).toContain(`'Composition',$,IFCLABEL(${stepString('설비')})`);
    expect(ifc).toContain("'Composition',$,IFCLABEL('STRUCTURE')");
    expect(ifc).toContain(stepString('벽 - 설비'));
    expect(ifc.split(`'${m}'`).length).toBe(1); // id가 새어 나가지 않는다
    expect(q().all('part')).toHaveLength(1);
  });
});
