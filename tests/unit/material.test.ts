// 재료: 기본 재료 자동 지정, 직접 정한 재료, 묶기, 지우기
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { elementParts } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Point2 } from '../../src/model/types';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
function setup() {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const mat = (name: string) => q().materials().find((m) => m.name === name)!.id;
  const used = (id: GlobalId) => elementParts(q().get(id, 'element')!, registry, q()).map((p) => [p.part, p.material && q().get(p.material, 'material')!.name]);
  return { store, run, q, mat, used, levelId: q().levels()[0]!.id };
}

describe('재료', () => {
  it('처음 재료와 굵기 (콜리)', () => {
    const { q } = setup();
    const w = Object.fromEntries(q().materials().map((m) => [m.name, m.cutWeight]));
    expect(w).toMatchObject({ 콘크리트: 0.25, 벽돌: 0.15, 일반석재: 0.15, 단열재: 0.1, 석고보드: 0.1 });
  });

  it('구분을 정하면 기본 재료가 따라오고, 직접 정한 재료는 구분을 바꿔도 남는다', () => {
    const { run, mat, used, levelId } = setup();
    const id = run('extrusion.create', { levelId, profile: rect(0, 0, 500, 500), height: 3000 }).elementId;
    expect(used(id)).toEqual([['none', null]]);
    for (const [part, name] of [['structure', '콘크리트'], ['exterior', '일반석재'], ['interior', '석고보드']]) {
      run('elements.setPart', { ids: [id], part });
      expect(used(id)).toEqual([[part, name]]);
    }
    run('elements.setMaterial', { ids: [id], materialId: mat('벽돌') });
    run('elements.setPart', { ids: [id], part: 'exterior' });
    expect(used(id)).toEqual([['exterior', '벽돌']]);
    run('elements.setMaterial', { ids: [id], materialId: null });
    expect(used(id)).toEqual([['exterior', '일반석재']]);
  });

  it('기본 재료를 바꾸면 자동인 곳만 바뀌고 다시 그린다. 이름만 바꾸면 다시 그리지 않는다', () => {
    const { store, run, q, mat, used, levelId } = setup();
    const id = run('extrusion.create', { levelId, profile: rect(0, 0, 500, 500), height: 3000, part: 'structure' }).elementId;
    const typeId = run('wallType.create', { name: '자동', layers: [{ thickness: 200, part: 'structure' }, { thickness: 100, part: 'exterior', material: mat('단열재') }] }).typeId;
    const wall = run('wall.create', { levelId, typeId, lines: [{ a: [0, 0], b: [1000, 0] }] }).elementIds[0];
    let n = -1;
    store.subscribe((e) => (n = e.affected.regenerate.size));
    const steel = run('material.create', { name: '철골', cutWeight: 0.25 }).materialId;
    run('project.setDefaultMaterial', { part: 'structure', materialId: steel });
    expect(n).toBe(2);
    expect([used(id), used(wall)]).toEqual([[['structure', '철골']], [['structure', '철골'], ['exterior', '단열재']]]);
    run('entity.rename', { id: q().project().id, name: '이름' });
    expect(n).toBe(0);
  });

  it('인플레이스: 같은 구분이라도 재료가 다르면 따로, 겹치면 먼저 그린 재료가 이긴다', () => {
    const { run, mat, used, q, levelId } = setup();
    const id = run('inPlace.create', { levelId, part: 'structure', forms: [
      { profile: rect(0, 0, 1000, 200), end: 1000 },
      { profile: rect(0, 200, 1000, 300), end: 1000, part: 'exterior', material: mat('단열재') },
      { profile: rect(0, 250, 1000, 400), end: 1000, part: 'exterior' },
    ] }).elementId;
    expect(used(id)).toEqual([['structure', '콘크리트'], ['exterior', '단열재'], ['exterior', '일반석재']]);
    const parts = elementParts(q().get(id, 'element')!, createDefaultRegistry(), q());
    expect(parts.map((p) => p.forms.filter((f) => f.void).length)).toEqual([0, 0, 1]);
    expect(JSON.stringify(q().get(id, 'element'))).toContain(mat('단열재'));
  });

  it('쓰는 재료·기본 재료는 지울 수 없고, 같은 이름은 거부', () => {
    const { run, mat, q } = setup();
    for (const name of ['벽돌', '일반석재']) expect(() => run('material.delete', { materialId: mat(name) })).toThrow();
    expect(() => run('material.create', { name: '벽돌', cutWeight: 0.1 })).toThrow();
    expect(() => run('material.edit', { materialId: mat('벽돌'), cutWeight: 0 })).toThrow();
    const id = run('material.create', { name: '목재', cutWeight: 0.1 }).materialId;
    run('material.delete', { materialId: id });
    expect(q().get(id, 'material')).toBeUndefined();
  });
});
