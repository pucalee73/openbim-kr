// 뷰: 문서에 저장(3D 뷰 + 레벨 평면도), 명령으로 편집·실행 취소, IFC로는 안 나감
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import type { CommandResult } from '../../src/commands/types';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { createEmptyModel } from '../../src/model/factory';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { hasErrors, validateModel } from '../../src/model/validate';

function setup() {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const exec = new CommandExecutor(store, createDefaultCommands());
  return { store, exec, q: () => store.query() };
}
function ok<R>(r: CommandResult<R>): R {
  if (!r.ok) throw new Error(`명령 실패: ${JSON.stringify(r)}`);
  return r.result;
}
const code = (r: CommandResult<unknown>) => (r.ok ? 'ok' : r.reason === 'rejected' ? r.code : r.reason);

describe('뷰', () => {
  it('새 프로젝트: 3D 뷰 + 레벨 1 평면도(절단면 1200, 뷰 깊이 0), 검증 통과', () => {
    const { q, store } = setup();
    const views = q().views();
    expect(views.map((v) => [v.viewType, v.name])).toEqual([['3d', '3D 뷰'], ['plan', '레벨 1']]);
    expect(views[1]).toMatchObject({ cutHeight: 1200, viewDepth: 0, levelId: q().levels()[0]!.id });
    expect(hasErrors(validateModel(store.doc, store.registry))).toBe(false);
  });

  it('레벨을 만들면 평면도, 이름을 바꾸면 평면도 이름도, 지우면 평면도도', () => {
    const { exec, q } = setup();
    const { levelId } = ok(exec.execute<{ levelId: GlobalId }>({ command: 'level.create', args: { elevation: 3600, name: '2층' } }));
    expect(q().views().map((v) => v.name)).toEqual(['3D 뷰', '레벨 1', '2층']);
    ok(exec.execute({ command: 'level.edit', args: { levelId, name: '2F' } }));
    expect(q().views().map((v) => v.name)).toEqual(['3D 뷰', '레벨 1', '2F']);
    ok(exec.execute({ command: 'level.delete', args: { levelId } }));
    expect(q().views().map((v) => v.name)).toEqual(['3D 뷰', '레벨 1']);
  });

  it('view.edit: 절단면·뷰 깊이(절단면보다 낮게), 3D 단면 상자 켜고 끄기, 실행 취소, 종류에 맞지 않는 값 거부', () => {
    const { exec, q, store } = setup();
    const [v3d, plan] = q().views();
    ok(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, cutHeight: 1500.004, viewDepth: -600 } }));
    expect(q().get(plan!.id, 'view')).toMatchObject({ cutHeight: 1500, viewDepth: -600 });
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, viewDepth: 2000 } }))).toBe('invalidModel');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, sectionBox: null } }))).toBe('view.notThreeD');
    ok(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, sectionBox: { min: [0, 0, 0], max: [1000, 1000, 1000] } } }));
    expect(q().get(v3d!.id, 'view')).toMatchObject({ sectionBox: { min: [0, 0, 0], max: [1000, 1000, 1000] } });
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, sectionBox: { min: [0, 0, 0], max: [0, 1, 1] } } }))).toBe('invalidModel');
    ok(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, sectionBox: null } }));
    expect('sectionBox' in q().get(v3d!.id, 'view')!).toBe(false);
    store.undo();
    expect(q().get(v3d!.id, 'view')).toHaveProperty('sectionBox');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: v3d!.id, cutHeight: 1 } }))).toBe('view.notPlan');
    expect(code(exec.execute({ command: 'view.edit', args: { viewId: plan!.id, name: '레벨 1' } }))).toBe('ok');
  });

  it('IFC에는 뷰가 나가지 않는다', () => {
    const { store } = setup();
    const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, store.registry), { projectName: 'x', fileName: 'x.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc) });
    for (const v of store.query().views()) expect(ifc).not.toContain(v.id);
  });
});
